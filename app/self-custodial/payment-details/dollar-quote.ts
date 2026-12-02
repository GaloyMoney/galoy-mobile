import { type Payment } from "@breeztech/breez-sdk-spark-react-native"

import { WalletCurrency } from "@app/graphql/generated"
import {
  ConvertMoneyAmount,
  PaymentSendExtraInfo,
} from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import { toUsdMoneyAmount } from "@app/types/amounts"

import { QuoteMovedError } from "../sdk-error"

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

/** Ruled 2026-12-02 (blink-wip#2426 R3, R5): a dollar send may arrive up to a cent off
 *  what review showed, so one that moved by a cent and a sat is stopped. */
export const centMovedSats = (convertMoneyAmount: ConvertMoneyAmount): number =>
  convertMoneyAmount(toUsdMoneyAmount(1), WalletCurrency.Btc).amount + 1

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
 * moved under a send-all), or delivers a cent and a sat or more away from it. One sent
 * with no quote on record has nothing to compare: review quotes first.
 */
export const assertDollarQuoteHolds = (
  ref: DollarQuoteRef | undefined,
  fresh: DollarQuote,
) => {
  const reviewed = ref?.reviewed
  if (!reviewed) return
  if (fresh.usdbIn !== reviewed.usdbIn) throw new QuoteMovedError()
  if (fresh.deliveredSats === undefined) return
  if (reviewed.deliveredSats === undefined) return
  const moved = Math.abs(fresh.deliveredSats - reviewed.deliveredSats)
  if (moved >= finite(ref?.movedSats)) throw new QuoteMovedError()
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
