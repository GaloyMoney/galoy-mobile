import { it } from "@jest/globals"

import { WalletCurrency } from "@app/graphql/generated"
import {
  assertDollarQuoteHolds,
  assertDollarSpendHolds,
  centMovedSats,
  dollarQuote,
  dollarSatsAmount,
  dollarSettledOf,
  DollarQuoteUnavailableError,
  fixedAmountDollarQuote,
  recordDollarQuote,
  requireConversionEstimate,
  type DollarQuoteRef,
} from "@app/self-custodial/payment-details/dollar-quote"
import { BalanceMovedError, QuoteMovedError } from "@app/self-custodial/sdk-error"

const USDB_IN = BigInt(1_180_000)

describe("dollarQuote", () => {
  it("takes as its fee everything spent that does not arrive", () => {
    expect(
      dollarQuote({ usdbIn: USDB_IN, deliveredSats: 1_972, spentSats: 1_980 }),
    ).toEqual({ usdbIn: USDB_IN, deliveredSats: 1_972, feeSats: 8 })
  })

  it("never quotes a fee below 0, as when the pool pays above the display price", () => {
    expect(
      dollarQuote({ usdbIn: USDB_IN, deliveredSats: 1_990, spentSats: 1_980 }).feeSats,
    ).toBe(0)
  })

  /** blink-wip#2426: with no display price (sats-only), nothing can be held to a cent. */
  it.each([
    ["the amount in sats", { deliveredSats: 1_972, spentSats: Number.NaN }],
    ["no amount in sats at all", { deliveredSats: 1_972, spentSats: undefined }],
    ["what arrives", { deliveredSats: Number.NaN, spentSats: 1_980 }],
  ])("can't be quoted without %s", (_, values) => {
    expect(() => dollarQuote({ usdbIn: USDB_IN, ...values })).toThrow(
      DollarQuoteUnavailableError,
    )
  })
})

/** blink-mobile#4476 review: an invoice that fixes the amount in sats. */
describe("fixedAmountDollarQuote", () => {
  const quoteOf = (overrides = {}) =>
    fixedAmountDollarQuote({
      usdbIn: BigInt(5_200_000),
      spentSats: 8_840,
      convertedSats: 8_840,
      deliveredSats: 8_500,
      routingFeeSats: 3,
      ...overrides,
    })

  it("takes as its fee the routing fee, not the sats bought on top of the payment", () => {
    expect(quoteOf()).toEqual({
      usdbIn: BigInt(5_200_000),
      deliveredSats: 8_500,
      feeSats: 3,
    })
  })

  it("adds what the conversion takes, at the display price, to the routing fee", () => {
    expect(quoteOf({ convertedSats: 8_820 }).feeSats).toBe(23)
  })

  it("never counts the conversion below 0, as when the pool pays above the display price", () => {
    expect(quoteOf({ convertedSats: 8_900 }).feeSats).toBe(3)
  })

  it.each([
    ["the amount in sats", { spentSats: Number.NaN }],
    ["what the conversion buys", { convertedSats: Number.NaN }],
    ["what arrives", { deliveredSats: Number.NaN }],
  ])("can't be quoted without %s", (_, values) => {
    expect(() => quoteOf(values)).toThrow(DollarQuoteUnavailableError)
  })
})

describe("centMovedSats", () => {
  it("allows a cent at the display price, and stops at a cent and a sat", () => {
    const convertMoneyAmount = jest.fn((amount, currency) => ({
      amount: amount.amount * 17,
      currency,
      currencyCode: "BTC",
    }))

    expect(centMovedSats(convertMoneyAmount as never)).toBe(18)
    expect(convertMoneyAmount).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1, currency: WalletCurrency.Usd }),
      WalletCurrency.Btc,
    )
  })
})

describe("recordDollarQuote", () => {
  const quote = { usdbIn: USDB_IN, deliveredSats: 1_972, feeSats: 8 }

  it("keeps the quote review stood on", () => {
    const ref: DollarQuoteRef = { movedSats: 18 }

    recordDollarQuote(ref, quote)

    expect(ref.reviewed).toBe(quote)
  })

  it("does nothing for a send that is not held to a quote", () => {
    expect(() => recordDollarQuote(undefined, quote)).not.toThrow()
  })

  it("fails a quote whose margin can't be read, which would never stop the send", () => {
    const ref: DollarQuoteRef = { movedSats: Number.NaN }

    expect(() => recordDollarQuote(ref, quote)).toThrow(DollarQuoteUnavailableError)
    expect(ref.reviewed).toBeUndefined()
  })

  it("needs no margin for a USDB transfer, where nothing arrives in sats", () => {
    const ref: DollarQuoteRef = {}
    const transfer = { usdbIn: USDB_IN, feeSats: 0 }

    recordDollarQuote(ref, transfer)

    expect(ref.reviewed).toBe(transfer)
  })
})

describe("assertDollarQuoteHolds", () => {
  const reviewedRef = (): DollarQuoteRef => ({
    movedSats: 18,
    reviewed: { usdbIn: USDB_IN, deliveredSats: 1_972, feeSats: 8 },
  })
  const fresh = (overrides = {}) => ({
    usdbIn: USDB_IN,
    deliveredSats: 1_972,
    feeSats: 8,
    ...overrides,
  })

  it("lets a send with no quote on record through, since review quotes first", () => {
    expect(() => assertDollarQuoteHolds({ movedSats: 18 }, fresh())).not.toThrow()
    expect(() => assertDollarQuoteHolds(undefined, fresh())).not.toThrow()
  })

  /** blink-mobile#4476 review: told apart from a price that moved. */
  it("stops a send that would spend other USDB than review's, as the balance moved", () => {
    expect(() =>
      assertDollarQuoteHolds(reviewedRef(), fresh({ usdbIn: BigInt(1_190_000) })),
    ).toThrow(BalanceMovedError)
  })

  it.each([
    ["sends", 1_972 - 17, false],
    ["sends nothing", 1_972 - 18, true],
    ["sends nothing", 1_972 + 18, true],
  ])("%s when what arrives moved to %i sats", (_, deliveredSats, isStopped) => {
    const check = () => assertDollarQuoteHolds(reviewedRef(), fresh({ deliveredSats }))

    if (isStopped) {
      expect(check).toThrow(QuoteMovedError)
      expect(check).not.toThrow(BalanceMovedError)
    } else expect(check).not.toThrow()
  })

  /** blink-mobile#4476 review: about $50, 83,000 sats, where a cent is 17 sats. The SDK's
   *  0.1% guard, 83 sats, is the wider margin there. */
  it.each([
    ["sends", 83_000 - 50, false],
    ["sends", 83_000 + 83, false],
    ["sends nothing", 83_000 - 84, true],
    ["sends nothing", 83_000 + 84, true],
  ])(
    "%s when what arrives on a larger send moved to %i sats",
    (_, deliveredSats, isStopped) => {
      const ref: DollarQuoteRef = {
        movedSats: 18,
        reviewed: { usdbIn: BigInt(50_000_000), deliveredSats: 83_000, feeSats: 300 },
      }
      const check = () =>
        assertDollarQuoteHolds(ref, {
          usdbIn: BigInt(50_000_000),
          deliveredSats,
          feeSats: 300,
        })

      if (isStopped) expect(check).toThrow(QuoteMovedError)
      else expect(check).not.toThrow()
    },
  )

  /** The fee is clamped at 0, so two quotes can show the same fee while what arrives
   *  moved: the check reads what arrives, not the fee. */
  it("stops a send whose fee stayed at 0 while what arrives moved", () => {
    const ref: DollarQuoteRef = {
      movedSats: 18,
      reviewed: { usdbIn: USDB_IN, deliveredSats: 2_000, feeSats: 0 },
    }

    expect(() =>
      assertDollarQuoteHolds(ref, fresh({ deliveredSats: 2_030, feeSats: 0 })),
    ).toThrow(QuoteMovedError)
  })

  it("holds a USDB transfer to the USDB alone", () => {
    const ref: DollarQuoteRef = { reviewed: { usdbIn: USDB_IN, feeSats: 0 } }

    expect(() =>
      assertDollarQuoteHolds(ref, { usdbIn: USDB_IN, feeSats: 0 }),
    ).not.toThrow()
    expect(() =>
      assertDollarQuoteHolds(ref, { usdbIn: BigInt(1_000_000), feeSats: 0 }),
    ).toThrow(BalanceMovedError)
  })

  it("lets a fresh quote of a transfer through against a review that converted", () => {
    expect(() =>
      assertDollarQuoteHolds(reviewedRef(), { usdbIn: USDB_IN, feeSats: 0 }),
    ).not.toThrow()
  })

  it("lets a fresh quote that converts through against a review of a transfer", () => {
    const ref: DollarQuoteRef = { reviewed: { usdbIn: USDB_IN, feeSats: 0 } }

    expect(() => assertDollarQuoteHolds(ref, fresh())).not.toThrow()
  })

  it("fails closed when the margin can't be read", () => {
    const ref = { ...reviewedRef(), movedSats: Number.NaN }

    expect(() => assertDollarQuoteHolds(ref, fresh())).toThrow(
      DollarQuoteUnavailableError,
    )
  })
})

/** blink-wip#2503, ruled 2026-12-08: a send with the fee on top is held by the USDB it
 *  spends, to a cent (10,000 base units) or the SDK's 0.1%, whichever is more. */
describe("assertDollarSpendHolds", () => {
  const reviewedAt = (usdbIn: bigint): DollarQuoteRef => ({
    movedSats: 18,
    reviewed: { usdbIn, deliveredSats: 2_006, feeSats: 30 },
  })
  const spending = (usdbIn: bigint) => ({ usdbIn, deliveredSats: 2_006, feeSats: 40 })

  it.each([
    ["holds", "a cent more", BigInt(1_190_000)],
    ["holds", "a cent less", BigInt(1_170_000)],
    ["stops", "a cent and a unit more", BigInt(1_190_001)],
    ["stops", "a cent and a unit less", BigInt(1_169_999)],
  ])("%s a $11.80 send that spends %s", (outcome, _, freshUsdbIn) => {
    const check = () => assertDollarSpendHolds(reviewedAt(USDB_IN), spending(freshUsdbIn))
    if (outcome === "holds") expect(check).not.toThrow()
    else expect(check).toThrow(QuoteMovedError)
  })

  it("holds a $200 send within the SDK's 0.1%, past a cent", () => {
    const reviewed = BigInt(200_000_000)
    expect(() =>
      assertDollarSpendHolds(reviewedAt(reviewed), spending(BigInt(200_200_000))),
    ).not.toThrow()
    expect(() =>
      assertDollarSpendHolds(reviewedAt(reviewed), spending(BigInt(200_200_001))),
    ).toThrow(QuoteMovedError)
  })

  it("never says the balance moved: a send with the fee on top spends no balance", () => {
    expect(() =>
      assertDollarSpendHolds(reviewedAt(USDB_IN), spending(BigInt(2_000_000))),
    ).not.toThrow(BalanceMovedError)
  })

  it("has nothing to compare before review quotes", () => {
    expect(() =>
      assertDollarSpendHolds({ movedSats: 18 }, spending(BigInt(9_000_000))),
    ).not.toThrow()
    expect(() => assertDollarSpendHolds(undefined, spending(USDB_IN))).not.toThrow()
  })
})

describe("dollarSatsAmount", () => {
  it("asks for the sats at the display price", async () => {
    await expect(dollarSatsAmount(2_006)).resolves.toBe(BigInt(2_006))
  })

  /** Sats-only mode: there is no display price to read the amount at. */
  it("can't ask for an amount with no display price", async () => {
    await expect(dollarSatsAmount(Number.NaN)).rejects.toThrow(
      DollarQuoteUnavailableError,
    )
  })
})

describe("dollarSettledOf", () => {
  it("is what arrived, and as its fee all that was spent and did not arrive", () => {
    expect(dollarSettledOf(1_980, { amount: BigInt(1_972) } as never)).toEqual({
      settled: { amountSats: 1_972, feeSats: 8 },
    })
  })

  it("never reports a fee below 0", () => {
    expect(
      dollarSettledOf(1_980, { amount: BigInt(1_990) } as never)?.settled?.feeSats,
    ).toBe(0)
  })

  it("leaves the receipt to review's when there is no payment or no amount in sats", () => {
    expect(dollarSettledOf(1_980, undefined)).toBeUndefined()
    expect(
      dollarSettledOf(Number.NaN, { amount: BigInt(1_972) } as never),
    ).toBeUndefined()
  })
})

describe("requireConversionEstimate", () => {
  it("hands back the estimate of a conversion the SDK quoted", () => {
    const estimate = { amountIn: USDB_IN }

    expect(requireConversionEstimate(estimate)).toBe(estimate)
  })

  it("fails a conversion quoted without one", () => {
    expect(() => requireConversionEstimate(undefined)).toThrow(
      DollarQuoteUnavailableError,
    )
  })
})
