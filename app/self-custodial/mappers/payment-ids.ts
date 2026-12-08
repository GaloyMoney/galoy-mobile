import {
  PaymentDetails,
  type Payment,
  type SparkHtlcDetails,
} from "@breeztech/breez-sdk-spark-react-native"

/**
 * The technical IDs a payment in the wallet's history carries, read in one place for
 * every surface that shows them (transaction details, CSV export). Each reader returns
 * undefined when the SDK has no value, an empty string included: the SDK leaves the
 * preimage empty until the receiver releases it.
 */

const presentOrUndefined = (value: string | undefined): string | undefined =>
  value ? value : undefined

/**
 * A Lightning payment's HTLC, or a Spark transfer's when it paid an invoice to a Spark
 * wallet directly.
 */
const htlcDetailsOf = (details: Payment["details"]): SparkHtlcDetails | undefined => {
  if (!details) return undefined
  if (PaymentDetails.Lightning.instanceOf(details)) return details.inner.htlcDetails
  if (PaymentDetails.Spark.instanceOf(details)) return details.inner.htlcDetails
  return undefined
}

export const paymentHashOf = (details: Payment["details"]): string | undefined =>
  presentOrUndefined(htlcDetailsOf(details)?.paymentHash)

export const preimageOf = (details: Payment["details"]): string | undefined =>
  presentOrUndefined(htlcDetailsOf(details)?.preimage)

export const lightningInvoiceOf = (details: Payment["details"]): string | undefined =>
  details && PaymentDetails.Lightning.instanceOf(details)
    ? presentOrUndefined(details.inner.invoice)
    : undefined

/** The Bitcoin transaction of an on-chain deposit or withdrawal. */
export const bitcoinTxIdOf = (details: Payment["details"]): string | undefined => {
  if (!details) return undefined
  if (PaymentDetails.Deposit.instanceOf(details))
    return presentOrUndefined(details.inner.txId)
  if (PaymentDetails.Withdraw.instanceOf(details))
    return presentOrUndefined(details.inner.txId)
  return undefined
}

/** The Spark transaction of a USDB token payment. */
export const tokenTxHashOf = (details: Payment["details"]): string | undefined =>
  details && PaymentDetails.Token.instanceOf(details)
    ? presentOrUndefined(details.inner.txHash)
    : undefined
