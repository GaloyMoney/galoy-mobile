import { it } from "@jest/globals"
import { LnUrlPayServiceResponse } from "lnurl-pay"

import {
  createAmountLightningPaymentDetails,
  createAmountOnchainPaymentDetails,
  createIntraledgerPaymentDetails,
  createLnurlPaymentDetails,
  createNoAmountLightningPaymentDetails,
  createNoAmountOnchainPaymentDetails,
} from "@app/screens/send-bitcoin-screen/payment-details"
import { toBtcMoneyAmount } from "@app/types/amounts"

import {
  btcSendingWalletDescriptor,
  convertMoneyAmountMock,
  createGetFeeMocks,
} from "./helpers"

const mockRequestInvoice = jest.fn()
jest.mock("lnurl-pay", () => ({
  ...jest.requireActual("lnurl-pay"),
  requestInvoiceWithServiceParams: (...args: unknown[]) => mockRequestInvoice(...args),
}))

const base = {
  convertMoneyAmount: convertMoneyAmountMock,
  sendingWalletDescriptor: btcSendingWalletDescriptor,
}

const lnurlParams = {
  callback: "https://example.com/callback",
  fixed: false,
  min: 1,
  max: 100_000,
  domain: "example.com",
  metadata: [],
  identifier: "alice@example.com",
} as unknown as LnUrlPayServiceResponse

const lnurlDetail = (overrides = {}) =>
  createLnurlPaymentDetails({
    ...base,
    lnurl: "alice@example.com",
    lnurlParams,
    isMerchant: false,
    unitOfAccountAmount: toBtcMoneyAmount(1000),
    ...overrides,
  })

describe("what finds a custodial send in the wallet's history", () => {
  it("finds a send to a Blink user among the sends to them", () => {
    const detail = createIntraledgerPaymentDetails({
      ...base,
      handle: "alice",
      recipientWalletId: "wallet-alice",
      unitOfAccountAmount: toBtcMoneyAmount(1000),
    })

    expect(detail.sendAttemptTarget?.()).toEqual({
      kind: "user",
      recipientWalletId: "wallet-alice",
      username: "alice",
    })
  })

  it.each([
    [
      "with no amount",
      () =>
        createNoAmountLightningPaymentDetails({
          ...base,
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(1000),
        }),
    ],
    [
      "with its own amount",
      () =>
        createAmountLightningPaymentDetails({
          ...base,
          paymentRequest: "lnbc1noamount",
          paymentRequestAmount: toBtcMoneyAmount(1000),
        }),
    ],
  ])("finds a send to an invoice %s by the invoice", (_, create) => {
    expect(create().sendAttemptTarget?.()).toEqual({
      kind: "invoice",
      paymentRequest: "lnbc1noamount",
    })
  })

  it.each([
    [
      "with no amount",
      () =>
        createNoAmountOnchainPaymentDetails({
          ...base,
          address: "bc1qaddress",
          unitOfAccountAmount: toBtcMoneyAmount(1000),
        }),
    ],
    [
      "with its own amount",
      () =>
        createAmountOnchainPaymentDetails({
          ...base,
          address: "bc1qaddress",
          destinationSpecifiedAmount: toBtcMoneyAmount(1000),
        }),
    ],
  ])("finds a send to a bitcoin address %s among the sends to it", (_, create) => {
    expect(create().sendAttemptTarget?.()).toEqual({
      kind: "address",
      address: "bc1qaddress",
    })
  })

  it("finds an LNURL send by the invoice it answered for this amount", () => {
    const detail = lnurlDetail({
      paymentRequest: "lnbc1forthisamount",
      paymentRequestAmount: toBtcMoneyAmount(1000),
    })

    expect(detail.sendAttemptTarget?.()).toEqual({
      kind: "invoice",
      paymentRequest: "lnbc1forthisamount",
    })
  })

  it("names nothing for an LNURL send before it has an invoice", () => {
    expect(lnurlDetail().sendAttemptTarget?.()).toBeUndefined()
  })

  it("finds an LNURL send-all by the quote's invoice, read as it goes out", async () => {
    mockRequestInvoice
      .mockResolvedValueOnce({ invoice: "lnbc1invoice1", hasValidAmount: true })
      .mockResolvedValueOnce({ invoice: "lnbc1invoice2", hasValidAmount: true })
    const detail = lnurlDetail({
      sendMax: true,
      unitOfAccountAmount: toBtcMoneyAmount(10_000),
    })
    expect(detail.sendAttemptTarget?.()).toBeUndefined()

    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue({
      data: { lnInvoiceSendAllFeeProbe: { errors: [], amount: 9_920, fee: 80 } },
    })
    await detail.getFee?.(getFeeFns)

    expect(detail.sendAttemptTarget?.()).toEqual({
      kind: "invoice",
      paymentRequest: "lnbc1invoice2",
    })
  })
})
