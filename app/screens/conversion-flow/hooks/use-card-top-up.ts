import { useState } from "react"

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
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import {
  CardDepositIntentError,
  useCardDepositIntentCreate,
} from "@app/hooks/use-card-deposit-intent"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { haptics } from "@app/utils/haptics"
import {
  getHashFromInvoice,
  Network as NetworkLibGaloy,
} from "@blinkbitcoin/blink-client"

import {
  CardTopUpAttempt,
  forgetCardTopUpAttempt,
  loadCardTopUpAttempt,
  saveCardTopUpAttempt,
} from "./card-transfer-attempt"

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

/** blink-card holds the deposit's payment: crediting it, or credited. */
const LANDED_STATUSES: ReadonlySet<CardCollateralDepositIntentStatus> = new Set([
  CardCollateralDepositIntentStatus.Processing,
  CardCollateralDepositIntentStatus.Consumed,
])

/** What the move kept from before leaves this one to do: pay its invoice again, start a
 *  new deposit, or stop with what the member is told. */
type Plan =
  | { kind: "pay"; attempt: CardTopUpAttempt }
  | { kind: "create" }
  | { kind: "stop"; message: string }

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
export const useCardTopUp = ({ onSuccess }: { onSuccess: () => void }): CardTopUp => {
  const { LL } = useI18nContext()
  const guard = useInFlightGuard()
  const { activeAccount } = useAccountRegistry()
  const accountId = activeAccount?.id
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
  const statusOf = async (intentId: string) => {
    const { data, error } = await readDeposit({ variables: { intentId } })
    if (error) throw error
    return data?.cardCollateralDepositIntent?.status
  }

  /** Whether the kept invoice's payment left the wallet, by the wallet's own record of
   *  it: settled, still on its way, or never (none, or only failed ones). A look that
   *  fails, or finds no record to read, throws. */
  const paymentOf = async ({ destination, walletId }: CardTopUpAttempt) => {
    const paymentHash = network ? paymentHashOf(destination, network) : undefined
    if (!paymentHash) throw new Error("Card deposit invoice without a payment hash")

    const { data, error } = await readPayments({ variables: { walletId, paymentHash } })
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
   * Where the kept deposit stands decides this move. Credited or being credited: the
   * member is told and nothing moves. Still waiting: it may yet be paid, so they're asked
   * to try again later. Failed: blink-card holds the payment and support credits it.
   * Expired, or unknown to blink-card: a payment can still arrive and be credited late,
   * so the wallet's record decides, and a new deposit starts only once nothing of the
   * kept one left the wallet.
   */
  const reconcile = async (ownerId: string, kept: CardTopUpAttempt): Promise<Plan> => {
    const status = await statusOf(kept.intentId)
    if (status && LANDED_STATUSES.has(status)) {
      await forgetQuietly(ownerId)
      return arrived()
    }
    if (status === CardCollateralDepositIntentStatus.Pending) return pending()
    if (status === CardCollateralDepositIntentStatus.Failed) {
      await forgetQuietly(ownerId)
      return { kind: "stop", message: LL.CardFlow.CardBalanceTransfer.inReview() }
    }

    const payment = await paymentOf(kept)
    if (payment === TxStatus.Success) {
      await forgetQuietly(ownerId)
      return arrived()
    }
    if (payment === TxStatus.Pending) return pending()
    await forgetCardTopUpAttempt(ownerId)
    return { kind: "create" }
  }

  /** The same amount from the same wallet while the kept invoice can still be paid is a
   *  retry, and pays it again. Any other move reconciles the kept deposit first. */
  const planFor = async (request: CardTopUpRequest, ownerId: string): Promise<Plan> => {
    const kept = await loadCardTopUpAttempt(ownerId)
    if (!kept) return { kind: "create" }

    const isPayable = Date.parse(kept.expiresAt) > Date.now()
    const isSameMove =
      kept.amountSats === request.amountSats && kept.walletId === request.walletId
    const isRetry = isSameMove && isPayable
    if (isRetry) return { kind: "pay", attempt: kept }
    return reconcile(ownerId, kept)
  }

  /** A new deposit, kept before anything pays it. A write that fails throws, and the
   *  invoice isn't paid unkept. */
  const startDeposit = async (
    { walletId, amountSats }: CardTopUpRequest,
    ownerId: string,
  ): Promise<Exclude<Plan, { kind: "create" }>> => {
    const { intent, error } = await create(
      amountSats,
      CardCollateralDepositMethod.Lightning,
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
    }
    await saveCardTopUpAttempt(ownerId, attempt)
    return { kind: "pay", attempt }
  }

  /** Pays the kept invoice from its wallet. An answer, paid or not, ends the move and
   *  forgets it; only a payment without one stays kept for the next try. */
  const pay = async (ownerId: string, attempt: CardTopUpAttempt) => {
    try {
      const { data, errors } = await lnInvoicePaymentSend({
        variables: {
          input: { walletId: attempt.walletId, paymentRequest: attempt.destination },
        },
        refetchQueries: [HomeAuthedDocument],
      })
      const payload = data?.lnInvoicePaymentSend
      const status = payload?.status

      if (status && PAID_STATUSES.has(status)) {
        await forgetQuietly(ownerId)
        haptics.success()
        onSuccess()
        return
      }

      const failure = errors?.length
        ? getErrorMessages(errors)
        : payload?.errors[0]?.message
      const isAnswered = Boolean(payload) || Boolean(errors?.length)
      if (isAnswered) await forgetQuietly(ownerId)
      fail(failure ?? LL.common.error())
    } catch (err) {
      const paymentError = toError(err)
      recordAppError(paymentError)
      fail(paymentError.message)
    }
  }

  const execute = async (request: CardTopUpRequest) => {
    await guard.run(async () => {
      setErrorMessage(undefined)
      if (!accountId) {
        fail(LL.common.error())
        return
      }

      let plan: Plan
      try {
        plan = await planFor(request, accountId)
        if (plan.kind === "create") plan = await startDeposit(request, accountId)
      } catch (err) {
        recordAppError(toError(err))
        fail(LL.common.error())
        return
      }

      if (plan.kind === "stop") {
        fail(plan.message)
        return
      }
      await pay(accountId, plan.attempt)
    })
  }

  const loading = isCreating || isReading || isReadingPayments || isPaying
  return { execute, loading, errorMessage }
}
