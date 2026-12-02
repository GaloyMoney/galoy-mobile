import {
  ConversionInfo_Tags as ConversionInfoTag,
  ConversionPurpose_Tags as ConversionPurposeTag,
  PaymentDetails,
  PaymentStatus,
  PaymentType,
  type BreezSdkInterface,
  type Payment,
} from "@breeztech/breez-sdk-spark-react-native"

import { listPayments } from "../bridge"

import { isUndescribedSend } from "./lost-send"

/** The conversion a send just made is among the wallet's newest payments. */
const RECENT_PAYMENTS = 10

/** A dollar send's attempt that went out: the request it paid, and when, by this
 *  device's clock. */
export type DispatchedAttempt = { paymentRequest: string; dispatchedAtMs: number }

const isLightningSendOf = (payment: Payment, paymentRequest: string): boolean => {
  const { details } = payment
  if (payment.paymentType !== PaymentType.Send) return false
  if (!details || !PaymentDetails.Lightning.instanceOf(details)) return false
  return details.inner.invoice === paymentRequest
}

/** The history holds receipts too, and a receipt the wallet has not described yet spends
 *  nothing: only an outgoing one may be a send still on its way. */
const isUndescribedOutgoing = (payment: Payment): boolean =>
  payment.paymentType === PaymentType.Send && isUndescribedSend(payment)

/** The sats a dollar send's conversion put in the wallet to pay `paymentRequest` with. */
const isConversionFor = (payment: Payment, paymentRequest: string): boolean => {
  const { details } = payment
  if (payment.paymentType !== PaymentType.Receive) return false
  if (!details || !PaymentDetails.Spark.instanceOf(details)) return false
  const conversion = details.inner.conversionInfo
  if (conversion?.tag !== ConversionInfoTag.Amm) return false
  const { purpose } = conversion.inner
  if (purpose?.tag !== ConversionPurposeTag.OngoingPayment) return false
  return purpose.inner.paymentRequest === paymentRequest
}

/**
 * Whether a dollar send's attempt converted its dollars and then did not pay its request
 * (blink-wip#2426 R6). The SDK keeps no failed Lightning payment for it: what it leaves is
 * the conversion, a USDB send and the sats it bought, both naming the payment request.
 * So the newest of what the wallet holds for that request decides: the sats of a
 * conversion with no Lightning payment of it after them. A failed payment of it is not
 * one, and an older payment of the same request does not count either. Newest first.
 *
 * Only a conversion made since the attempt went out is its own: an earlier attempt to
 * the same request, retried, left its conversion behind. A device clock running ahead
 * of the server's misses this attempt's, and the send keeps its own failure.
 *
 * Only a history that shows nothing in flight can say so. A send the wallet has not
 * described yet may be this one, still on its way (the lost-send lookup reads it the same
 * way), and the sats are not to be offered back while it may spend them.
 */
export const hasConversionLeftUnpaid = async (
  sdk: BreezSdkInterface,
  { paymentRequest, dispatchedAtMs }: DispatchedAttempt,
): Promise<boolean> => {
  const sinceSec = Math.floor(dispatchedAtMs / 1000)
  const { payments } = await listPayments(sdk, 0, RECENT_PAYMENTS)
  const isAnySendInFlightUnread = payments.some(isUndescribedOutgoing)
  if (isAnySendInFlightUnread) return false
  for (const payment of payments) {
    const isPaymentOfIt =
      isLightningSendOf(payment, paymentRequest) &&
      payment.status !== PaymentStatus.Failed
    if (isPaymentOfIt) return false
    const isThisAttemptsConversion =
      isConversionFor(payment, paymentRequest) && Number(payment.timestamp) >= sinceSec
    if (isThisAttemptsConversion) return true
  }
  return false
}
