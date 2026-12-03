import { WalletCurrency } from "@app/graphql/generated"
import type { SendAttempt, SendAttemptRequest } from "@app/types/send-attempt"

import { PaymentDetail } from "./payment-details/index.types"

/** The send as the guard needs it, short of the key the send hook mints for it. */
export type SendAttemptDraft = Omit<SendAttempt, "idempotencyKey">

/** Why a guarded send did not go out. Each is the failure code its copy is told by. */
export const SendAttemptRefusal = {
  /** An earlier send to the destination, for another amount, already went out. */
  EarlierPaymentFound: "send-attempt-earlier-payment-found",
  /** An earlier send to the destination was made too recently to rule it out. */
  MayStillLand: "send-attempt-may-still-land",
  /** An earlier send to the destination could not be looked for. */
  HistoryUnreadable: "send-attempt-history-unreadable",
  /** The send could not be made safe, so nothing went out. */
  NotStarted: "send-attempt-not-started",
} as const

export type SendAttemptRefusal =
  (typeof SendAttemptRefusal)[keyof typeof SendAttemptRefusal]

/**
 * What the sender asked a send for: as they entered it, by the code of the currency they
 * entered it in, and as it leaves the wallet, by the wallet's currency, never its code
 * (sats entered on the keypad are coded `SAT`, the same sats converted from fiat `BTC`).
 */
const requestOf = ({
  unitOfAccountAmount,
  settlementAmount,
}: PaymentDetail<WalletCurrency>): SendAttemptRequest => ({
  entered: `${unitOfAccountAmount.currencyCode}:${unitOfAccountAmount.amount}`,
  settlement: `${settlementAmount.currency}:${settlementAmount.amount}`,
})

/**
 * The send on review, read as it goes out, for the guard to remember: none to read for a
 * detail that doesn't say what finds it (a self-custodial send guards itself), and
 * nothing read when it can't say this time.
 */
export const sendAttemptDraftOf = (
  paymentDetail: PaymentDetail<WalletCurrency>,
): (() => SendAttemptDraft | undefined) | undefined => {
  const { sendAttemptTarget } = paymentDetail
  if (!sendAttemptTarget) return undefined
  return () => {
    const target = sendAttemptTarget()
    if (!target) return undefined
    return {
      destination: paymentDetail.destination,
      target,
      sendingWalletId: paymentDetail.sendingWalletDescriptor.id,
      request: requestOf(paymentDetail),
    }
  }
}
