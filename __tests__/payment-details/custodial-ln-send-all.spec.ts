import { it } from "@jest/globals"
import axios from "axios"
import { FetcGetArgs, LnUrlPayServiceResponse, Satoshis } from "lnurl-pay"

import { PaymentSendResult } from "@app/graphql/generated"
import {
  createLnurlPaymentDetails,
  createNoAmountLightningPaymentDetails,
} from "@app/screens/send-bitcoin-screen/payment-details/lightning"
import { SendAllErrorCode } from "@app/screens/send-bitcoin-screen/send-all-error"
import { toBtcMoneyAmount, toUsdMoneyAmount } from "@app/types/amounts"
import { fetchLnurlPayJson } from "@app/utils/lnurl-fetch"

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

const mockReportError = jest.fn()
jest.mock("@app/utils/error-logging", () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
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

const sendAnswer = (
  status: string,
  code?: string,
  settlementVia?: { __typename: string; preImage?: string | null },
) => ({
  data: {
    lnInvoicePaymentSendAll: {
      errors: code
        ? [{ __typename: "GraphQLApplicationError", message: "server text", code }]
        : [],
      status,
      transaction: status === "SUCCESS" ? { createdAt: 1, settlementVia } : null,
    },
  },
})

/** A probe that answers only when `answer` is called, to finish quotes out of order. */
const heldProbe = () => {
  let answer: (value: unknown) => void = () => {}
  const pending = new Promise((resolve) => {
    answer = resolve
  })
  return {
    pending,
    answer: (amount: number, fee: number) => answer(probeAnswer(amount, fee)),
  }
}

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
      probeError("ROUTE_FINDING_ERROR"),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(fee?.errors?.[0].message).toBe("server text")
  })

  it("names a balance too small to cover the fee", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeError("INSUFFICIENT_BALANCE"),
    )

    const fee = await detail?.getFee?.(getFeeFns)

    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.InsufficientBalance)
  })

  it.each([
    SendAllErrorCode.RequoteRequired,
    SendAllErrorCode.InvalidFee,
    SendAllErrorCode.Disabled,
    SendAllErrorCode.InvoiceAmountTooLow,
  ])("drops the key when core refuses the send with %s", async (code) => {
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
      sendAnswer("FAILURE", code),
    )
    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    expect(sent?.errors?.[0].message).toBe(code)
    // Nothing went out under it, and core answers a used key with a 409.
    expect(detail?.idempotencyKeyRef?.current).toBeUndefined()
  })

  it("keeps the key when the send threw, since it may have gone out", async () => {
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
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockRejectedValue(
      new Error("Network request failed"),
    )

    await expect(detail?.sendPaymentMutation?.(sendMocks)).rejects.toThrow()
    expect(detail?.idempotencyKeyRef?.current).toBe("used-key")
  })

  it.each(["SettlementViaLn", "SettlementViaIntraLedger"])(
    "hands on the preimage settled via %s",
    async (typename) => {
      const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
        balance,
        true,
      )
      const getFeeFns = createGetFeeMocks()
      ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
        probeAnswer(9_920, 80),
      )
      await detail?.getFee?.(getFeeFns)

      const sendMocks = createSendPaymentMocks()
      ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
        sendAnswer("SUCCESS", undefined, { __typename: typename, preImage: "pre-image" }),
      )
      const sent = await detail?.sendPaymentMutation?.(sendMocks)

      expect(sent?.extraInfo?.preimage).toBe("pre-image")
    },
  )

  it("hands on no preimage for a settlement that has none", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )
    await detail?.getFee?.(getFeeFns)

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS", undefined, { __typename: "SettlementViaOnChain" }),
    )
    const sent = await detail?.sendPaymentMutation?.(sendMocks)

    expect(sent?.extraInfo?.preimage).toBeUndefined()
  })

  /** Back from review while it quotes and Next again: two quotes run, and the first can
   *  answer last. Review shows the second, so the send must carry the second. */
  it.each([
    ["the newer quote answers first", true],
    ["the newer quote answers last", false],
  ])("sends the newest quote when %s", async (_case, isNewerFirst) => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const older = heldProbe()
    const newer = heldProbe()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockReturnValueOnce(older.pending)
      .mockReturnValueOnce(newer.pending)

    const olderQuote = detail?.getFee?.(getFeeFns)
    const newerQuote = detail?.getFee?.(getFeeFns)
    if (isNewerFirst) {
      newer.answer(9_900, 100)
      await newerQuote
      older.answer(9_920, 80)
      await olderQuote
    } else {
      older.answer(9_920, 80)
      await olderQuote
      newer.answer(9_900, 100)
      await newerQuote
    }
    expect((await newerQuote)?.quotedAmount?.amount).toBe(9_900)

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS"),
    )
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(
      (sendMocks.lnInvoicePaymentSendAll as jest.Mock).mock.calls[0][0].variables.input,
    ).toEqual(expect.objectContaining({ amount: 9_900, fee: 100 }))
  })

  it("sends nothing when the newest quote failed and an older one answers after it", async () => {
    const detail = createNoAmountLightningPaymentDetails(params).setAmount?.(
      balance,
      true,
    )
    const older = heldProbe()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockReturnValueOnce(older.pending)
      .mockResolvedValueOnce(probeError(SendAllErrorCode.Disabled))

    const olderQuote = detail?.getFee?.(getFeeFns)
    await detail?.getFee?.(getFeeFns)
    older.answer(9_920, 80)
    await olderQuote

    const sendMocks = createSendPaymentMocks()
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(sendMocks.lnInvoicePaymentSendAll).not.toHaveBeenCalled()
  })

  it("leaves the balance check to core", () => {
    expect(
      createNoAmountLightningPaymentDetails(params).setAmount?.(balance, true)
        ?.isBalanceCheckedBySend,
    ).toBe(true)
    expect(
      createNoAmountLightningPaymentDetails(params).setAmount?.(balance)
        ?.isBalanceCheckedBySend,
    ).toBe(false)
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
    mockReportError.mockReset()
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
    // A 409 on a retry is checked against the invoice this send paid.
    expect(detail?.sentPaymentRequest?.()).toBe("lnbc-invoice-2")
    expect(detail?.paymentType === "lnurl" && detail.paymentRequest).toBeFalsy()
    expect(detail?.isBalanceCheckedBySend).toBe(true)
  })

  it("asks for no invoice when the balance is over the address's maximum", async () => {
    const detail = sendAllDetail({ lnurlParams: lnurlParams(1, 5_000) })
    const getFeeFns = createGetFeeMocks()

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).not.toHaveBeenCalled()
    expect(getFeeFns.lnInvoiceSendAllFeeProbe).not.toHaveBeenCalled()
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.AboveMaximum)
  })

  it("quotes for the balance core holds now, not the one the slider read", async () => {
    mockRequestInvoice
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-2"))
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.walletBalanceSats as jest.Mock).mockResolvedValue(12_000)
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(11_900, 100),
    )

    await detail?.getFee?.(getFeeFns)

    expect(getFeeFns.walletBalanceSats).toHaveBeenCalledWith("testwallet")
    expect(mockRequestInvoice.mock.calls[0][0].tokens).toBe(12_000)
  })

  /** Funds came in after the slide: a requote asks for invoice #1 at the new balance, or
   *  core refuses it as below the balance every time. */
  it("asks for invoice #1 at the new balance on a requote after the balance rose", async () => {
    mockRequestInvoice
      .mockResolvedValueOnce(invoiceFor("lnbc-first-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-first-2"))
      .mockResolvedValueOnce(invoiceFor("lnbc-second-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-second-2"))
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.walletBalanceSats as jest.Mock)
      .mockResolvedValueOnce(10_000)
      .mockResolvedValueOnce(15_000)
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockResolvedValueOnce(probeAnswer(9_920, 80))
      .mockResolvedValueOnce(probeAnswer(14_900, 100))

    await detail?.getFee?.(getFeeFns)
    const requoted = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice.mock.calls[2][0].tokens).toBe(15_000)
    expect(requoted?.quotedAmount?.amount).toBe(14_900)
  })

  it("checks the address's maximum against the balance core holds now", async () => {
    const detail = sendAllDetail({ lnurlParams: lnurlParams(1, 12_000) })
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.walletBalanceSats as jest.Mock).mockResolvedValue(15_000)

    const fee = await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).not.toHaveBeenCalled()
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.AboveMaximum)
  })

  it("sends the newest LNURL quote when an older one answers last", async () => {
    mockRequestInvoice.mockImplementation(({ tokens }: { tokens: number }) =>
      Promise.resolve(invoiceFor(`lnbc-for-${tokens}`)),
    )
    const detail = sendAllDetail()
    const older = heldProbe()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock)
      .mockReturnValueOnce(older.pending)
      .mockResolvedValueOnce(probeAnswer(9_900, 100))

    const olderQuote = detail?.getFee?.(getFeeFns)
    await detail?.getFee?.(getFeeFns)
    older.answer(9_920, 80)
    await olderQuote

    const sendMocks = createSendPaymentMocks()
    ;(sendMocks.lnInvoicePaymentSendAll as jest.Mock).mockResolvedValue(
      sendAnswer("SUCCESS"),
    )
    await detail?.sendPaymentMutation?.(sendMocks)

    expect(
      (sendMocks.lnInvoicePaymentSendAll as jest.Mock).mock.calls[0][0].variables.input,
    ).toEqual(expect.objectContaining({ paymentRequest: "lnbc-for-9900", fee: 100 }))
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
    const timeout = new Error("timeout")
    mockRequestInvoice.mockRejectedValueOnce(timeout)
    const detail = sendAllDetail()

    const fee = await detail?.getFee?.(createGetFeeMocks())

    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.LnurlUnreachable)
    expect(mockReportError).toHaveBeenCalledWith("send-bitcoin-send-all", timeout)
  })

  it("asks for both invoices through the shared fetcher, which bounds the wait", async () => {
    mockRequestInvoice
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-1"))
      .mockResolvedValueOnce(invoiceFor("lnbc-invoice-2"))
    const detail = sendAllDetail()
    const getFeeFns = createGetFeeMocks()
    ;(getFeeFns.lnInvoiceSendAllFeeProbe as jest.Mock).mockResolvedValue(
      probeAnswer(9_920, 80),
    )

    await detail?.getFee?.(getFeeFns)

    expect(mockRequestInvoice).toHaveBeenCalledTimes(2)
    mockRequestInvoice.mock.calls.forEach(([args]) => {
      expect(args.fetchGet).toBe(fetchLnurlPayJson)
    })
  })

  it("reports an LNURL callback that timed out as unreachable", async () => {
    const timeout = Object.assign(new Error("timeout of 15000ms exceeded"), {
      code: "ECONNABORTED",
      request: {},
    })
    const axiosGet = jest.spyOn(axios, "get").mockRejectedValueOnce(timeout)
    mockRequestInvoice.mockImplementationOnce(
      async ({ fetchGet }: { fetchGet?: (args: FetcGetArgs) => Promise<unknown> }) => {
        if (!fetchGet) throw new Error("no fetcher passed: lnurl-pay would wait forever")
        return fetchGet({ url: "https://example.com/callback", params: { amount: 1 } })
      },
    )
    const detail = sendAllDetail()

    const fee = await detail?.getFee?.(createGetFeeMocks())

    expect(axiosGet).toHaveBeenCalledTimes(1)
    expect(fee?.errors?.[0].message).toBe(SendAllErrorCode.LnurlUnreachable)
    expect(mockReportError).toHaveBeenCalledWith("send-bitcoin-send-all", timeout)
    axiosGet.mockRestore()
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
