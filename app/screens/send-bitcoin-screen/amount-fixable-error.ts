import { WalletCurrency } from "@app/graphql/generated"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"

import {
  isSendAllErrorCode,
  MAX_SEND_ALL_REQUOTES,
  requoteReasonFor,
  SEND_ALL_REQUOTE_CODES,
  SendAllErrorCode,
  type RequoteReason,
} from "./send-all-error"

const AMOUNT_ERROR_CODES: ReadonlySet<string> = new Set([
  SelfCustodialErrorCode.InsufficientFunds,
  SelfCustodialErrorCode.BelowMinimum,
  SendAllErrorCode.Disabled,
  SendAllErrorCode.InvoiceAmountTooLow,
  SendAllErrorCode.AboveMaximum,
  SendAllErrorCode.InsufficientBalance,
])

/** True when the failure is a classified code about the amount itself (too little
 *  balance, too small to send, a send-all that can't go out), so picking a different
 *  amount can resolve it. Server text never qualifies: its wording is not a contract,
 *  and it must not choose an action that builds a new payment. */
export const isAmountFixableError = (raw: string | undefined): boolean =>
  raw !== undefined && AMOUNT_ERROR_CODES.has(raw)

const SELF_CUSTODIAL_REQUOTE_CODES: ReadonlySet<string> = new Set([
  SelfCustodialErrorCode.QuoteMoved,
  SelfCustodialErrorCode.BalanceMoved,
])

/** True when a send-all stopped because its quote moved since review: nothing was sent,
 *  and review quotes it again rather than show a failure (blink-wip#2048 E4, SA8). */
export const isQuoteMovedError = (raw: string | undefined): boolean =>
  raw !== undefined &&
  (SELF_CUSTODIAL_REQUOTE_CODES.has(raw) || SEND_ALL_REQUOTE_CODES.has(raw))

/** Whether review quotes a moved send-all again after `requotes` automatic requotes. A
 *  custodial send-all stops after MAX_SEND_ALL_REQUOTES and shows its error instead. */
export const shouldRequote = (raw: string | undefined, requotes: number): boolean =>
  isQuoteMovedError(raw) &&
  !(isSendAllErrorCode(raw) && requotes >= MAX_SEND_ALL_REQUOTES)

/** A self-custodial dollar send stopped at the slide because what arrives moved by more
 *  than a cent since review (blink-wip#2426 R5): review says so in a sheet, not a toast. */
export const isDollarPriceMoved = (
  raw: string | undefined,
  currency: WalletCurrency,
): boolean => raw === SelfCustodialErrorCode.QuoteMoved && currency === WalletCurrency.Usd

/** Why review quotes a moved send again, for its toast: a dollar send-all whose balance
 *  moved says the balance changed (blink-wip#2426), as a refused balance check does. */
export const movedQuoteReason = (raw: string | undefined): RequoteReason => {
  if (raw === SelfCustodialErrorCode.BalanceMoved) return "balance"
  return requoteReasonFor(raw)
}

/** A dollar send converted its dollars and then did not pay (blink-wip#2426 R6). */
export const isUnpaidConversion = (raw: string | undefined): raw is string =>
  raw === SelfCustodialErrorCode.ConvertedNotSent ||
  raw === SelfCustodialErrorCode.ConvertedNotSentConvertingBack

/** With stable balance on, the SDK turns an unpaid conversion's sats back into dollars. */
export const isUnpaidConversionConvertingBack = (raw: string | undefined): boolean =>
  raw === SelfCustodialErrorCode.ConvertedNotSentConvertingBack
