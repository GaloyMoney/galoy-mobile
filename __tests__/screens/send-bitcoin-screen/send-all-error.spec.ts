import { it } from "@jest/globals"
import { renderHook } from "@testing-library/react-native"

import { loadLocale } from "@app/i18n/i18n-util.sync"
import { i18nObject } from "@app/i18n/i18n-util"
import {
  isAmountFixableError,
  isQuoteMovedError,
  shouldRequote,
} from "@app/screens/send-bitcoin-screen/amount-fixable-error"
import { errorMsgAction } from "@app/screens/send-bitcoin-screen/error-msg-action"
import { useSendFailureCopy } from "@app/screens/send-bitcoin-screen/hooks/use-send-failure-copy"
import {
  classifySendAllErrors,
  MAX_SEND_ALL_REQUOTES,
  SendAllErrorCode,
} from "@app/screens/send-bitcoin-screen/send-all-error"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: jest.requireActual("@app/i18n/i18n-util").i18nObject("en"),
  }),
}))

loadLocale("en")
const LL = i18nObject("en")

const copyFor = (raw: string) =>
  renderHook(() => useSendFailureCopy()).result.current(raw)

describe("custodial send-all error codes (blink-wip#2048 SA8)", () => {
  it("carries the code in the message, and keeps other errors' text", () => {
    expect(
      classifySendAllErrors([
        { message: "Balance moved", code: SendAllErrorCode.RequoteRequired },
        { message: "Route not found", code: "ROUTE_FINDING_ERROR" },
        { message: "No code" },
      ])?.map(({ message }) => message),
    ).toEqual([SendAllErrorCode.RequoteRequired, "Route not found", "No code"])
  })

  it.each([SendAllErrorCode.RequoteRequired, SendAllErrorCode.InvalidFee])(
    "%s is a quote that moved",
    (code) => {
      expect(isQuoteMovedError(code)).toBe(true)
      expect(isAmountFixableError(code)).toBe(false)
    },
  )

  it.each([SendAllErrorCode.Disabled, SendAllErrorCode.InvoiceAmountTooLow])(
    "%s is fixed by entering an amount",
    (code) => {
      expect(isQuoteMovedError(code)).toBe(false)
      expect(isAmountFixableError(code)).toBe(true)
    },
  )

  it.each([
    [SendAllErrorCode.RequoteRequired, "tryAgain"],
    [SendAllErrorCode.InvalidFee, "tryAgain"],
    [SendAllErrorCode.Disabled, "changeAmount"],
    [SendAllErrorCode.InvoiceAmountTooLow, "changeAmount"],
  ])("%s on a send sent nothing → %s", (raw, expected) => {
    expect(errorMsgAction({ raw, canSetAmount: true, outcome: "failed" })).toBe(expected)
  })

  it.each([
    [
      SendAllErrorCode.RequoteRequired,
      LL.SendBitcoinConfirmationScreen.sendAllKeepsMoving(),
    ],
    [SendAllErrorCode.InvalidFee, LL.SendBitcoinConfirmationScreen.sendAllKeepsMoving()],
    [SendAllErrorCode.Disabled, LL.SendBitcoinConfirmationScreen.sendAllUnavailable()],
    [
      SendAllErrorCode.InvoiceAmountTooLow,
      LL.SendBitcoinConfirmationScreen.sendAllAddressCantReceive(),
    ],
    [
      SendAllErrorCode.BelowMinimum,
      LL.SendBitcoinConfirmationScreen.sendAllBelowMinimum(),
    ],
    [SendAllErrorCode.LnurlUnreachable, LL.SendBitcoinScreen.failedToFetchLnurlInvoice()],
    [
      SendAllErrorCode.LnurlWrongAmount,
      LL.SendBitcoinScreen.lnurlInvoiceIncorrectAmount(),
    ],
  ])("%s has its own copy", (raw, copy) => {
    expect(copyFor(raw)).toBe(copy)
  })
})

describe("shouldRequote", () => {
  it("quotes a moved custodial send-all again up to the limit, then stops", () => {
    for (let requotes = 0; requotes < MAX_SEND_ALL_REQUOTES; requotes += 1) {
      expect(shouldRequote(SendAllErrorCode.RequoteRequired, requotes)).toBe(true)
      expect(shouldRequote(SendAllErrorCode.InvalidFee, requotes)).toBe(true)
    }
    expect(shouldRequote(SendAllErrorCode.RequoteRequired, MAX_SEND_ALL_REQUOTES)).toBe(
      false,
    )
    expect(shouldRequote(SendAllErrorCode.InvalidFee, MAX_SEND_ALL_REQUOTES + 1)).toBe(
      false,
    )
  })

  it("leaves the self-custodial moved quote as it was", () => {
    expect(shouldRequote(SelfCustodialErrorCode.QuoteMoved, 10)).toBe(true)
  })

  it("never quotes again for any other failure", () => {
    expect(shouldRequote(SendAllErrorCode.Disabled, 0)).toBe(false)
    expect(shouldRequote("Route not found", 0)).toBe(false)
    expect(shouldRequote(undefined, 0)).toBe(false)
  })
})
