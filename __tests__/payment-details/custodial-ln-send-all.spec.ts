import { LnUrlPayServiceResponse, Satoshis } from "lnurl-pay"

import { PaymentSendResult } from "@app/graphql/generated"
import {
  createLnurlPaymentDetails,
  createNoAmountLightningPaymentDetails,
} from "@app/screens/send-bitcoin-screen/payment-details/lightning"
import { SendAllErrorCode } from "@app/screens/send-bitcoin-screen/send-all-error"
import { toBtcMoneyAmount, toUsdMoneyAmount } from "@app/types/amounts"

import {
  btcSendingWalletDescriptor,
  convertMoneyAmountMock,
  createGetFeeMocks,
  createSendPaymentMocks,
  usdSendingWalletDescriptor,
} from "./helpers"

const mockRequestInvoice = jest.fn()
jest.mock("lnurl-pay", () => ({
  ...jest.requireActual("lnurl-pay"),
  requestInvoiceWithServiceParams: (...args: unknown[]) => mockRequestInvoice(...args),
}))

const balance = toBtcMoneyAmount(10_000)

const probeAnswer = (amount: number, fee: number) => ({
  data: { lnInvoiceSendAllFeeProbe: { errors: [], amount, fee } },
})

const probeError = (code: string) => ({
  data: {
    lnInvoiceSendAllFeeProbe: {
      errors: [{ __typename: "GraphQLApplicationError", message: "server text", code }],
      amount: null,
      fee: null,
    },
  },
})

const sendAnswer = (status: string, code?: string) => ({
  data: {
    lnInvoicePaymentSendAll: {
      errors: code
        ? [{ __typename: "GraphQLApplicationError", message: "server text", code }]
        : [],
      status,
      transaction: status === "SUCCESS" ? { createdAt: 1 } : null,
    },
  },
})

describe("custodial Lightning invoice with no amount, send-all", () => {
  const params = {
    paymentRequest: "lnbc1noamount",
    unitOfAccountAmount: toBtcMoneyAmount(0),
    convertMoneyAmount: convertMoneyAmountMock,
    sendingWalletDescriptor: btcSendingWalletDescriptor,
  }

  it("offers send-all on the Bitcoin wallet only", () => {
    expect(createNoAmountLightningPaymentDetails(params).canSendMax).toBe(true)
    const usd = createNoAmountLightningPaymentDetails({
      ...params,
      unitOfAccountAmount: toUsdMoneyAmount(0),
      sendingWalletDescriptor: usdSendingWalletDescriptor,
    })
    expect(usd.canSendMax).toBe(false)
    expect(usd.setAmount?.(toUsdMoneyAmount(500), true).isSendingMax).toBe(false)
  })

  it("is a send-all at 100%, with the fee taken out", () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    expect(detail).toMatchObject({
      isSendingMax: true,
      isFeeIncluded: true,
      settlementAmount: balance,
    })
  })

  it("turns send-all off on a typed amount or another wallet", () => {
    const sendAll = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    expect(sendAll?.setAmount?.(toBtcMoneyAmount(500)).isSendingMax).toBe(false)
    expect(
      sendAll?.setSendingWalletDescriptor(btcSendingWalletDescriptor).isSendingMax,
    ).toBe(false)
  })

  it("keeps send-all through a note", () => {
    const sendAll = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    expect(sendAll?.setMemo?.("thanks").isSendingMax).toBe(true)
  })

  it("quotes with the send-all probe and sends the quoted amount and fee", async () => {
    const detail = createNoAmountLightningPaymentDetails({
      ...params,
      senderSpecifiedMemo: "rent",
    }).setAmount?.(balance, true)
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(getFeeFns.lnInvoiceSendAllFeeProbe).toHaveBeenCalledWith({
      variables: { input: { walletId: "testwallet", paymentRequest: "lnbc1noamount" } },
    })
    expect(getFeeFns.lnNoAmountInvoiceFeeProbe).not.toHaveBeenCalled()
    expect(fee).toEqual({
      amount: toBtcMoneyAmount(80),
      quotedAmount: toBtcMoneyAmount(9_920),
    })

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS"),
    )
    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    expect(sendMocks.lnInvoicePaymentSendAll).toHaveBeenCalledWith({
      variables: {
        input: {
          walletId: "testwallet",
          paymentRequest: "lnbc1noamount",
          fee: 80,
          amount: 9_920,
          memo: "rent",
        },
      },
    })
    expect(sendMocks.lnNoAmountInvoicePaymentSend).not.toHaveBeenCalled()
    expect(sent?.status).toBe("SUCCESS")
  })

  it("puts a send-all error's code where review reads it", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeError(SendAllErrorCode.Disabled),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(fee?.amount).toBeUndefined()
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.Disabled)
  })

  it("keeps any other error's text", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeError("INSUFFICIENT_BALANCE"),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(fee?.errors?.[0].message).toBe("server text")
  })

  it("asks for a new quote, under a new key, when the balance moved", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )
    await detail?.getFee?.(getFeeFns)
    if (detail?.idempotencyKeyRef) detail.idempotencyKeyRef.current = "used-key"

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("FAILURE", SendAllErrorCode.RequoteRequired),
    )
    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    expect(sent?.errors?.[0].message).toBe(SendAllErrorCode.RequoteRequired)
    expect(detail?.idempotencyKeyRef?.current).toBeUndefined()
  })

  it("keeps the key after a failure that may have gone out", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )
    await detail?.getFee?.(getFeeFns)
    if (detail?.idempotencyKeyRef) detail.idempotencyKeyRef.current = "used-key"

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("FAILURE", "ROUTE_FINDING_ERROR"),
    )
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(detail?.idempotencyKeyRef?.current).toBe("used-key")
  })

  it("sends nothing without a quote", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const sendMocks = createSendPaymentMocks()

    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    expect(sendMocks.lnInvoicePaymentSendAll).not.toHaveBeenCalled()
    expect(sent).toMatchObject({
      status: PaymentSendResult.Failure,
      errors: [expect.objectContaining({ message: SendAllErrorCode.RequoteRequired })],
    })
  })

  it("sends nothing on a quote that failed after a good one", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockResolvedValueOnce(probeAnswer(9_920, 80))
      .mockResolvedValueOnce(probeError(SendAllErrorCode.Disabled))
    await detail?.getFee?.(getFeeFns)
    await detail?.getFee?.(getFeeFns)

    const sendMocks = createSendPaymentMocks()
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(sendMocks.lnInvoicePaymentSendAll).not.toHaveBeenCalled()
  })
})

const lnurlParams = (
  min: number,
  max: number,
  commentAllowed = 0,
): LnUrlPayServiceResponse => ({
  callback: "https://example.com/lnurlp/callback",
  fixed: min === max,
  min: min as Satoshis,
  max: max as Satoshis,
  domain: "example.com",
  metadata: [["text/plain", "pay alice"]],
  metadataHash: "hash",
  identifier: "alice@example.com",
  description: "pay alice",
  image: "",
  commentAllowed,
  rawData: {},
})

const invoiceFor = (invoice: string, successAction?: unknown) => ({
  invoice,
  hasValidAmount: true,
  successAction,
})

describe("custodial LNURL / Lightning address, send-all", () => {
  const params = {
    lnurl: "alice@example.com",
    lnurlParams: lnurlParams(1, 1_000_000),
    unitOfAccountAmount: toBtcMoneyAmount(1),
    convertMoneyAmount: convertMoneyAmountMock,
    sendingWalletDescriptor: btcSendingWalletDescriptor,
    isMerchant: false,
  }

  const sendAllDetail = (overrides: Partial<typeof params> = {}) =>
    createLnurlPaymentDetails({ ...params, ...overrides }).setAmount?.(balance, true)

  beforeEach(() => {
    mockRequestInvoice.mockReset()
  })

  it("offers send-all on the Bitcoin wallet, not the Dollar wallet or a fixed amount", () => {
    expect(createLnurlPaymentDetails(params).canSendMax).toBe(true)
    expect(
      createLnurlPaymentDetails({
        ...params,
        sendingWalletDescriptor: usdSendingWalletDescriptor,
      }).canSendMax,
    ).toBe(false)
    expect(
      createLnurlPaymentDetails({ ...params, lnurlParams: lnurlParams(100, 100) })
        .canSendMax,
    ).toBe(false)
  })

  it("can quote and send at once, so amount entry fetches no invoice itself", () => {
    expect(sendAllDetail()).toMatchObject({
      isSendingMax: true,
      isFeeIncluded: true,
      canGetFee: true,
      canSendPayment: true,
      paymentRequest: undefined,
    })
  })

  it("turns send-all off on a typed amount or another wallet", () => {
    const detail = sendAllDetail()
    expect(detail?.setAmount?.(toBtcMoneyAmount(500)).isSendingMax).toBe(false)
    expect(
      detail?.setSendingWalletDescriptor(btcSendingWalletDescriptor).isSendingMax,
    ).toBe(false)
  })

  it("quotes on invoice #1 for the balance and pays invoice #2 for the quoted amount", async () => {
    const successAction = { tag: "message", message: "thanks" }
    mockRequestInvoice
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-2", successAction))
    const detail = createLnurlPaymentDetails({
      ...params,
      lnurlParams: lnurlParams(1, 1_000_000, 100),
    })
      .setMemo?.("for the pizza")
      .setAmount?.(balance, true)
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ tokens: 10_000 }),
    )
    expect(mockRequestInvoice.mock.calls[0][0].comment).toBeUndefined()
    expect(getFeeFns.lnInvoiceSendAllFeeProbe).toHaveBeenCalledWith({
      variables: { input: { walletId: "testwallet", paymentRequest: "lnbc-invoice-1" } },
    })
    expect(mockRequestInvoice).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ tokens: 9_920, comment: "for the pizza" }),
    )
    expect(fee).toEqual({
      amount: toBtcMoneyAmount(80),
      quotedAmount: toBtcMoneyAmount(9_920),
    })

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS"),
    )
    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    const { input } = (sendMocks.lnInvoicePaymentSendAll as jest.Mock).mock.calls[0][0]
      .variables
    expect(input).toEqual(
      expect.objectContaining({
        walletId: "testwallet",
        paymentRequest: "lnbc-invoice-2",
        fee: 80,
      }),
    )
    expect(input.amount).toBeUndefined()
    expect(sendMocks.lnInvoicePaymentSend).not.toHaveBeenCalled()
    expect(sent?.extraInfo?.successAction).toEqual(successAction)
  })

  it("asks for no invoice when the balance is over the address's maximum", async () => {
    const detail = sendAllDetail({ lnurlParams: lnurlParams(1, 5_000) })
    const getFeeFns = createGetFeeMocks()

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).not.toHaveBeenCalled()
    expect(getFeeFns.lnInvoiceSendAllFeeProbe).not.toHaveBeenCalled()
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.InvoiceAmountTooLow)
  })

  it("redoes both invoices on a new quote, and pays the latest", async () => {
    mockRequestInvoice
      .mockResolvedValueOnce(invoiceFor("lnbc-first-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-first-2"))
      .mockResolvedValueOnce(invoiceFor("lnbc-second-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-second-2"))
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockResolvedValueOnce(probeAnswer(9_920, 80))
      .mockResolvedValueOnce(probeAnswer(9_900, 100))

    await detail?.getFee?.(getFeeFns)
    await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).toHaveBeenCalledTimes(4)
    expect(mockRequestInvoice.mock.calls[2][0].tokens).toBe(10_000)
    expect(mockRequestInvoice.mock.calls[3][0].tokens).toBe(9_900)

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS"),
    )
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(
      (sendMocks.lnInvoicePaymentSendAll as jest.Mock).mock.calls[0][0].variables.input,
    ).toEqual(expect.objectContaining({ paymentRequest: "lnbc-second-2", fee: 100 }))
  })

  it("says the address can't take the whole balance when core finds invoice #1 too low", async () => {
    mockRequestInvoice.mockResolvedValueOnce(invoiceFor("lnbc-invoice-1"))
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeError(SendAllErrorCode.InvoiceAmountTooLow),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).toHaveBeenCalledTimes(1)
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.InvoiceAmountTooLow)
  })

  it("refuses an invoice for another amount", async () => {
    mockRequestInvoice.mockResolvedValueOnce({
      ...invoiceFor("lnbc-invoice-1"),
      hasValidAmount: false,
    })
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()

    const fee = await detail?.getFee?.(getFeeFns)

    expect(getFeeFns.lnInvoiceSendAllFeeProbe).not.toHaveBeenCalled()
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.LnurlWrongAmount)
  })

  it("reports an LNURL service that did not answer", async () => {
    mockRequestInvoice.mockRejectedValueOnce(new Error("timeout"))
    const detail = sendAllDetail()

    const fee = await detail?.getFee?.(createGetFeeMocks())

    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.LnurlUnreachable)
  })

  it("refuses a quoted amount under the address's minimum", async () => {
    mockRequestInvoice.mockResolvedValueOnce(invoiceFor("lnbc-invoice-1"))
    const detail = sendAllDetail({ lnurlParams: lnurlParams(9_950, 1_000_000) })
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).toHaveBeenCalledTimes(1)
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.BelowMinimum)
  })
})
