import { it } from "@jest/globals"

import { WalletCurrency } from "@app/graphql/generated"
import { AccountLevel } from "@app/graphql/level-context"
import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { amountEntryErrorLine } from "@app/screens/send-bitcoin-screen/amount-entry/amount-entry-error-line"
import { SdkFeeError } from "@app/screens/send-bitcoin-screen/hooks/use-onchain-fee-tiers"
import {
  AmountInvalidReason,
  AmountStatus,
  LimitType,
} from "@app/screens/send-bitcoin-screen/payment-details"

loadLocale("en")
const LL = i18nObject("en")
const wentWrong = LL.SendBitcoinConfirmationScreen.somethingWentWrong()

const valid: AmountStatus = { validAmount: true }
const noAmount: AmountStatus = {
  validAmount: false,
  invalidReason: AmountInvalidReason.NoAmount,
}
const overBalance: AmountStatus = {
  validAmount: false,
  invalidReason: AmountInvalidReason.InsufficientBalance,
  balance: { amount: 100, currency: WalletCurrency.Btc, currencyCode: "BTC" },
}
const overLimit: AmountStatus = {
  validAmount: false,
  invalidReason: AmountInvalidReason.InsufficientLimit,
  remainingLimit: { amount: 500, currency: WalletCurrency.Usd, currencyCode: "USD" },
  limitType: LimitType.Withdrawal,
}

const line = (overrides: Partial<Parameters<typeof amountEntryErrorLine>[0]> = {}) =>
  amountEntryErrorLine({
    lnurlError: undefined,
    lnurlBoundsErrorMessage: undefined,
    amountStatus: valid,
    feeErrorMessage: undefined,
    feeSdkError: undefined,
    feeFailures: 0,
    isRequotingFee: false,
    isSelfPayment: false,
    hasLimitsError: false,
    accountLevel: AccountLevel.One,
    formatMoneyAmount: ({ moneyAmount }) => `$${moneyAmount.amount / 100}`,
    LL,
    ...overrides,
  })

/** The line under the amount has room for one line (blink-wip#2357): a long message reads
 *  "Something went wrong" and its sheet tells the rest. */
describe("amountEntryErrorLine", () => {
  it("is empty with nothing wrong, and empty for an amount not typed yet", () => {
    expect(line()).toEqual({
      message: undefined,
      isInSheet: false,
      sheetFeeError: undefined,
    })
    expect(line({ amountStatus: noAmount, hasLimitsError: false })).toMatchObject({
      message: undefined,
      isInSheet: false,
    })
  })

  it("leaves a cleared amount over the limit with nothing to say", () => {
    // Change amount empties it: the limit's line and its sheet go with it.
    expect(line({ amountStatus: noAmount })).toMatchObject({
      message: undefined,
      isInSheet: false,
    })
    expect(line({ amountStatus: overLimit })).toMatchObject({
      message: undefined,
      isInSheet: true,
    })
  })

  it("tells the daily limit's sheet what is left, and nothing under the limit", () => {
    expect(line({ amountStatus: overLimit }).limitMessage).toBe(
      LL.SendBitcoinScreen.amountExceedsLimitUpgrade({ limit: "$5" }),
    )
    expect(line({ amountStatus: overBalance })).toMatchObject({
      limitMessage: undefined,
      limitLink: undefined,
    })
    expect(line({ amountStatus: noAmount })).toMatchObject({
      limitMessage: undefined,
      limitLink: undefined,
    })
  })

  /** Account settings only offers an upgrade at Level Zero and One (blink-wip#2357). */
  it.each([AccountLevel.Zero, AccountLevel.One])(
    "links the limit to the upgrade at level %s",
    (accountLevel) => {
      expect(line({ amountStatus: overLimit, accountLevel })).toMatchObject({
        limitMessage: LL.SendBitcoinScreen.amountExceedsLimitUpgrade({ limit: "$5" }),
        limitLink: "upgrade",
      })
    },
  )

  it.each([AccountLevel.Two, AccountLevel.Three])(
    "links the limit to support at level %s, which has no upgrade left",
    (accountLevel) => {
      expect(line({ amountStatus: overLimit, accountLevel })).toMatchObject({
        limitMessage: LL.SendBitcoinScreen.amountExceedsLimitSupport({ limit: "$5" }),
        limitLink: "support",
      })
    },
  )

  /** A level not read yet, as on a cold cache, or no account at all, has no known way up. */
  it("tells the limit with no way to raise it while the level is unknown", () => {
    expect(
      line({ amountStatus: overLimit, accountLevel: AccountLevel.NonAuth }),
    ).toMatchObject({
      limitMessage: LL.SendBitcoinScreen.amountExceedsLimit({ limit: "$5" }),
      limitLink: undefined,
      isInSheet: true,
    })
  })

  it.each([
    [AccountLevel.Zero, "upgrade"],
    [AccountLevel.One, "upgrade"],
    [AccountLevel.Two, "support"],
    [AccountLevel.Three, "support"],
  ])(
    "offers no way until the level lands, then the way for level %s (%s)",
    (accountLevel, expectedLink) => {
      const beforeLevel = line({
        amountStatus: overLimit,
        accountLevel: AccountLevel.NonAuth,
      })
      const afterLevel = line({ amountStatus: overLimit, accountLevel })

      expect(beforeLevel.limitLink).toBeUndefined()
      expect(beforeLevel.limitMessage).not.toContain("<link>")
      expect(afterLevel.limitLink).toBe(expectedLink)
      expect(afterLevel.limitMessage).toContain("<link>")
    },
  )

  it("tells a failed invoice request in the sheet", () => {
    const lnurlError = {
      title: "t",
      message: "Failed to fetch lnurl invoice",
      canRetry: true,
    }
    expect(line({ lnurlError })).toMatchObject({ message: wentWrong, isInSheet: true })
  })

  it("keeps the LNURL bounds on the line, short as they are", () => {
    expect(line({ lnurlBoundsErrorMessage: "1,000 SAT minimum" })).toMatchObject({
      message: "1,000 SAT minimum",
      isInSheet: false,
    })
  })

  it.each([
    [SdkFeeError.NetworkError, true],
    [SdkFeeError.Generic, false],
  ])("tells a %s fee error in the sheet, retryable: %s", (feeSdkError, canRetry) => {
    expect(line({ feeErrorMessage: "full sentence", feeSdkError })).toEqual({
      message: wentWrong,
      isInSheet: true,
      sheetFeeError: { message: "full sentence", canRetry, attempt: 0 },
    })
  })

  it.each([SdkFeeError.InsufficientFunds, SdkFeeError.InvalidInput])(
    "keeps a %s fee error on the line, the sender's to fix by typing",
    (feeSdkError) => {
      expect(line({ feeErrorMessage: "Too low for on-chain", feeSdkError })).toEqual({
        message: "Too low for on-chain",
        isInSheet: false,
        sheetFeeError: undefined,
      })
    },
  )

  it("keeps the custodial fee error on the line", () => {
    expect(line({ feeErrorMessage: LL.common.feeError() })).toMatchObject({
      message: LL.common.feeError(),
      isInSheet: false,
    })
  })

  it("tells the sender's own address in the sheet", () => {
    expect(line({ feeErrorMessage: "own address", isSelfPayment: true })).toMatchObject({
      message: wentWrong,
      isInSheet: true,
    })
  })

  it("sets a fee error aside while it is quoted again, so a repeat is a new error", () => {
    expect(
      line({
        feeErrorMessage: "full sentence",
        feeSdkError: SdkFeeError.NetworkError,
        isRequotingFee: true,
      }),
    ).toEqual({ message: undefined, isInSheet: false, sheetFeeError: undefined })
  })

  it("carries the failure count, so the sheet can tell a repeat from the last one", () => {
    expect(
      line({
        feeErrorMessage: "full sentence",
        feeSdkError: SdkFeeError.NetworkError,
        feeFailures: 3,
      }).sheetFeeError,
    ).toEqual({ message: "full sentence", canRetry: true, attempt: 3 })
  })

  it("gives the amount's own problem the line ahead of a fee error", () => {
    expect(
      line({
        amountStatus: overBalance,
        feeErrorMessage: "full sentence",
        feeSdkError: SdkFeeError.Generic,
      }),
    ).toEqual({ message: undefined, isInSheet: false, sheetFeeError: undefined })
  })

  it("tells an unread limit in the sheet, unless the amount is held for its own reason", () => {
    expect(line({ hasLimitsError: true })).toMatchObject({
      message: wentWrong,
      isInSheet: true,
    })
    expect(line({ hasLimitsError: true, amountStatus: overBalance })).toMatchObject({
      message: undefined,
      isInSheet: false,
    })
  })

  it("keeps an unread limit's sheet within reach while a custodial fee error stands", () => {
    // The sheet shows the limit's Try again first, and the unread limit holds Next, so a
    // fee line with no sheet behind it would leave no way back to that Try again.
    expect(
      line({ hasLimitsError: true, feeErrorMessage: LL.common.feeError() }),
    ).toMatchObject({ message: wentWrong, isInSheet: true })
  })
})
