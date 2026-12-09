import { type Payment } from "@breeztech/breez-sdk-spark-react-native"

import { WalletCurrency } from "@app/graphql/generated"
import {
  ConvertMoneyAmount,
  PaymentSendExtraInfo,
} from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import { toUsdMoneyAmount } from "@app/types/amounts"

import { SparkToken } from "../config"
import { BalanceMovedError, QuoteMovedError } from "../sdk-error"

/**
 * What a dollar send's quote stands on (blink-wip#2426): the USDB it spends and the sats
 * that reach the recipient, both as the SDK quoted them, and as its fee everything spent
 * that does not arrive, in sats at the display price.
 */
export type DollarQuote = {
  usdbIn: bigint
  /** Undefined for a USDB transfer, which converts nothing. */
  deliveredSats?: number
  feeSats: number
}

/**
 * A dollar send that can't be quoted to the cent: with no display price (sats-only mode),
 * or a conversion asked for that the SDK quoted without one. Review shows no fee to slide
 * on, and the send goes nowhere.
 */
export class DollarQuoteUnavailableError extends Error {
  constructor() {
    super("A dollar send can't be quoted to the cent")
    this.name = "DollarQuoteUnavailableError"
  }
}

/** A send that asked for a conversion and came back quoted without one is not the send
 *  that was asked for, and is not quoted. */
export const requireConversionEstimate = <T>(estimate: T | undefined): T => {
  if (estimate === undefined) throw new DollarQuoteUnavailableError()
  return estimate
}

const finite = (value: number | undefined): number => {
  if (value === undefined) throw new DollarQuoteUnavailableError()
  if (!Number.isFinite(value)) throw new DollarQuoteUnavailableError()
  return value
}

/** A dollar send that asks for sats asks for its amount at the display price. With none
 *  (sats-only mode) it can't be quoted, and nothing is prepared (blink-wip#2503). */
export const dollarSatsAmount = async (sats: number): Promise<bigint> =>
  BigInt(finite(sats))

/**
 * The quote of a prepared dollar send that converts: `spentSats` is its amount in sats at
 * the display price. The fee is never below 0, as when the pool pays a little better than
 * the display price.
 */
export const dollarQuote = ({
  usdbIn,
  deliveredSats,
  spentSats,
}: {
  usdbIn: bigint
  deliveredSats: number
  spentSats: number | undefined
}): DollarQuote => {
  const delivered = finite(deliveredSats)
  return {
    usdbIn,
    deliveredSats: delivered,
    feeSats: Math.max(finite(spentSats) - delivered, 0),
  }
}

/**
 * The quote of a dollar send for an amount the destination fixes in sats (SA5-IA). The
 * conversion buys what the payment needs, and can buy more (raised to the conversion
 * minimum, or to the whole balance so no dollar dust is left), which stays in the Bitcoin
 * wallet. So the fee is what the conversion takes, never below 0, and the routing fee,
 * never the sats bought on top. `spentSats` is the USDB it spends in sats at the display
 * price, and `convertedSats` what the conversion buys.
 */
export const fixedAmountDollarQuote = ({
  usdbIn,
  spentSats,
  convertedSats,
  deliveredSats,
  routingFeeSats,
}: {
  usdbIn: bigint
  spentSats: number
  convertedSats: number
  deliveredSats: number
  routingFeeSats: number
}): DollarQuote => ({
  usdbIn,
  deliveredSats: finite(deliveredSats),
  feeSats: Math.max(finite(spentSats) - finite(convertedSats), 0) + routingFeeSats,
})

/** Ruled 2026-12-02 (blink-wip#2426 R3, R5): a dollar send may arrive up to a cent off
 *  what review showed, so one that moved by a cent and a sat is stopped. */
export const centMovedSats = (convertMoneyAmount: ConvertMoneyAmount): number =>
  convertMoneyAmount(toUsdMoneyAmount(1), WalletCurrency.Btc).amount + 1

/** Ruled 2026-12-03 (blink-mobile#4476 review): what arrives may move by the SDK's own
 *  slippage guard as well, 10 bps by default (spark-sdk 0.27.1), where that is more than a
 *  cent. A cent alone is 0.01% of $100, and would stop most larger sends. */
const SDK_SLIPPAGE_BPS = 10

/** The quote review stood on, and how far what arrives may move before the send is
 *  stopped; no margin for a USDB transfer, where nothing arrives in sats. */
export type DollarQuoteRef = { reviewed?: DollarQuote; movedSats?: number }

/** Records review's quote. A margin that can't be read would never stop the send, so
 *  the quote fails instead. */
export const recordDollarQuote = (
  ref: DollarQuoteRef | undefined,
  quote: DollarQuote,
) => {
  if (!ref) return
  if (quote.deliveredSats !== undefined) finite(ref.movedSats)
  ref.reviewed = quote
}

/**
 * Stops a dollar send whose fresh quote spends other USDB than review's (the balance
 * moved under a send-all, told apart from a price that moved), or delivers more than a
 * cent or 0.1% away from it, whichever is more. One sent with no quote on record has
 * nothing to compare: review quotes first.
 */
export const assertDollarQuoteHolds = (
  ref: DollarQuoteRef | undefined,
  fresh: DollarQuote,
) => {
  const reviewed = ref?.reviewed
  if (!reviewed) return
  if (fresh.usdbIn !== reviewed.usdbIn) throw new BalanceMovedError()
  if (fresh.deliveredSats === undefined) return
  if (reviewed.deliveredSats === undefined) return
  const moved = Math.abs(fresh.deliveredSats - reviewed.deliveredSats)
  const isWithinCent = moved < finite(ref?.movedSats)
  const isWithinSlippage = moved * 10_000 <= reviewed.deliveredSats * SDK_SLIPPAGE_BPS
  const isWithinMargin = isWithinCent || isWithinSlippage
  if (!isWithinMargin) throw new QuoteMovedError()
}

/** A cent of USDB, in its base units. */
const CENT_BASE_UNITS = BigInt(10) ** BigInt(SparkToken.DefaultDecimals - 2)

/**
 * Ruled 2026-12-08 (blink-wip#2503): a dollar send with the fee on top delivers the sats
 * it asks for, so what a price that moved changes is the USDB it spends. One whose fresh
 * quote spends more than a cent or 0.1% away from review's, whichever is more, is
 * stopped as a send-all's is, and review quotes it again. One sent with no quote on
 * record has nothing to compare: review quotes first.
 */
export const assertDollarSpendHolds = (
  ref: DollarQuoteRef | undefined,
  fresh: DollarQuote,
) => {
  const reviewed = ref?.reviewed
  if (!reviewed) return
  const diff = fresh.usdbIn - reviewed.usdbIn
  const moved = diff < BigInt(0) ? -diff : diff
  const isWithinCent = moved <= CENT_BASE_UNITS
  const isWithinSlippage =
    moved * BigInt(10_000) <= reviewed.usdbIn * BigInt(SDK_SLIPPAGE_BPS)
  if (!isWithinCent && !isWithinSlippage) throw new QuoteMovedError()
}

/** What went out, for a dollar send that takes its fee out: what the payment delivered,
 *  and as its fee everything spent that did not arrive (blink-wip#2426 D3). Nothing when
 *  it can't be read, so the receipt keeps review's. */
export const dollarSettledOf = (
  spentSats: number,
  payment: Payment | undefined,
): PaymentSendExtraInfo | undefined => {
  if (!payment) return undefined
  if (!Number.isFinite(spentSats)) return undefined
  const amountSats = Number(payment.amount)
  return { settled: { amountSats, feeSats: Math.max(spentSats - amountSats, 0) } }
}
