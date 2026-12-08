import {
  SdkError,
  SdkError_Tags as SdkErrorTags,
} from "@breeztech/breez-sdk-spark-react-native"

export const SelfCustodialErrorCode = {
  InsufficientFunds: "sc_insufficient_funds",
  BelowMinimum: "sc_below_minimum",
  NetworkError: "sc_network_error",
  InvalidInput: "sc_invalid_input",
  Generic: "sc_generic",
  /** Not from the SDK: a send threw after dispatch and nothing can tell whether it paid,
   *  so the app refuses to send it again until the sender has checked their history. */
  OutcomeUnknown: "sc_outcome_unknown",
  /** Not from the SDK: an earlier attempt to the destination turned out to have paid,
   *  for another amount, so nothing was sent this time and the sender is shown it. */
  EarlierPaymentFound: "sc_earlier_payment_found",
  /** Not from the SDK: a send-all quoted again at the slide moved what arrives by the
   *  ruled margin since review, so nothing was sent and review quotes it again
   *  (blink-wip#2048 E4). */
  QuoteMoved: "sc_quote_moved",
  /** Not from the SDK: a dollar send-all would spend other USDB than review showed, as
   *  the balance moved since, so nothing was sent and review quotes it again
   *  (blink-wip#2426). */
  BalanceMoved: "sc_balance_moved",
  /** Not from the SDK: a dollar send converted its dollars and then did not pay, and the
   *  sats stay in the Bitcoin wallet (blink-wip#2426 R6). */
  ConvertedNotSent: "sc_converted_not_sent",
  /** As `ConvertedNotSent`, with stable balance on: the SDK turns the sats back into
   *  dollars, less the conversion's cost. */
  ConvertedNotSentConvertingBack: "sc_converted_not_sent_converting_back",
  /** The Spark operator refused the send as a repeat of an invoice already paid, or still
   *  being paid, through the SSP, by this wallet or any other (blink-wip#2126). Read from
   *  its text; the send narrows it to one of the two below when this wallet's history
   *  shows which. */
  AlreadyAttempted: "sc_already_attempted",
  /** Not from the SDK: refused as a repeat, and the history holds the completed send. */
  AlreadyPaid: "sc_already_paid",
  /** Not from the SDK: refused as a repeat, and the history holds the send still in
   *  flight. */
  EarlierPaymentPending: "sc_earlier_payment_pending",
} as const

/** Thrown before a send-all goes out when its fresh quote moved since review. */
export class QuoteMovedError extends Error {
  constructor(message = "The send-all's quote moved since review") {
    super(message)
    this.name = "QuoteMovedError"
  }
}

/** A moved quote whose balance moved, not its price: a dollar send-all that would spend
 *  other USDB than review showed. */
export class BalanceMovedError extends QuoteMovedError {
  constructor() {
    super("The send-all's balance moved since review")
    this.name = "BalanceMovedError"
  }
}

export type SelfCustodialErrorCode =
  (typeof SelfCustodialErrorCode)[keyof typeof SelfCustodialErrorCode]

const ERROR_CODES: ReadonlySet<string> = new Set(Object.values(SelfCustodialErrorCode))

/** Lets shared screens tell a classified self-custodial code apart from a custodial GraphQL message. */
export const isSelfCustodialErrorCode = (
  value: string | undefined,
): value is SelfCustodialErrorCode => value !== undefined && ERROR_CODES.has(value)

const TAG_TO_CODE: Record<SdkErrorTags, SelfCustodialErrorCode> = {
  [SdkErrorTags.InsufficientFunds]: SelfCustodialErrorCode.InsufficientFunds,
  [SdkErrorTags.MaxDepositClaimFeeExceeded]: SelfCustodialErrorCode.InsufficientFunds,
  [SdkErrorTags.NetworkError]: SelfCustodialErrorCode.NetworkError,
  [SdkErrorTags.ChainServiceError]: SelfCustodialErrorCode.NetworkError,
  [SdkErrorTags.InvalidInput]: SelfCustodialErrorCode.InvalidInput,
  [SdkErrorTags.InvalidUuid]: SelfCustodialErrorCode.InvalidInput,
  [SdkErrorTags.LnurlError]: SelfCustodialErrorCode.InvalidInput,
  [SdkErrorTags.MissingUtxo]: SelfCustodialErrorCode.InvalidInput,
  [SdkErrorTags.StorageError]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.Signer]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.SparkError]: SelfCustodialErrorCode.Generic,
  /** Optimization / unilateral-exit state conflicts (0.22): flows the app never starts,
   *  so no user-facing refinement exists for them. */
  [SdkErrorTags.OptimizationAlreadyRunning]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.OptimizationCancelled]: SelfCustodialErrorCode.Generic,
  /** A claim the sync loop is already running on the same deposit (0.26). It settles on
   *  its own, so there is nothing for the user to change. */
  [SdkErrorTags.DepositClaimInProgress]: SelfCustodialErrorCode.Generic,
  /** A refund replacing one still in the mempool must outbid it (0.26): the fee rate is
   *  what the user picked, so it reads as their input. */
  [SdkErrorTags.RefundReplacementFeeTooLow]: SelfCustodialErrorCode.InvalidInput,
  /** Cross-chain sends and receives (0.26, 0.27): flows the app never starts. */
  [SdkErrorTags.CrossChainAmountOutOfRange]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.CrossChainRouteUnavailable]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.CrossChainDisabled]: SelfCustodialErrorCode.Generic,
  /** Token allowances (0.27): a flow the app never starts. */
  [SdkErrorTags.TokenAllowance]: SelfCustodialErrorCode.Generic,
  /** A deposit whose claim fee would leave it at or under the dust limit (0.27). */
  [SdkErrorTags.DepositTooSmall]: SelfCustodialErrorCode.BelowMinimum,
  /** Raised when the CPFP funding of a unilateral exit cannot cover its on-chain fees.
   *  InsufficientFunds would read as an empty wallet, which is a different problem from
   *  a fee reserve the user never chose. */
  [SdkErrorTags.InsufficientCpfpFunds]: SelfCustodialErrorCode.Generic,
  [SdkErrorTags.Generic]: SelfCustodialErrorCode.Generic,
}

const INNER_REFINEMENT_TAGS: ReadonlySet<SdkErrorTags> = new Set([
  SdkErrorTags.SparkError,
  SdkErrorTags.Generic,
  SdkErrorTags.InvalidInput,
  SdkErrorTags.InsufficientFunds,
])

/** The operator's refusal of a second preimage request for a payment hash whose earlier
 *  payment completed or is in flight (`lightning_handler.go`). One that failed and was
 *  returned does not block a retry. */
const DUPLICATE_SEND_HINT = "preimage request already exists"

const INNER_HINTS: Array<[string, SelfCustodialErrorCode]> = [
  [DUPLICATE_SEND_HINT, SelfCustodialErrorCode.AlreadyAttempted],
  ["minimum", SelfCustodialErrorCode.BelowMinimum],
  ["insufficient", SelfCustodialErrorCode.InsufficientFunds],
  ["timeout", SelfCustodialErrorCode.NetworkError],
  ["network", SelfCustodialErrorCode.NetworkError],
]

const readStringInner = (err: unknown): string | undefined => {
  if (typeof err !== "object" || err === null || !("inner" in err)) return undefined
  const inner = (err as { inner: unknown }).inner
  if (Array.isArray(inner) && typeof inner[0] === "string") return inner[0]
  return undefined
}

export const classifySdkError = (err: unknown): SelfCustodialErrorCode => {
  if (err instanceof BalanceMovedError) return SelfCustodialErrorCode.BalanceMoved
  if (err instanceof QuoteMovedError) return SelfCustodialErrorCode.QuoteMoved
  if (!SdkError.instanceOf(err)) return SelfCustodialErrorCode.Generic
  if (INNER_REFINEMENT_TAGS.has(err.tag)) {
    const inner = readStringInner(err)?.toLowerCase()
    if (inner) {
      for (const [hint, code] of INNER_HINTS) {
        if (inner.includes(hint)) return code
      }
    }
  }
  return TAG_TO_CODE[err.tag]
}

export const getSdkErrorReason = (err: unknown): string | undefined => {
  if (!SdkError.instanceOf(err) || err.tag !== SdkErrorTags.LnurlError) return undefined
  return readStringInner(err)
}
