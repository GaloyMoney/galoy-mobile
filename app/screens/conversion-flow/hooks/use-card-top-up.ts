import { useState, useSyncExternalStore } from "react"
import { DefaultContext } from "@apollo/client"

import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
  HomeAuthedDocument,
  Network,
  PaymentSendResult,
  TxDirection,
  TxStatus,
  useCardCollateralDepositIntentLazyQuery,
  useHomeUnauthedQuery,
  useLnInvoicePaymentSendMutation,
  useSendAttemptByPaymentHashLazyQuery,
} from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import {
  CardDepositIntentError,
  useCardDepositIntentCreate,
} from "@app/hooks/use-card-deposit-intent"
import { createInFlightGuard, InFlightStatus } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { haptics } from "@app/utils/haptics"
import {
  getHashFromInvoice,
  Network as NetworkLibGaloy,
} from "@blinkbitcoin/blink-client"

import {
  CardMoveDeadline,
  CardMoveOutcome,
  msSinceSent,
  startCardMoveDeadline,
} from "./card-move"
import {
  CardTopUpAttempt,
  forgetCardTopUpAttempt,
  loadCardTopUpAttempt,
  saveCardTopUpAttempt,
} from "./card-transfer-attempt"
import { useCardMoveOwner } from "./use-card-move-owner"

type CardTopUpRequest = {
  /** The Bitcoin or Dollar wallet the funds leave. */
  walletId: string
  amountSats: number
}

export type CardTopUp = {
  execute: (request: CardTopUpRequest) => Promise<void>
  loading: boolean
  errorMessage?: string
}

/** A payment that went out, or one blink-card's invoice already holds: either way the
 *  funds are on their way to the Card Balance. */
const PAID_STATUSES: ReadonlySet<PaymentSendResult> = new Set([
  PaymentSendResult.Success,
  PaymentSendResult.Pending,
  PaymentSendResult.AlreadyPaid,
])

/**
 * How long after the kept invoice last went out its payment can still be missing from the
 * wallet's record while it lands. The backend holds a payment up to about a minute for
 * the account's lock, then up to 45 seconds for the payment itself, so the app's custodial
 * sends rule one out only three minutes on; a top-up waits as long.
 */
export const CARD_TOP_UP_RULE_OUT_MS = 3 * 60 * 1000

/** One top-up at a time on this phone, whichever screen it was swiped on: a confirmation
 *  left and opened again while a deposit is being made could otherwise read nothing kept
 *  and pay a second one. The move's deadline bounds how long it holds the turn. */
const topUpGuard = createInFlightGuard()

/** What the move kept from before leaves this one to do: pay its invoice again, start a
 *  new deposit, or stop with what the member is told. */
type Plan =
  | { kind: "pay"; attempt: CardTopUpAttempt; isResent: boolean }
  | { kind: "create" }
  | { kind: "stop"; message: string }

type PayPlan = Extract<Plan, { kind: "pay" }>

type WalletTransaction = { status: TxStatus; direction: TxDirection }

/** Whether the wallet's record of an invoice shows it paid: settled, still on its way, or
 *  neither (no send, or only failed ones, which gave the sats back). */
const paymentStatusOf = (
  transactions: ReadonlyArray<WalletTransaction>,
): TxStatus | undefined => {
  const statuses = transactions
    .filter(({ direction }) => direction === TxDirection.Send)
    .map(({ status }) => status)
  if (statuses.includes(TxStatus.Success)) return TxStatus.Success
  if (statuses.includes(TxStatus.Pending)) return TxStatus.Pending
  return undefined
}

/** An invoice's payment hash, or undefined when it doesn't decode for the network. */
const paymentHashOf = (invoice: string, network: Network): string | undefined => {
  try {
    return getHashFromInvoice(invoice, network as NetworkLibGaloy)
  } catch {
    return undefined
  }
}

const messageOfRefusal = (
  { code, retryAfterSeconds }: CardDepositIntentError,
  LL: TranslationFunctions,
): string => {
  if (code === "RATE_LIMIT_EXCEEDED" && retryAfterSeconds !== undefined) {
    return LL.CardFlow.CardBalanceTransfer.waitAndRetry({ seconds: retryAfterSeconds })
  }
  if (code === "TOO_MANY_PENDING_DEPOSIT_INTENTS") {
    return LL.CardFlow.CardBalanceTransfer.tooManyPending()
  }
  return LL.common.error()
}

/**
 * Moves funds from a wallet into the Card Balance: blink-card names a Lightning invoice
 * for the amount, and the wallet pays it. The payment is never retried by itself.
 *
 * The deposit is kept on the phone from before its invoice is paid until where it stands
 * is known, however long that takes, so leaving the screen or restarting the app doesn't
 * lose it. A retry from the same wallet pays that same invoice, which can only be paid
 * once. Any other move first finds out where the kept deposit stands, and starts a new one
 * only once nothing of the kept one left the wallet.
 */
export const useCardTopUp = ({
  onSuccess,
}: {
  onSuccess: (outcome: CardMoveOutcome) => void
}): CardTopUp => {
  const { LL } = useI18nContext()
  const readOwner = useCardMoveOwner()
  /** A top-up swiped on another screen and still out shows here as one in progress. */
  const isTurnTaken = useSyncExternalStore(topUpGuard.subscribe, topUpGuard.isRunning)
  const { create, loading: isCreating } = useCardDepositIntentCreate()
  const [readDeposit, { loading: isReading }] = useCardCollateralDepositIntentLazyQuery({
    fetchPolicy: "network-only",
  })
  const [readPayments, { loading: isReadingPayments }] =
    useSendAttemptByPaymentHashLazyQuery({ fetchPolicy: "no-cache" })
  const { data: unauthedData } = useHomeUnauthedQuery({ fetchPolicy: "cache-first" })
  const network = unauthedData?.globals?.network
  const [lnInvoicePaymentSend, { loading: isPaying }] = useLnInvoicePaymentSendMutation()
  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const fail = (message: string) => {
    setErrorMessage(message)
    haptics.error()
  }

  /** A move left kept after its outcome is known only costs a look at its deposit on the
   *  next move, so a removal that fails is reported and the move goes on. */
  const forgetQuietly = async (ownerId: string) => {
    try {
      await forgetCardTopUpAttempt(ownerId)
    } catch (err) {
      recordAppError(toError(err))
    }
  }

  /** Where blink-card has the deposit. A look that fails throws: it is no answer. */
  const statusOf = async (intentId: string, context: DefaultContext) => {
    const { data, error } = await readDeposit({ variables: { intentId }, context })
    if (error) throw error
    return data?.cardCollateralDepositIntent?.status
  }

  /** Whether the kept invoice's payment left the wallet, by the wallet's own record of
   *  it: settled, still on its way, or never (none, or only failed ones). A look that
   *  fails, or finds no record to read, throws. */
  const paymentOf = async (
    { destination, walletId }: CardTopUpAttempt,
    context: DefaultContext,
  ) => {
    const paymentHash = network ? paymentHashOf(destination, network) : undefined
    if (!paymentHash) throw new Error("Card deposit invoice without a payment hash")

    const { data, error } = await readPayments({
      variables: { walletId, paymentHash },
      context,
    })
    if (error) throw error
    const transactions = data?.me?.defaultAccount?.walletById?.transactionsByPaymentHash
    if (!transactions) throw new Error("Card deposit payment without a wallet record")
    return paymentStatusOf(transactions)
  }

  const arrived = (): Plan => ({
    kind: "stop",
    message: LL.CardFlow.CardBalanceTransfer.earlierTransferArrived(),
  })

  const pending = (): Plan => ({
    kind: "stop",
    message: LL.CardFlow.CardBalanceTransfer.earlierTransferPending(),
  })

  /**
   * Where the kept deposit stands decides this move. Credited: the member is told and
   * nothing moves. Being credited: it can yet fail, so it stays kept and they're asked to
   * try again later. Failed: blink-card holds the payment and support credits it. Still
   * waiting, expired, or unknown to blink-card: only this phone pays the kept invoice, and
   * blink-card credits a late payment, so the wallet's record decides. A new deposit
   * starts only once nothing of the kept one left the wallet, and its last send is too
   * old to still be landing.
   */
  const reconcile = async (
    ownerId: string,
    kept: CardTopUpAttempt,
    context: DefaultContext,
  ): Promise<Plan> => {
    const status = await statusOf(kept.intentId, context)
    if (status === CardCollateralDepositIntentStatus.Consumed) {
      await forgetQuietly(ownerId)
      return arrived()
    }
    if (status === CardCollateralDepositIntentStatus.Processing) return pending()
    if (status === CardCollateralDepositIntentStatus.Failed) {
      await forgetQuietly(ownerId)
      return { kind: "stop", message: LL.CardFlow.CardBalanceTransfer.inReview() }
    }

    const payment = await paymentOf(kept, context)
    if (payment === TxStatus.Success) {
      await forgetQuietly(ownerId)
      return arrived()
    }
    if (payment === TxStatus.Pending) return pending()
    const isStillLanding = msSinceSent(kept.sentAtMs) < CARD_TOP_UP_RULE_OUT_MS
    if (isStillLanding) return pending()
    await forgetCardTopUpAttempt(ownerId)
    return { kind: "create" }
  }

  /** The same amount from the same wallet while the kept invoice can still be paid is a
   *  retry, and pays it again, kept with the time it goes out. Any other move reconciles
   *  the kept deposit first. */
  const planFor = async (
    request: CardTopUpRequest,
    ownerId: string,
    context: DefaultContext,
  ): Promise<Plan> => {
    const kept = await loadCardTopUpAttempt(ownerId)
    if (!kept) return { kind: "create" }

    const isPayable = Date.parse(kept.expiresAt) > Date.now()
    const isSameMove =
      kept.amountSats === request.amountSats && kept.walletId === request.walletId
    const isRetry = isSameMove && isPayable
    if (!isRetry) return reconcile(ownerId, kept, context)

    const resent: CardTopUpAttempt = { ...kept, sentAtMs: Date.now() }
    await saveCardTopUpAttempt(ownerId, resent)
    return { kind: "pay", attempt: resent, isResent: true }
  }

  /** A new deposit, kept before anything pays it. A write that fails throws, and the
   *  invoice isn't paid unkept. */
  const startDeposit = async (
    { walletId, amountSats }: CardTopUpRequest,
    ownerId: string,
    context: DefaultContext,
  ): Promise<Exclude<Plan, { kind: "create" }>> => {
    const { intent, error } = await create(
      amountSats,
      CardCollateralDepositMethod.Lightning,
      context,
    )
    if (!intent) {
      if (error) recordAppError(new Error(`Card deposit refused: ${error.message}`))
      const message = error ? messageOfRefusal(error, LL) : LL.common.error()
      return { kind: "stop", message }
    }

    const attempt: CardTopUpAttempt = {
      intentId: intent.intentId,
      destination: intent.destination,
      amountSats,
      expiresAt: intent.expiresAt,
      walletId,
      sentAtMs: Date.now(),
    }
    await saveCardTopUpAttempt(ownerId, attempt)
    return { kind: "pay", attempt, isResent: false }
  }

  /**
   * Pays the kept invoice from its wallet. Paid ends the move and forgets it: done, or on
   * its way while the payment is pending. A first send answered without a payment moved
   * nothing, and is forgotten. A payment without an answer stays kept for the next try,
   * and so does a send of it again answered without one: the earlier send may still be
   * landing, and paying the same invoice again stays safe.
   */
  const pay = async (
    ownerId: string,
    { attempt, isResent }: PayPlan,
    deadline: CardMoveDeadline,
  ) => {
    try {
      const { data, errors } = await lnInvoicePaymentSend({
        variables: {
          input: { walletId: attempt.walletId, paymentRequest: attempt.destination },
        },
        refetchQueries: [HomeAuthedDocument],
        context: deadline.context,
      })
      const payload = data?.lnInvoicePaymentSend
      const status = payload?.status

      if (status && PAID_STATUSES.has(status)) {
        await forgetQuietly(ownerId)
        haptics.success()
        const isPending = status === PaymentSendResult.Pending
        onSuccess(isPending ? CardMoveOutcome.OnItsWay : CardMoveOutcome.Done)
        return
      }

      const failure = errors?.length
        ? getErrorMessages(errors)
        : payload?.errors[0]?.message
      const isAnswered = Boolean(payload) || Boolean(errors?.length)
      const isUnpaid = isAnswered && !isResent
      if (isUnpaid) await forgetQuietly(ownerId)
      fail(failure ?? LL.common.error())
    } catch (err) {
      const paymentError = toError(err)
      recordAppError(paymentError)
      /** Given up at its deadline, the payment stays kept for the next try. */
      const message = deadline.hasPassed()
        ? LL.CardFlow.CardBalanceTransfer.earlierTransferPending()
        : paymentError.message
      fail(message)
    }
  }

  const topUp = async (request: CardTopUpRequest, deadline: CardMoveDeadline) => {
    const { context } = deadline
    let ownerId: string | undefined
    let plan: Plan
    try {
      ownerId = await readOwner(context)
      if (!ownerId) {
        fail(LL.common.error())
        return
      }
      plan = await planFor(request, ownerId, context)
      if (plan.kind === "create") plan = await startDeposit(request, ownerId, context)
    } catch (err) {
      recordAppError(toError(err))
      fail(LL.common.error())
      return
    }

    if (plan.kind === "stop") {
      fail(plan.message)
      return
    }
    await pay(ownerId, plan, deadline)
  }

  const execute = async (request: CardTopUpRequest) => {
    setErrorMessage(undefined)
    const result = await topUpGuard.attempt(async () => {
      const deadline = startCardMoveDeadline()
      try {
        await topUp(request, deadline)
      } finally {
        deadline.clear()
      }
    })
    if (result.status === InFlightStatus.AlreadyRunning) {
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
    }
  }

  const loading = isCreating || isReading || isReadingPayments || isPaying || isTurnTaken
  return { execute, loading, errorMessage }
}
