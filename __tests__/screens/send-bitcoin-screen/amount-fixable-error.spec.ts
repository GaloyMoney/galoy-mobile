import { it } from "@jest/globals"

import { WalletCurrency } from "@app/graphql/generated"
import {
  isAmountFixableError,
  isDollarPriceMoved,
  isQuoteMovedError,
  isUnpaidConversion,
  isUnpaidConversionConvertingBack,
  movedQuoteReason,
  shouldRequote,
} from "@app/screens/send-bitcoin-screen/amount-fixable-error"
import { SendAllErrorCode } from "@app/screens/send-bitcoin-screen/send-all-error"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"

const amountErrors = [
  SelfCustodialErrorCode.InsufficientFunds,
  SelfCustodialErrorCode.BelowMinimum,
]

// Server text never picks the action, however much it reads like an amount problem.
const serverText = [
  "Payment amount '5000' sats exceeds balance '1000'",
  "No balance left to send.",
  "Cannot transfer more than $1000.00 in 24 hours",
  "Use lightning to send amounts less than 5000 sats",
  "Amount sent was too low for recipient's usd wallet.",
]

const otherErrors = [
  ...serverText,
  undefined,
  "",
  SelfCustodialErrorCode.NetworkError,
  SelfCustodialErrorCode.InvalidInput,
  SelfCustodialErrorCode.Generic,
  "route not found",
  "Unbalanced transaction: ledger entry rejected",
]

describe("isAmountFixableError", () => {
  amountErrors.forEach((raw) => {
    it(`is true for ${raw}`, () => {
      expect(isAmountFixableError(raw)).toBe(true)
    })
  })

  otherErrors.forEach((raw) => {
    it(`is false for ${JSON.stringify(raw)}`, () => {
      expect(isAmountFixableError(raw)).toBe(false)
    })
  })
})

/** blink-wip#2426 R5: only a self-custodial dollar send stopped by a moved price gets the
 *  sheet; a bitcoin send-all and a custodial refusal keep their toast. */
describe("isDollarPriceMoved", () => {
  it("is a dollar send stopped because its quote moved", () => {
    expect(
      isDollarPriceMoved(SelfCustodialErrorCode.QuoteMoved, WalletCurrency.Usd),
    ).toBe(true)
  })

  it("is not a bitcoin send stopped the same way", () => {
    expect(
      isDollarPriceMoved(SelfCustodialErrorCode.QuoteMoved, WalletCurrency.Btc),
    ).toBe(false)
  })

  it.each([
    SendAllErrorCode.RequoteRequired,
    SelfCustodialErrorCode.BalanceMoved,
    SelfCustodialErrorCode.InsufficientFunds,
    undefined,
  ])("is not a dollar send stopped for another reason (%s)", (raw) => {
    expect(isDollarPriceMoved(raw, WalletCurrency.Usd)).toBe(false)
  })
})

/** blink-mobile#4476 review: a dollar send-all whose balance moved is quoted again, and
 *  review says the balance changed, not the price. */
describe("a dollar send-all whose balance moved", () => {
  it("is quoted again, with no cap", () => {
    expect(isQuoteMovedError(SelfCustodialErrorCode.BalanceMoved)).toBe(true)
    expect(shouldRequote(SelfCustodialErrorCode.BalanceMoved, 10)).toBe(true)
  })

  it.each([
    [SelfCustodialErrorCode.BalanceMoved, "balance"],
    [SendAllErrorCode.RequoteRequired, "balance"],
    [SendAllErrorCode.InvalidFee, "fee"],
    [SelfCustodialErrorCode.QuoteMoved, "price"],
    [undefined, "price"],
  ])("%s says the %s changed", (raw, reason) => {
    expect(movedQuoteReason(raw)).toBe(reason)
  })
})

/** blink-wip#2426 R6: a dollar send converted its dollars and then did not pay. */
describe("isUnpaidConversion", () => {
  it.each([
    SelfCustodialErrorCode.ConvertedNotSent,
    SelfCustodialErrorCode.ConvertedNotSentConvertingBack,
  ])("is %s", (raw) => {
    expect(isUnpaidConversion(raw)).toBe(true)
  })

  it.each([SelfCustodialErrorCode.Generic, SelfCustodialErrorCode.QuoteMoved, undefined])(
    "is not %s",
    (raw) => {
      expect(isUnpaidConversion(raw)).toBe(false)
    },
  )

  it("tells the sats being converted back from the ones left in the Bitcoin wallet", () => {
    expect(
      isUnpaidConversionConvertingBack(
        SelfCustodialErrorCode.ConvertedNotSentConvertingBack,
      ),
    ).toBe(true)
    expect(
      isUnpaidConversionConvertingBack(SelfCustodialErrorCode.ConvertedNotSent),
    ).toBe(false)
  })
})
