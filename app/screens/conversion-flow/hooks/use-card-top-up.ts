import { useState } from "react"

import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
  HomeAuthedDocument,
  PaymentSendResult,
  useCardCollateralDepositIntentLazyQuery,
  useLnInvoicePaymentSendMutation,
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
 * The deposit is kept on the phone from before its invoice is paid until the payment has
 * a clear answer, so leaving the screen or restarting the app doesn't lose it. A retry
 * pays that same invoice, which can only be paid once. Any other move first asks
 * blink-card where the kept deposit stands, and doesn't start a new one while the kept one
 * may still be paid.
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

  /**
   * The same amount while the kept invoice can still be paid is a retry, and pays it
   * again. Otherwise the kept deposit is looked up first: paid, the member is told and
   * nothing moves; still waiting, it may yet be paid, so they're asked to try again later;
   * expired, failed or unknown to blink-card, nothing of it moved and a new deposit starts.
   */
  const planFor = async (ownerId: string, amountSats: number): Promise<Plan> => {
    const kept = await loadCardTopUpAttempt(ownerId)
    if (!kept) return { kind: "create" }

    const isPayable = Date.parse(kept.expiresAt) > Date.now()
    const isRetry = kept.amountSats === amountSats && isPayable
    if (isRetry) return { kind: "pay", attempt: kept }

    const status = await statusOf(kept.intentId)
    if (status && LANDED_STATUSES.has(status)) {
      await forgetQuietly(ownerId)
      return {
        kind: "stop",
        message: LL.CardFlow.CardBalanceTransfer.earlierTransferArrived(),
      }
    }
    if (status === CardCollateralDepositIntentStatus.Pending) {
      return {
        kind: "stop",
        message: LL.CardFlow.CardBalanceTransfer.earlierTransferPending(),
      }
    }
    await forgetCardTopUpAttempt(ownerId)
    return { kind: "create" }
  }

  /** A new deposit, kept before anything pays it. A write that fails throws, and the
   *  invoice isn't paid unkept. */
  const startDeposit = async (
    ownerId: string,
    amountSats: number,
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
      recordedAtMs: Date.now(),
    }
    await saveCardTopUpAttempt(ownerId, attempt)
    return { kind: "pay", attempt }
  }

  /** Pays the kept invoice. An answer, paid or not, ends the move and forgets it; only a
   *  payment without one stays kept for the next try. */
  const pay = async (ownerId: string, walletId: string, attempt: CardTopUpAttempt) => {
    try {
      const { data, errors } = await lnInvoicePaymentSend({
        variables: { input: { walletId, paymentRequest: attempt.destination } },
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

  const execute = async ({ walletId, amountSats }: CardTopUpRequest) => {
    await guard.run(async () => {
      setErrorMessage(undefined)
      if (!accountId) {
        fail(LL.common.error())
        return
      }

      let plan: Plan
      try {
        plan = await planFor(accountId, amountSats)
        if (plan.kind === "create") plan = await startDeposit(accountId, amountSats)
      } catch (err) {
        recordAppError(toError(err))
        fail(LL.common.error())
        return
      }

      if (plan.kind === "stop") {
        fail(plan.message)
        return
      }
      await pay(accountId, walletId, plan.attempt)
    })
  }

  return { execute, loading: isCreating || isReading || isPaying, errorMessage }
}
