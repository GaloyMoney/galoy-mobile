import { it } from "@jest/globals"
import { WalletCurrency } from "@app/graphql/generated"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { createSelfCustodialLightningPaymentDetails } from "@app/self-custodial/payment-details/lightning"
import {
  createPriceConverters,
  satsOnlyPriceOfCurrencyInCurrency,
} from "@app/utils/price-conversion"

// Spy on createGetFee / createSendMutation but delegate to the REAL
// implementations so the LIGHTNING_FEE_SATS bug (and any future regression in
// how the helpers compute fees) is no longer hidden behind bare jest.fn() stubs.
const mockCreateGetFee = jest.fn()
const mockCreateSendMutation = jest.fn()

jest.mock("@app/self-custodial/payment-details/send-helpers", () => {
  const actual = jest.requireActual("@app/self-custodial/payment-details/send-helpers")
  return {
    ...actual,
    createGetFee: (...args: unknown[]) => {
      mockCreateGetFee(...args)
      return (actual.createGetFee as (...a: unknown[]) => unknown)(...args)
    },
    createSendMutation: (...args: unknown[]) => {
      mockCreateSendMutation(...args)
      return (actual.createSendMutation as (...a: unknown[]) => unknown)(...args)
    },
  }
})

/* eslint-disable camelcase */
jest.mock("@breeztech/breez-sdk-spark-react-native", () => ({
  PrepareSendPaymentRequest: { create: jest.fn((args: unknown) => args) },
  FeePolicy: { FeesExcluded: 0, FeesIncluded: 1 },
  SendPaymentRequest: { create: jest.fn((args: unknown) => args) },
  Network: { Mainnet: 0, Regtest: 1 },
  BitcoinNetwork: { Bitcoin: 0, Regtest: 4 },
  InputType_Tags: { SparkAddress: "SparkAddress" },
  OnchainConfirmationSpeed: { Fast: 0, Medium: 1, Slow: 2 },
  SendPaymentMethod_Tags: {
    BitcoinAddress: "BitcoinAddress",
    Bolt11Invoice: "Bolt11Invoice",
  },
  SendPaymentOptions: {
    BitcoinAddress: jest.fn().mockImplementation((args: unknown) => args),
  },
  ConversionType: {
    FromBitcoin: jest.fn().mockImplementation(() => ({ tag: "FromBitcoin" })),
    ToBitcoin: jest.fn().mockImplementation((inner: unknown) => ({
      tag: "ToBitcoin",
      inner,
    })),
  },
  SdkError: { instanceOf: () => false },
  SdkError_Tags: {
    InsufficientFunds: "InsufficientFunds",
    MaxDepositClaimFeeExceeded: "MaxDepositClaimFeeExceeded",
    NetworkError: "NetworkError",
    ChainServiceError: "ChainServiceError",
    InvalidInput: "InvalidInput",
    InvalidUuid: "InvalidUuid",
    LnurlError: "LnurlError",
    MissingUtxo: "MissingUtxo",
    StorageError: "StorageError",
    Signer: "Signer",
    SparkError: "SparkError",
    Generic: "Generic",
  },
}))
/* eslint-enable camelcase */

jest.mock("@app/self-custodial/config", () => ({
  SparkConfig: {},
  requireSparkTokenIdentifier: () => "usdb-token-id",
  sparkTokenIdentifier: () => "usdb-token-id",
  SparkToken: { Label: "USDB", Ticker: "USDB", DefaultDecimals: 6 },
}))

const createParams = (overrides = {}) => ({
  sdk: {} as never,
  paymentRequest: "lnbc1...",
  unitOfAccountAmount: {
    amount: 1000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  },
  hasAmount: true,
  convertMoneyAmount: jest.fn().mockReturnValue({
    amount: 1000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  }),
  sendingWalletDescriptor: { id: "w1", currency: WalletCurrency.Btc },
  ...overrides,
})

describe("createSelfCustodialLightningPaymentDetails", () => {
  beforeEach(() => {
    mockCreateGetFee.mockClear()
    mockCreateSendMutation.mockClear()
  })

  it("hands the send no request for an invoice that fixes its amount", () => {
    createSelfCustodialLightningPaymentDetails(createParams({ hasAmount: true }))

    expect(mockCreateSendMutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ requestedAs: undefined }),
    )
  })

  it("hands the send what the sender asked for an invoice without an amount", () => {
    createSelfCustodialLightningPaymentDetails(createParams({ hasAmount: false }))

    expect(mockCreateSendMutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        requestedAs: { entered: "BTC:1000", settlement: "BTC:1000" },
      }),
    )
  })

  it("returns Lightning payment type", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    expect(detail.paymentType).toBe(PaymentType.Lightning)
  })

  it("sets destination to paymentRequest", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    expect(detail.destination).toBe("lnbc1...")
  })

  it("cannot set amount when hasAmount=true", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: true }),
    )
    expect(detail.canSetAmount).toBe(false)
  })

  it("can set amount when hasAmount=false", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false }),
    )
    expect(detail.canSetAmount).toBe(true)
  })

  it("has destinationSpecifiedAmount when hasAmount=true", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: true }),
    )
    expect(detail.destinationSpecifiedAmount).toBeDefined()
  })

  it("can send and get fee when amount > 0", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    expect(detail.canSendPayment).toBe(true)
    expect(detail.canGetFee).toBe(true)
  })

  it("cannot send or get fee when amount is 0", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        convertMoneyAmount: jest.fn().mockReturnValue({
          amount: 0,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        }),
      }),
    )
    expect(detail.canSendPayment).toBe(false)
    expect(detail.canGetFee).toBe(false)
  })

  it("uses destinationSpecifiedMemo over senderSpecifiedMemo", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        destinationSpecifiedMemo: "invoice memo",
        senderSpecifiedMemo: "sender memo",
      }),
    )
    expect(detail.memo).toBe("invoice memo")
  })

  it("uses senderSpecifiedMemo when no destinationSpecifiedMemo", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ senderSpecifiedMemo: "sender memo" }),
    )
    expect(detail.memo).toBe("sender memo")
  })

  it("cannot set memo when destinationSpecifiedMemo exists", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ destinationSpecifiedMemo: "locked" }),
    )
    expect(detail.canSetMemo).toBe(false)
  })

  it("can set memo when no destinationSpecifiedMemo", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    expect(detail.canSetMemo).toBe(true)
  })

  it("setMemo returns new detail with updated memo", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    if (detail.canSetMemo && detail.setMemo) {
      const updated = detail.setMemo("new memo")
      expect(updated.memo).toBe("new memo")
    }
  })

  it("setAmount returns new detail", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false }),
    )
    if (detail.canSetAmount && detail.setAmount) {
      const newAmount = {
        amount: 2000,
        currency: WalletCurrency.Btc,
        currencyCode: WalletCurrency.Btc,
      }
      const updated = detail.setAmount(newAmount)
      expect(updated.unitOfAccountAmount).toEqual(newAmount)
    }
  })

  it("setSendingWalletDescriptor returns new detail", () => {
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    const newDesc = { id: "w2", currency: WalletCurrency.Btc }
    const updated = detail.setSendingWalletDescriptor(newDesc)
    expect(updated.sendingWalletDescriptor).toEqual(newDesc)
  })

  it("setConvertMoneyAmount returns new detail", () => {
    const newConvert = jest.fn().mockReturnValue({
      amount: 500,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    })
    const detail = createSelfCustodialLightningPaymentDetails(createParams())
    const updated = detail.setConvertMoneyAmount(newConvert)
    expect(updated.convertMoneyAmount).toBe(newConvert)
  })

  it("pays an invoice that fixes its amount from dollars with no token, the SDK sizing the conversion", () => {
    createSelfCustodialLightningPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    )

    const prepareParams = mockCreateSendMutation.mock.calls[0][0]
    expect(prepareParams.tokenIdentifier).toBeUndefined()
    expect(prepareParams.amount).toBeUndefined()
    expect(prepareParams.feePolicy).toBeUndefined()
    const feeParams = mockCreateGetFee.mock.calls[0][0]
    expect(feeParams.tokenIdentifier).toBeUndefined()
  })

  /** blink-wip#2426 SA5-IA: what the conversion takes, in sats, is what review's fee is
   *  read against, so the conversion's cost shows. */
  it("reads the USDB the conversion takes in sats at the display price, for review's fee", () => {
    const convertMoneyAmount = jest.fn((amount, target) => ({
      amount: target === WalletCurrency.Btc ? amount.amount * 17 : amount.amount,
      currency: target,
      currencyCode: target,
    }))
    createSelfCustodialLightningPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount,
      }),
    )

    const feeParams = mockCreateGetFee.mock.calls[0][0]
    expect(feeParams.dollar.spentSats).toBeUndefined()
    /** blink-wip#2503: held at the slide by the USDB it spends. */
    expect(feeParams.dollar.quoteRef).toEqual({ movedSats: 18 })
    expect(feeParams.dollar.usdbToSats(BigInt(1_180_000))).toBe(118 * 17)
  })

  it("quotes a bitcoin invoice's fee as the SDK names it", () => {
    createSelfCustodialLightningPaymentDetails(createParams())

    const feeParams = mockCreateGetFee.mock.calls[0][0]
    expect(feeParams.dollar).toBeUndefined()
  })

  /** blink-wip#2503: a typed dollar amount asks for sats, and the fee comes on top. */
  it("asks for an invoice with no amount, paid from dollars, in sats with the fee on top", async () => {
    const convertMoneyAmount = jest.fn((_amount, target) => ({
      amount: target === WalletCurrency.Btc ? 3065 : 238,
      currency: target,
      currencyCode: target,
    }))

    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        hasAmount: false,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount,
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: undefined,
        tokenIdentifier: undefined,
        feePolicy: undefined,
        dollar: expect.objectContaining({ kind: "fixedAmount" }),
      }),
      expect.objectContaining({
        telemetry: { rail: "bolt11", sendingWallet: WalletCurrency.Usd },
      }),
    )
    const [sendParams] = mockCreateSendMutation.mock.calls[0]
    expect(await sendParams.readAmount()).toBe(BigInt(3065))
    expect(detail.isFeeIncluded).toBe(false)
  })

  /** blink-wip#2426 SA5-I: a send-all is sent like a Lightning address's, the fee taken
   *  out of the USDB the wallet holds. */
  it("sends all of an invoice with no amount from dollars as USDB, the fee taken out", () => {
    const convertMoneyAmount = jest.fn((_amount, target) => ({
      amount: target === WalletCurrency.Btc ? 3065 : 238,
      currency: target,
      currencyCode: target,
    }))

    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        hasAmount: false,
        sendMax: true,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount,
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: BigInt(2_380_000),
        tokenIdentifier: "usdb-token-id",
        feePolicy: 1,
        readAmount: expect.any(Function),
        dollar: expect.objectContaining({ kind: "feeIncluded", spentSats: 3065 }),
      }),
      expect.anything(),
    )
    expect(detail.isFeeIncluded).toBe(true)
  })

  it("passes sats directly when sending wallet is BTC", () => {
    const convertMoneyAmount = jest.fn().mockReturnValue({
      amount: 12345,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    })

    createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false, convertMoneyAmount }),
    )

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({ amount: BigInt(12345) }),
      expect.objectContaining({
        telemetry: { rail: "bolt11", sendingWallet: WalletCurrency.Btc },
      }),
    )
  })

  it("passes a USDB→BTC conversionOptions when sending from a USD wallet", () => {
    createSelfCustodialLightningPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    )

    const prepareParams = mockCreateSendMutation.mock.calls[0][0]
    expect(prepareParams.conversionOptions).toEqual(
      expect.objectContaining({
        conversionType: expect.objectContaining({
          tag: "ToBitcoin",
          inner: expect.objectContaining({ fromTokenIdentifier: "usdb-token-id" }),
        }),
      }),
    )
  })

  it("omits conversionOptions when sending from a BTC wallet", () => {
    createSelfCustodialLightningPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-btc", currency: WalletCurrency.Btc },
      }),
    )

    const prepareParams = mockCreateSendMutation.mock.calls[0][0]
    expect(prepareParams.conversionOptions).toBeUndefined()
  })

  describe("with a fixed invoice", () => {
    const btcAmount = (amount: number) => ({
      amount,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    })

    it("leaves the amount to the invoice for both the fee quote and the send", () => {
      createSelfCustodialLightningPaymentDetails(
        createParams({
          unitOfAccountAmount: btcAmount(1268),
          hasAmount: true,
          convertMoneyAmount: jest.fn((amount) => amount),
        }),
      )

      expect(mockCreateGetFee.mock.calls[0][0].amount).toBeUndefined()
      expect(mockCreateSendMutation.mock.calls[0][0].amount).toBeUndefined()
    })

    it("leaves the amount to the invoice when a USD wallet pays it", () => {
      const convertMoneyAmount = jest.fn((amount, target) =>
        target === WalletCurrency.Usd
          ? { amount: 127, currency: target, currencyCode: target }
          : amount,
      )

      createSelfCustodialLightningPaymentDetails(
        createParams({
          unitOfAccountAmount: btcAmount(1268),
          hasAmount: true,
          sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
          convertMoneyAmount,
        }),
      )

      const prepareParams = mockCreateSendMutation.mock.calls[0][0]
      expect(prepareParams.amount).toBeUndefined()
      expect(prepareParams.conversionOptions).toBeDefined()
    })
  })
})

describe("createSelfCustodialLightningPaymentDetails send-all", () => {
  const FEES_INCLUDED = 1
  const balance = {
    amount: 100_000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  }
  const lastFeeParams = () =>
    mockCreateGetFee.mock.calls[mockCreateGetFee.mock.calls.length - 1][0]
  const lastSendParams = () =>
    mockCreateSendMutation.mock.calls[mockCreateSendMutation.mock.calls.length - 1][0]

  beforeEach(() => {
    mockCreateGetFee.mockClear()
    mockCreateSendMutation.mockClear()
  })

  it("sends all of an invoice with no amount, the fee taken out", () => {
    const sendAll = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false }),
    ).setAmount!(balance, true)

    expect(sendAll.canSendMax).toBe(true)
    expect(sendAll.isSendingMax).toBe(true)
    expect(sendAll.isFeeIncluded).toBe(true)
    expect(lastFeeParams().feePolicy).toBe(FEES_INCLUDED)
    expect(lastSendParams().feePolicy).toBe(FEES_INCLUDED)
  })

  it("puts the fee back on top once an amount is typed", () => {
    const typed = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false }),
    ).setAmount!(balance, true).setAmount!(balance)

    expect(typed.isSendingMax).toBe(false)
    expect(typed.isFeeIncluded).toBe(false)
    expect(lastFeeParams().feePolicy).toBeUndefined()
    expect(lastSendParams().feePolicy).toBeUndefined()
  })

  it("drops the send-all on a wallet switch", () => {
    const switched = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: false }),
    ).setAmount!(balance, true).setSendingWalletDescriptor({
      id: "w-other",
      currency: WalletCurrency.Btc,
    })

    expect(switched.isSendingMax).toBe(false)
    expect(lastFeeParams().feePolicy).toBeUndefined()
    expect(lastSendParams().feePolicy).toBeUndefined()
  })

  it("offers no send-all on an invoice with its own amount", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({ hasAmount: true, sendMax: true }),
    )

    expect(detail.canSendMax).toBeFalsy()
    expect(lastFeeParams().feePolicy).toBeUndefined()
  })

  /** blink-wip#2426 SA5-I: all of the USDB the wallet holds, read when it is prepared. */
  it("sends all from the Dollar wallet with the USDB it holds, held to a cent", () => {
    const convertMoneyAmount = jest.fn((amount, target) => ({
      amount: target === WalletCurrency.Btc ? amount.amount * 17 : amount.amount,
      currency: target,
      currencyCode: target,
    }))
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        hasAmount: false,
        sendMax: true,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount,
      }),
    )

    expect(detail.canSendMax).toBe(true)
    expect(detail.isSendingMax).toBe(true)
    expect(detail.isFeeIncluded).toBe(true)
    expect(lastFeeParams().feePolicy).toBe(FEES_INCLUDED)
    expect(lastSendParams().readAmount).toBe(lastFeeParams().readAmount)
    expect(lastFeeParams().dollar.quoteRef).toEqual({ movedSats: 18 })
    expect(lastFeeParams().quoteRef).toBeUndefined()
  })

  it("reads the USDB the wallet holds, to the base unit, for that send-all", async () => {
    const sdk = {
      getInfo: jest.fn().mockResolvedValue({
        tokenBalances: {
          "usdb-token-id": {
            balance: BigInt(1_179_711),
            tokenMetadata: { identifier: "usdb-token-id", decimals: 6 },
          },
        },
      }),
    }
    createSelfCustodialLightningPaymentDetails(
      createParams({
        sdk,
        hasAmount: false,
        sendMax: true,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    )

    await expect(lastFeeParams().readAmount()).resolves.toBe(BigInt(1_179_711))
  })

  it("keeps the ruled margin for a bitcoin send-all", () => {
    createSelfCustodialLightningPaymentDetails(createParams({ hasAmount: false }))
      .setAmount!(balance, true)

    expect(lastFeeParams().quoteRef).toEqual({})
    expect(lastFeeParams().dollar).toBeUndefined()
    expect(lastFeeParams().readAmount).toBeUndefined()
  })
})

/** blink-wip#2426: with no display price (sats-only mode) a dollar send can't be held to
 *  a cent, so it is neither quoted nor sent, with the converter the app uses then. */
describe("createSelfCustodialLightningPaymentDetails without a display price", () => {
  const satsOnly = createPriceConverters(satsOnlyPriceOfCurrencyInCurrency, "SAT")
  const mockPrepareSendPayment = jest.fn()
  const mockSendPayment = jest.fn()
  const sdk = {
    prepareSendPayment: (...args: unknown[]) => mockPrepareSendPayment(...args),
    sendPayment: (...args: unknown[]) => mockSendPayment(...args),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" }, lightningFeeSats: BigInt(2) },
      },
      amount: BigInt(830),
      conversionEstimate: { amountIn: BigInt(500_000), amountOut: BigInt(839) },
      feePolicy: 1,
    })
  })

  /** The SDK's answer without a conversion estimate is still a conversion asked for:
   *  it is not quoted as a USDB transfer and sent past the cent. */
  it("quotes nothing and sends nothing for a valid answer that carries no estimate", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" }, lightningFeeSats: BigInt(3) },
      },
      amount: BigInt(830),
      conversionEstimate: undefined,
      feePolicy: 1,
    })
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        sdk,
        hasAmount: false,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        unitOfAccountAmount: {
          amount: 50,
          currency: WalletCurrency.Usd,
          currencyCode: "USD",
        },
        convertMoneyAmount: satsOnly.convertMoneyAmount,
      }),
    )
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")

    const fee = await detail.getFee({} as never)
    const result = await detail.sendPaymentMutation({} as never)

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe("FAILURE")
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("quotes nothing and sends nothing for an invoice with no amount", async () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        sdk,
        hasAmount: false,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        unitOfAccountAmount: {
          amount: 50,
          currency: WalletCurrency.Usd,
          currencyCode: "USD",
        },
        convertMoneyAmount: satsOnly.convertMoneyAmount,
      }),
    )
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")

    const fee = await detail.getFee({} as never)
    const result = await detail.sendPaymentMutation({} as never)

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe("FAILURE")
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("offers nothing to send for an invoice that fixes the amount in sats", () => {
    const detail = createSelfCustodialLightningPaymentDetails(
      createParams({
        sdk,
        hasAmount: true,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        unitOfAccountAmount: {
          amount: 830,
          currency: WalletCurrency.Btc,
          currencyCode: "BTC",
        },
        convertMoneyAmount: satsOnly.convertMoneyAmount,
      }),
    )

    expect(detail.canSendPayment).toBe(false)
    expect(detail.canGetFee).toBe(false)
  })
})
