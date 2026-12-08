import { useCallback } from "react"

import { GraphQlApplicationError } from "@app/graphql/generated"
import { useI18nContext } from "@app/i18n/i18n-react"

/**
 * Why a custodial Lightning send-all (blink-wip#2048 SA8) did not go out. The first four
 * are the backend's error codes (blinkbitcoin/blink#238); `InsufficientBalance` is core's
 * INSUFFICIENT_BALANCE on a send-all quote; the rest are raised by the app while it
 * fetches the LNURL invoices. Nothing is sent for any of them.
 */
export const SendAllErrorCode = {
  /** The balance moved since the quote: quote again. */
  RequoteRequired: "SEND_ALL_REQUOTE_REQUIRED",
  /** The fee is not a valid quote for the invoice: quote again. */
  InvalidFee: "SEND_ALL_INVALID_FEE",
  /** Send-all is switched off: the sender types an amount instead. */
  Disabled: "SEND_ALL_DISABLED",
  /** The address can't take the whole balance (invoice #1 below it, or over its max). */
  InvoiceAmountTooLow: "SEND_ALL_INVOICE_AMOUNT_TOO_LOW",
  /** The LNURL service did not answer with an invoice. */
  LnurlUnreachable: "SEND_ALL_LNURL_UNREACHABLE",
  /** The LNURL service answered with an invoice for another amount. */
  LnurlWrongAmount: "SEND_ALL_LNURL_WRONG_AMOUNT",
  /** What is left after the fee is under the address's minimum. */
  BelowMinimum: "SEND_ALL_BELOW_MINIMUM",
  /** The balance is over the most the LNURL service takes. */
  AboveMaximum: "SEND_ALL_ABOVE_MAXIMUM",
  /** The balance can't cover the fee of any amount (core's INSUFFICIENT_BALANCE). */
  InsufficientBalance: "SEND_ALL_INSUFFICIENT_BALANCE",
} as const

/** Core's code for a balance too low to pay from, on a send-all read as `InsufficientBalance`. */
const CORE_INSUFFICIENT_BALANCE = "INSUFFICIENT_BALANCE"

export type SendAllErrorCode = (typeof SendAllErrorCode)[keyof typeof SendAllErrorCode]

const SEND_ALL_ERROR_CODES: ReadonlySet<string> = new Set(Object.values(SendAllErrorCode))

export const isSendAllErrorCode = (
  value: string | undefined | null,
): value is SendAllErrorCode =>
  value !== undefined && value !== null && SEND_ALL_ERROR_CODES.has(value)

/** The codes that mean the quote moved since review: review quotes again. */
export const SEND_ALL_REQUOTE_CODES: ReadonlySet<string> = new Set([
  SendAllErrorCode.RequoteRequired,
  SendAllErrorCode.InvalidFee,
])

/** The backend's send-all codes: core refused the send, and nothing went out. */
export const SEND_ALL_REFUSED_CODES: ReadonlySet<string> = new Set([
  SendAllErrorCode.RequoteRequired,
  SendAllErrorCode.InvalidFee,
  SendAllErrorCode.Disabled,
  SendAllErrorCode.InvoiceAmountTooLow,
])

/** Why review quotes again, for its toast: only a refused balance check says the
 *  balance changed. */
export type RequoteReason = "price" | "balance" | "fee"

export const requoteReasonFor = (raw: string | undefined): RequoteReason => {
  if (raw === SendAllErrorCode.RequoteRequired) return "balance"
  if (raw === SendAllErrorCode.InvalidFee) return "fee"
  return "price"
}

/** Ruled 2026-12-02 (blink-wip#2048 SA8): review quotes a moved send-all again at most this
 *  many times, then shows the error. */
export const MAX_SEND_ALL_REQUOTES = 2

/**
 * Shared screens read a failure by its message, as self-custodial codes travel. A send-all
 * error carries its code in the message so it is matched on the code, never the text.
 */
export const classifySendAllErrors = (
  errors: readonly Pick<GraphQlApplicationError, "message" | "code">[] | undefined,
): readonly GraphQlApplicationError[] | undefined =>
  errors?.map((error) => {
    const code =
      error.code === CORE_INSUFFICIENT_BALANCE
        ? SendAllErrorCode.InsufficientBalance
        : error.code
    return {
      __typename: "GraphQLApplicationError" as const,
      message: isSendAllErrorCode(code) ? code : error.message,
      code: error.code,
    }
  })

/** A send-all failure raised by the app, shaped like the backend's. */
export const sendAllError = (code: SendAllErrorCode): GraphQlApplicationError => ({
  __typename: "GraphQLApplicationError",
  message: code,
  code,
})

/** An LNURL service's bounds, formatted, for the copy that names them. */
export type SendAllBoundsText = { minAmount?: string; maxAmount?: string }

/** The copy for a send-all failure, or undefined for any other raw failure. A bound the
 *  copy names but `bounds` lacks falls back to a sentence without it. */
export const useSendAllErrorCopy = () => {
  const { LL } = useI18nContext()

  return useCallback(
    (raw: string | undefined, bounds: SendAllBoundsText = {}): string | undefined => {
      const { minAmount, maxAmount } = bounds
      switch (raw) {
        case SendAllErrorCode.RequoteRequired:
          return LL.SendBitcoinConfirmationScreen.sendAllKeepsMoving()
        case SendAllErrorCode.InvalidFee:
          return LL.SendBitcoinConfirmationScreen.sendAllFeeChanged()
        case SendAllErrorCode.Disabled:
          return LL.SendBitcoinConfirmationScreen.sendAllUnavailable()
        case SendAllErrorCode.InvoiceAmountTooLow:
          return LL.SendBitcoinConfirmationScreen.sendAllAddressCantReceive()
        case SendAllErrorCode.AboveMaximum:
          return maxAmount
            ? LL.SendBitcoinConfirmationScreen.sendAllAddressMaximum({ maxAmount })
            : LL.SendBitcoinConfirmationScreen.sendAllAddressCantReceive()
        case SendAllErrorCode.BelowMinimum:
          return minAmount
            ? LL.SendBitcoinConfirmationScreen.sendAllBelowMinimum({ minAmount })
            : LL.SendBitcoinConfirmationScreen.sendAllAddressCantReceive()
        case SendAllErrorCode.InsufficientBalance:
          return LL.SendBitcoinConfirmationScreen.sendAllBalanceTooLow()
        case SendAllErrorCode.LnurlUnreachable:
          return LL.SendBitcoinScreen.failedToFetchLnurlInvoice()
        case SendAllErrorCode.LnurlWrongAmount:
          return LL.SendBitcoinScreen.lnurlInvoiceIncorrectAmount()
        default:
          return undefined
      }
    },
    [LL],
  )
}
