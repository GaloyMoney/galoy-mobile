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
  UnreadableCardMoveError,
} from "./card-transfer-attempt"
import {
  CardMoveAcknowledgement,
  CardMoveConfirmation,
  useCardMoveConfirmation,
} from "./use-card-move-confirmation"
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
  /** A top-up held for the member's go-ahead, with what they're shown. */
  confirmation?: CardMoveConfirmation
  /** Sends the held top-up, as the member confirmed it. */
  confirm: () => Promise<void>
  /** Drops the held top-up: nothing is sent, and what's kept stays. */
  dismiss: () => void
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
 *  new deposit, stop with what the member is told, or wait for their go-ahead. */
type Plan =
  | {
      kind: "pay"
      attempt: CardTopUpAttempt
      isResent: boolean
      /** The failed deposit it replaced on the member's go-ahead, kept again if this
       *  one's payment is answered unpaid: nothing went out on the go-ahead. */
      replacing?: CardTopUpAttempt
    }
  | { kind: "create"; replacing?: CardTopUpAttempt }
  | { kind: "stop"; message: string }
  | {
      kind: "confirm"
      acknowledgement: CardMoveAcknowledgement
      pendingAmountSats?: number
    }

type PayPlan = Extract<Plan, { kind: "pay" }>

/** Whose move it is, what its requests go out with, and what the member confirmed. */
type MoveScope = {
  ownerId: string
  context: DefaultContext
  acknowledgement?: CardMoveAcknowledgement
}
type ConfirmPlan = Extract<Plan, { kind: "confirm" }>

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
  const held = useCardMoveConfirmation<CardTopUpRequest>()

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

  /** Whether the member said to send anyway of this very deposit. */
  const isGoAheadFor = (
    kept: CardTopUpAttempt,
    acknowledgement?: CardMoveAcknowledgement,
  ) =>
    acknowledgement?.kind === "failedDeposit" &&
    acknowledgement.intentId === kept.intentId

  /** The go-ahead a new deposit waits for while the kept one is with support. */
  const askAboutFailed = (kept: CardTopUpAttempt): ConfirmPlan => ({
    kind: "confirm",
    acknowledgement: { kind: "failedDeposit", intentId: kept.intentId },
    pendingAmountSats: kept.amountSats,
  })

  /** blink-card couldn't credit the kept deposit, and it stays that way: support credits
   *  it outside the deposit, so nothing ever says it can't still land. It stays kept, and
   *  a new one goes out only on the member's go-ahead for that same deposit. */
  const failedDeposit = (
    kept: CardTopUpAttempt,
    acknowledgement?: CardMoveAcknowledgement,
  ): Plan => {
    if (isGoAheadFor(kept, acknowledgement)) return { kind: "create", replacing: kept }
    return askAboutFailed(kept)
  }

  /**
   * Where the kept deposit stands decides this move. Credited: the member is told and
   * nothing moves. Being credited: it can yet fail, so it stays kept and they're asked to
   * try again later. Failed: support may still credit it, so it stays kept and a new one
   * waits for the member's go-ahead. Still waiting, expired, or unknown to blink-card:
   * only this phone pays the kept invoice, and blink-card credits a late payment, so the
   * wallet's record decides. A new deposit starts only once nothing of the kept one left
   * the wallet, and its last send is too old to still be landing.
   */
  const reconcile = async (
    kept: CardTopUpAttempt,
    { ownerId, context, acknowledgement }: MoveScope,
  ): Promise<Plan> => {
    const status = await statusOf(kept.intentId, context)
    if (status === CardCollateralDepositIntentStatus.Consumed) {
      await forgetQuietly(ownerId)
      return arrived()
    }
    if (status === CardCollateralDepositIntentStatus.Processing) return pending()
    if (status === CardCollateralDepositIntentStatus.Failed) {
      return failedDeposit(kept, acknowledgement)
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

  /** The kept deposit, or null when nothing is kept, or when the member said to go ahead
   *  of one kept that can't be read. Otherwise that one waits for their go-ahead: what it
   *  was may still be credited. */
  const keptFor = async (
    ownerId: string,
    acknowledgement?: CardMoveAcknowledgement,
  ): Promise<CardTopUpAttempt | null | Plan> => {
    try {
      return await loadCardTopUpAttempt(ownerId)
    } catch (err) {
      if (!(err instanceof UnreadableCardMoveError)) throw err
      if (acknowledgement?.kind === "unreadable") return null
      return { kind: "confirm", acknowledgement: { kind: "unreadable" } }
    }
  }

  /** The same amount from the same wallet while the kept invoice can still be paid is a
   *  retry, and pays it again, kept with the time it goes out. Any other move reconciles
   *  the kept deposit first. */
  const planFor = async (request: CardTopUpRequest, scope: MoveScope): Promise<Plan> => {
    const { ownerId, acknowledgement } = scope
    const kept = await keptFor(ownerId, acknowledgement)
    if (!kept) return { kind: "create" }
    if ("kind" in kept) return kept

    const isPayable = Date.parse(kept.expiresAt) > Date.now()
    const isSameMove =
      kept.amountSats === request.amountSats && kept.walletId === request.walletId
    /** Sent anyway of this deposit, the move reads it again rather than paying it. */
    const isRetry = isSameMove && isPayable && !isGoAheadFor(kept, acknowledgement)
    if (!isRetry) return reconcile(kept, scope)

    const resent: CardTopUpAttempt = { ...kept, sentAtMs: Date.now() }
    await saveCardTopUpAttempt(ownerId, resent)
    return { kind: "pay", attempt: resent, isResent: true }
  }

  /** A new deposit, kept before anything pays it, in place of any failed one it replaces.
   *  A write that fails throws, and the invoice isn't paid unkept. */
  const startDeposit = async (
    { walletId, amountSats }: CardTopUpRequest,
    { ownerId, context }: MoveScope,
    replacing?: CardTopUpAttempt,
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
    return { kind: "pay", attempt, isResent: false, replacing }
  }

  /** Keeps a failed deposit again once the move sent in its place sent nothing. A write
   *  that fails is reported: the next move then reads nothing kept. */
  const keepAgainQuietly = async (ownerId: string, attempt: CardTopUpAttempt) => {
    try {
      await saveCardTopUpAttempt(ownerId, attempt)
    } catch (err) {
      recordAppError(toError(err))
    }
  }

  /** Whether blink-card couldn't credit the deposit an already paid invoice is for, or
   *  undefined when it can't say: reported, and the paid move stays kept. */
  const isFailedDeposit = async (
    attempt: CardTopUpAttempt,
    deadline: CardMoveDeadline,
  ): Promise<boolean | undefined> => {
    try {
      const status = await statusOf(attempt.intentId, deadline.context)
      return status === CardCollateralDepositIntentStatus.Failed
    } catch (err) {
      recordAppError(toError(err))
      return undefined
    }
  }

  /**
   * Pays the kept invoice from its wallet. Paid ends the move and forgets it: done, or on
   * its way while the payment is pending. An invoice already paid whose deposit blink-card
   * couldn't credit stays kept, and a new one waits for the member's go-ahead. A first
   * send answered without a payment moved nothing, and is forgotten. A payment without an
   * answer stays kept for the next try, and so does a send of it again answered without
   * one: the earlier send may still be landing, and paying the same invoice again stays
   * safe.
   */
  const pay = async (
    ownerId: string,
    { attempt, isResent, replacing }: PayPlan,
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

      const isAlreadyPaid = status === PaymentSendResult.AlreadyPaid
      const isDepositFailed = isAlreadyPaid
        ? await isFailedDeposit(attempt, deadline)
        : false
      if (isDepositFailed === undefined) {
        fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
        return
      }
      if (isDepositFailed) {
        holdForGoAhead(
          { walletId: attempt.walletId, amountSats: attempt.amountSats },
          askAboutFailed(attempt),
        )
        return
      }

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
      if (isUnpaid && replacing) await keepAgainQuietly(ownerId, replacing)
      if (isUnpaid && !replacing) await forgetQuietly(ownerId)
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

  /** Holds the move until the member says to send it anyway. */
  const holdForGoAhead = (request: CardTopUpRequest, plan: ConfirmPlan) => {
    held.hold(request, plan.acknowledgement, {
      pendingAmountSats: plan.pendingAmountSats,
    })
    haptics.error()
  }

  const topUp = async (
    request: CardTopUpRequest,
    deadline: CardMoveDeadline,
    acknowledgement?: CardMoveAcknowledgement,
  ) => {
    const { context } = deadline
    let ownerId: string | undefined
    let plan: Plan
    try {
      ownerId = await readOwner(context)
      if (!ownerId) {
        fail(LL.common.error())
        return
      }
      const scope = { ownerId, context, acknowledgement }
      plan = await planFor(request, scope)
      if (plan.kind === "create")
        plan = await startDeposit(request, scope, plan.replacing)
    } catch (err) {
      recordAppError(toError(err))
      fail(LL.common.error())
      return
    }

    if (plan.kind === "stop") {
      fail(plan.message)
      return
    }
    if (plan.kind === "confirm") {
      holdForGoAhead(request, plan)
      return
    }
    await pay(ownerId, plan, deadline)
  }

  const run = async (
    request: CardTopUpRequest,
    acknowledgement?: CardMoveAcknowledgement,
  ) => {
    setErrorMessage(undefined)
    const result = await topUpGuard.attempt(async () => {
      const deadline = startCardMoveDeadline()
      try {
        await topUp(request, deadline, acknowledgement)
      } finally {
        deadline.clear()
      }
    })
    if (result.status === InFlightStatus.AlreadyRunning) {
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
    }
  }

  const execute = (request: CardTopUpRequest) => run(request)

  const confirm = async () => {
    const heldMove = held.release()
    if (heldMove) await run(heldMove.request, heldMove.acknowledgement)
  }

  const loading = isCreating || isReading || isReadingPayments || isPaying || isTurnTaken
  return {
    execute,
    loading,
    errorMessage,
    confirmation: held.confirmation,
    confirm,
    dismiss: held.drop,
  }
}
