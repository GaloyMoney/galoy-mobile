import {
  LnUrlPayServiceResponse,
  LNURLPaySuccessAction,
  requestInvoiceWithServiceParams,
  Satoshis,
} from "lnurl-pay"

import { PaymentSendResult, WalletCurrency } from "@app/graphql/generated"
import { toWalletAmount } from "@app/types/amounts"
import { reportError } from "@app/utils/error-logging"
import { fetchLnurlPayJson } from "@app/utils/lnurl-fetch"

import {
  classifySendAllErrors,
  SEND_ALL_REFUSED_CODES,
  sendAllError,
  SendAllErrorCode,
} from "../send-all-error"

import {
  GetFee,
  GetFeeParams,
  IdempotencyKeyRef,
  SendPaymentMutation,
} from "./index.types"

/**
 * A custodial Lightning send-all (blink-wip#2048 SA8): the whole Bitcoin wallet balance,
 * with the fee taken out of it. The quote names what the recipient gets and the fee, which
 * add up to the balance; the send passes the quote back and core checks it still holds.
 */
export type SendAllQuote = {
  /** What the recipient gets, in sats. */
  amount: number
  /** The balance less `amount`, in sats. */
  fee: number
  /** The invoice the send pays: the quoted one, or LNURL invoice #2. */
  paymentRequest: string
  successAction?: LNURLPaySuccessAction
}

/** The quote review stands on, for the send to pass back. Cleared at each new quote. */
export type SendAllQuoteRef = {
  current?: SendAllQuote
  /** The newest quote asked for. Only it may write `current`: an older one that answers
   *  after it was never on screen, and must not be sent. */
  latest?: object
  /** The invoice the last send paid, to check the ledger by after a 409. */
  sentPaymentRequest?: string
  /** That invoice's success action, for the completed screen after a 409. */
  sentSuccessAction?: LNURLPaySuccessAction
}

/** Starts a quote: clears the one on record and returns the write for this quote, which
 *  does nothing once a newer quote has started. */
const startQuote = (quoteRef: SendAllQuoteRef) => {
  const token = {}
  quoteRef.latest = token
  quoteRef.current = undefined
  return (quote: SendAllQuote): SendAllQuote => {
    if (quoteRef.latest === token) quoteRef.current = quote
    return quote
  }
}

type ProbeResult =
  | { amount: number; fee: number; errors?: undefined }
  | {
      amount?: undefined
      fee?: undefined
      errors?: ReturnType<typeof classifySendAllErrors>
    }

const probeSendAll = async ({
  getFeeFns,
  walletId,
  paymentRequest,
}: {
  getFeeFns: GetFeeParams
  walletId: string
  paymentRequest: string
}): Promise<ProbeResult> => {
  const { data } = await getFeeFns.lnInvoiceSendAllFeeProbe({
    variables: { input: { walletId, paymentRequest } },
  })
  const payload = data?.lnInvoiceSendAllFeeProbe
  const errors = classifySendAllErrors(payload?.errors)
  if (errors?.length) return { errors }
  if (typeof payload?.amount !== "number" || typeof payload?.fee !== "number") return {}
  return { amount: payload.amount, fee: payload.fee }
}

const quoteResult = <T extends WalletCurrency>(
  quote: SendAllQuote,
): Awaited<ReturnType<GetFee<T>>> => ({
  amount: toWalletAmount({ amount: quote.fee, currency: WalletCurrency.Btc as T }),
  quotedAmount: toWalletAmount({
    amount: quote.amount,
    currency: WalletCurrency.Btc as T,
  }),
})

/** The quote for an invoice with no amount: the invoice itself is probed and paid. */
export const createInvoiceSendAllGetFee =
  <T extends WalletCurrency>({
    walletId,
    paymentRequest,
    quoteRef,
  }: {
    walletId: string
    paymentRequest: string
    quoteRef: SendAllQuoteRef
  }): GetFee<T> =>
  async (getFeeFns) => {
    const record = startQuote(quoteRef)
    const probe = await probeSendAll({ getFeeFns, walletId, paymentRequest })
    if (probe.amount === undefined) return { errors: probe.errors }

    return quoteResult<T>(
      record({ amount: probe.amount, fee: probe.fee, paymentRequest }),
    )
  }

type LnurlInvoice =
  | { invoice: string; successAction?: LNURLPaySuccessAction; error?: undefined }
  | { error: SendAllErrorCode; invoice?: undefined }

const fetchLnurlInvoice = async ({
  lnurlParams,
  sats,
  comment,
}: {
  lnurlParams: LnUrlPayServiceResponse
  sats: number
  comment?: string
}): Promise<LnurlInvoice> => {
  try {
    const result = await requestInvoiceWithServiceParams({
      params: lnurlParams,
      tokens: sats as Satoshis,
      ...(comment ? { comment } : {}),
      fetchGet: fetchLnurlPayJson,
    })
    if (!result.hasValidAmount) return { error: SendAllErrorCode.LnurlWrongAmount }
    return { invoice: result.invoice, successAction: result.successAction }
  } catch (error) {
    reportError("send-bitcoin-send-all", error)
    return { error: SendAllErrorCode.LnurlUnreachable }
  }
}

/**
 * The quote for an LNURL or Lightning address, which answers with invoices that carry an
 * amount: invoice #1 for the whole balance is only probed, never paid, and invoice #2 for
 * the quoted amount is the one the send pays. A new quote fetches both again, for the
 * balance as it is now: core refuses invoice #1 below it.
 */
export const createLnurlSendAllGetFee =
  <T extends WalletCurrency>({
    walletId,
    lnurlParams,
    balanceSats,
    comment,
    quoteRef,
  }: {
    walletId: string
    lnurlParams: LnUrlPayServiceResponse
    /** The balance the slider read, used only when the live one can't be read. */
    balanceSats: number
    comment?: string
    quoteRef: SendAllQuoteRef
  }): GetFee<T> =>
  async (getFeeFns) => {
    const record = startQuote(quoteRef)
    const liveBalanceSats = (await getFeeFns.walletBalanceSats(walletId)) ?? balanceSats
    if (liveBalanceSats <= 0) {
      return { errors: [sendAllError(SendAllErrorCode.InsufficientBalance)] }
    }
    if (lnurlParams.max && liveBalanceSats > lnurlParams.max) {
      return { errors: [sendAllError(SendAllErrorCode.AboveMaximum)] }
    }

    const first = await fetchLnurlInvoice({ lnurlParams, sats: liveBalanceSats })
    if (first.error) return { errors: [sendAllError(first.error)] }

    const probe = await probeSendAll({
      getFeeFns,
      walletId,
      paymentRequest: first.invoice,
    })
    if (probe.amount === undefined) return { errors: probe.errors }
    if (lnurlParams.min && probe.amount < lnurlParams.min) {
      return { errors: [sendAllError(SendAllErrorCode.BelowMinimum)] }
    }

    const second = await fetchLnurlInvoice({ lnurlParams, sats: probe.amount, comment })
    if (second.error) return { errors: [sendAllError(second.error)] }

    return quoteResult<T>(
      record({
        amount: probe.amount,
        fee: probe.fee,
        paymentRequest: second.invoice,
        successAction: second.successAction,
      }),
    )
  }

/**
 * The send for the quote on record. An invoice with no amount passes the quoted amount;
 * one with an amount (LNURL invoice #2) is paid at its own and passes none.
 */
export const createSendAllMutation =
  ({
    walletId,
    memo,
    quoteRef,
    idempotencyKeyRef,
    isAmountInInvoice,
  }: {
    walletId: string
    memo?: string
    quoteRef: SendAllQuoteRef
    idempotencyKeyRef: IdempotencyKeyRef
    isAmountInInvoice: boolean
  }): SendPaymentMutation =>
  async ({ lnInvoicePaymentSendAll }) => {
    const quote = quoteRef.current
    if (!quote) {
      // Nothing went out under the key, so the next attempt mints its own.
      idempotencyKeyRef.current = undefined
      return {
        status: PaymentSendResult.Failure,
        errors: [sendAllError(SendAllErrorCode.RequoteRequired)],
      }
    }

    quoteRef.sentPaymentRequest = quote.paymentRequest
    quoteRef.sentSuccessAction = quote.successAction
    const { data } = await lnInvoicePaymentSendAll({
      variables: {
        input: {
          walletId,
          paymentRequest: quote.paymentRequest,
          fee: quote.fee,
          amount: isAmountInInvoice ? undefined : quote.amount,
          memo,
        },
      },
    })
    const payload = data?.lnInvoicePaymentSendAll
    const errors = classifySendAllErrors(payload?.errors)
    // Core refused it by its code, so nothing went out under the key; core answers a used
    // key with a 409, so the next attempt mints its own.
    if (errors?.some(({ message }) => SEND_ALL_REFUSED_CODES.has(message))) {
      idempotencyKeyRef.current = undefined
    }

    const settlementVia = payload?.transaction?.settlementVia
    return {
      status: payload?.status,
      errors,
      transaction: payload?.transaction,
      extraInfo: {
        preimage:
          settlementVia?.__typename === "SettlementViaLn" ||
          settlementVia?.__typename === "SettlementViaIntraLedger"
            ? settlementVia.preImage
            : undefined,
        successAction: quote.successAction,
      },
    }
  }
