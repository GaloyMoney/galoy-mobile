/* eslint-disable camelcase */
import { it } from "@jest/globals"
import { LnUrlPayServiceResponse, Satoshis } from "lnurl-pay"

import { PaymentSendResult, WalletCurrency } from "@app/graphql/generated"
import { PaymentType } from "@blinkbitcoin/blink-client"

import {
  measureObservedPayment,
  resetMeasuredOnceKeys,
  resetMeasurementContext,
  resetSettlementTracking,
  setMeasurementContext,
} from "@app/self-custodial/measurement"
import { AccountMode } from "@app/types/account"
import { type PaymentDetail } from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import { createSelfCustodialLnurlPaymentDetails } from "@app/self-custodial/payment-details/lnurl"
import { scopeLostAttemptsTo } from "@app/self-custodial/payment-details/lost-attempts"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"
import {
  createPriceConverters,
  satsOnlyPriceOfCurrencyInCurrency,
} from "@app/utils/price-conversion"

const mockPrepareLnurl = jest.fn()
const mockExecuteLnurl = jest.fn()
const mockExtractLnurlFee = jest.fn()
const mockListSentPaymentsSince = jest.fn()
const mockSyncSelfCustodialWallet = jest.fn()
const mockFetchUsdbBalance = jest.fn()
const mockHasConversionLeftUnpaid = jest.fn()

jest.mock("@app/self-custodial/analytics-identity", () => ({
  /** The identity owner's own spec covers when delivery is safe; here it is in place. */
  isEnhancedIdentityApplied: () => true,
  onEnhancedIdentityApplied: () => () => undefined,
}))

/** The wallet's history, read by the lost-send lookup straight from the wallet bridge. */
jest.mock("@app/self-custodial/bridge/wallet", () => ({
  newestSentPaymentTimestamp: () => Promise.resolve(undefined),
  listSentPaymentsSince: (...args: unknown[]) => mockListSentPaymentsSince(...args),
  syncSelfCustodialWallet: (...args: unknown[]) => mockSyncSelfCustodialWallet(...args),
}))

/** A dollar send converts on the way out, and the SDK's quote says so with an estimate:
 *  what the send flow reads to leave the idempotency key off. */
const QUOTED_CONVERSION = { amountIn: BigInt(1), amountOut: BigInt(1) }

/** An LNURL send with a token and a conversion is always `FeesIncluded` (the SDK rejects
 *  `FeesExcluded`), and its quote says so, with the sats that reach the recipient. One
 *  that asks for sats keeps the fee on top. */
const TOKEN_CONVERSION_FEE_POLICY = 1
const SATS_CONVERSION_FEE_POLICY = 0
const QUOTED_ARRIVING_SATS = BigInt(1)

jest.mock("@app/self-custodial/bridge", () => ({
  prepareLnurl: async (...args: unknown[]) => {
    const quoted = await mockPrepareLnurl(...args)
    const options = args[1] as
      | { conversionOptions?: unknown; tokenIdentifier?: string }
      | undefined
    return options?.conversionOptions
      ? {
          conversionEstimate: QUOTED_CONVERSION,
          feePolicy: options.tokenIdentifier
            ? TOKEN_CONVERSION_FEE_POLICY
            : SATS_CONVERSION_FEE_POLICY,
          amountSats: QUOTED_ARRIVING_SATS,
          ...quoted,
        }
      : quoted
  },
  hasTokenLeg: jest.requireActual("@app/self-custodial/bridge/send").hasTokenLeg,
  assertFeePolicyApplied: jest.requireActual("@app/self-custodial/bridge/send")
    .assertFeePolicyApplied,
  executeLnurl: (...args: unknown[]) => mockExecuteLnurl(...args),
  extractLnurlFee: (...args: unknown[]) => mockExtractLnurlFee(...args),
  fetchUsdbBalance: (...args: unknown[]) => mockFetchUsdbBalance(...args),
  /** The SDK's reason, named as review reads it; the mapping has its own spec. */
  mapAmountAdjustment: (reason: string | undefined) =>
    reason === "IncreasedToAvoidDust" ? "increased_to_avoid_dust" : undefined,
  isStableBalanceActive: () => Promise.resolve(false),
  buildConversionType: jest.fn().mockReturnValue({ tag: "ToBitcoin" }),
  resolveSendTokenIdentifier: (currency: WalletCurrency) =>
    currency === WalletCurrency.Usd ? "usdb-token-id" : undefined,
  toSdkSendAmount: (amount: number, currency: WalletCurrency) =>
    currency === WalletCurrency.Usd ? BigInt(amount * 10000) : BigInt(amount),
}))

/** Whether a dollar send converted without paying has its own spec; here only what is
 *  done with its answer. */
jest.mock("@app/self-custodial/payment-details/unpaid-conversion", () => ({
  hasConversionLeftUnpaid: (...args: unknown[]) => mockHasConversionLeftUnpaid(...args),
}))

/** The lookup for a send whose outcome the SDK lost lives in the shared helpers, which
 *  have their own spec; here only when it is asked, and what is done with its answer. */
const mockFindLostSend = jest.fn()

jest.mock("@app/self-custodial/payment-details/lost-send", () => ({
  ...jest.requireActual("@app/self-custodial/payment-details/lost-send"),
  findLostSend: (...args: unknown[]) => mockFindLostSend(...args),
}))

/** The real lookup, for the tests that run it against a history shaped the way the
 *  wallet writes it. Its waits between looks are skipped. */
const { findLostSend: actualFindLostSend } = jest.requireActual<
  typeof import("@app/self-custodial/payment-details/lost-send")
>("@app/self-custodial/payment-details/lost-send")

/** Storage holding nothing from an earlier launch, and keeping nothing for the next. */
const noStoredAttempts = {
  load: async () => new Map(),
  save: async () => undefined,
  remove: async () => undefined,
}

/** Lost attempts are kept for the connected wallet for as long as the app runs, which
 *  here is the whole file: every test connects a wallet of its own, holding none. */
let connectedWallets = 0
beforeEach(() => {
  scopeLostAttemptsTo(`wallet-${(connectedWallets += 1)}`, noStoredAttempts)
})

jest.mock("@app/utils/sleep", () => ({ sleep: () => Promise.resolve() }))
jest.mock("@app/utils/error-logging", () => ({ reportError: jest.fn() }))

jest.mock("@app/self-custodial/sdk-error", () => {
  const tags = {
    SparkError: "SparkError",
    InsufficientFunds: "InsufficientFunds",
    InvalidUuid: "InvalidUuid",
    InvalidInput: "InvalidInput",
    NetworkError: "NetworkError",
    StorageError: "StorageError",
    ChainServiceError: "ChainServiceError",
    MaxDepositClaimFeeExceeded: "MaxDepositClaimFeeExceeded",
    MissingUtxo: "MissingUtxo",
    LnurlError: "LnurlError",
    Signer: "Signer",
    Generic: "Generic",
  }
  /** A balance that moved is a moved quote of its own kind, as in the real module. */
  class QuoteMovedError extends Error {}
  class BalanceMovedError extends QuoteMovedError {}
  return {
    BalanceMovedError,
    QuoteMovedError,
    SelfCustodialErrorCode: {
      InsufficientFunds: "sc_insufficient_funds",
      BelowMinimum: "sc_below_minimum",
      NetworkError: "sc_network_error",
      InvalidInput: "sc_invalid_input",
      Generic: "sc_generic",
      OutcomeUnknown: "sc_outcome_unknown",
      EarlierPaymentFound: "sc_earlier_payment_found",
      ConvertedNotSent: "sc_converted_not_sent",
      ConvertedNotSentConvertingBack: "sc_converted_not_sent_converting_back",
    },
    classifySdkError: (err: { tag?: string } | unknown) => {
      if (err instanceof BalanceMovedError) return "sc_balance_moved"
      if (err instanceof QuoteMovedError) return "sc_quote_moved"
      const t = (err as { tag?: string })?.tag
      if (t === tags.LnurlError || t === tags.InvalidInput) return "sc_invalid_input"
      if (t === tags.InsufficientFunds) return "sc_insufficient_funds"
      if (t === "BelowMinimum") return "sc_below_minimum"
      if (t === tags.NetworkError) return "sc_network_error"
      return "sc_generic"
    },
  }
})

jest.mock("@breeztech/breez-sdk-spark-react-native", () => ({
  AesSuccessActionDataResult_Tags: { Decrypted: "Decrypted", ErrorStatus: "ErrorStatus" },
  FeePolicy: { FeesExcluded: 0, FeesIncluded: 1 },
  PaymentStatus: { Completed: 0, Pending: 1, Failed: 2 },
  PaymentType: { Send: 0, Receive: 1 },
  // The shared fee-failure helper lives in send-helpers, which builds its tier→speed map
  // at module scope.
  OnchainConfirmationSpeed: { Fast: 0, Medium: 1, Slow: 2 },
  SuccessActionProcessed_Tags: { Aes: "Aes", Message: "Message", Url: "Url" },
  PaymentDetails: {
    Lightning: {
      instanceOf: (obj: { tag?: string } | undefined) => obj?.tag === "Lightning",
    },
    Spark: { instanceOf: (obj: { tag?: string } | undefined) => obj?.tag === "Spark" },
    Token: { instanceOf: (obj: { tag?: string } | undefined) => obj?.tag === "Token" },
  },
}))

const mockLogEvent = jest.fn()
jest.mock("@react-native-firebase/analytics", () => () => ({
  logEvent: (...args: unknown[]) => mockLogEvent(...args),
}))

/** The hash of the invoice a quote came back with: what the wallet's record of paying it
 *  carries, and what a send that threw after dispatch is looked up by. */
const QUOTED_HASH = "a".repeat(64)

/** What prepareLnurl answers: a fee, and the invoice the send would pay. */
const quote = (paymentHash = QUOTED_HASH) => ({
  feeSats: BigInt(0),
  invoiceDetails: { paymentHash, invoice: { bolt11: `lnbc1${paymentHash.slice(0, 8)}` } },
})

const baseLnurlParams = (overrides: Partial<LnUrlPayServiceResponse> = {}) =>
  ({
    callback: "https://example.com/cb",
    fixed: false,
    min: 1 as Satoshis,
    max: 100000 as Satoshis,
    domain: "example.com",
    metadata: [["text/plain", "Test"]],
    metadataHash: "",
    identifier: "user@example.com",
    description: "Test description",
    image: "",
    commentAllowed: 0,
    rawData: { metadata: '[["text/plain","Test"]]' },
    ...overrides,
  }) as LnUrlPayServiceResponse

const convertMoneyAmount = jest.fn((amount, target) => ({
  amount: amount.amount,
  currency: target,
  currencyCode: target,
}))

const createParams = (overrides = {}) => ({
  sdk: {} as never,
  lnurl: "lnurl1abc",
  lnurlParams: baseLnurlParams(),
  unitOfAccountAmount: {
    amount: 1500,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  },
  isMerchant: false,
  convertMoneyAmount,
  sendingWalletDescriptor: { id: "w1", currency: WalletCurrency.Btc },
  ...overrides,
})

describe("createSelfCustodialLnurlPaymentDetails", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    convertMoneyAmount.mockImplementation((amount, target) => ({
      amount: amount.amount,
      currency: target,
      currencyCode: target,
    }))
    mockExtractLnurlFee.mockReturnValue(5)
  })

  it("returns Lnurl payment type", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    expect(detail.paymentType).toBe(PaymentType.Lnurl)
  })

  it("uses the LN address identifier as the display destination when present", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    expect(detail.destination).toBe("user@example.com")
  })

  it("falls back to the bech32 lnurl when no identifier is present (raw LNURL pay)", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({
        lnurlParams: baseLnurlParams({ identifier: "" }),
      }),
    )
    expect(detail.destination).toBe("lnurl1abc")
  })

  it("propagates lnurlParams + isMerchant + setInvoice + setSuccessAction (lnurl-specific shape)", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({ isMerchant: true }),
    )
    if (detail.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")
    expect(detail.lnurlParams).toBeDefined()
    expect(detail.isMerchant).toBe(true)
    expect(detail.setInvoice).toBeDefined()
    expect(detail.setSuccessAction).toBeDefined()
  })

  /** The shared screen contract calls setInvoice after fetching a Bolt11; the SDK fetches
   *  its own inside prepare, so the detail comes back unchanged rather than swapped. */
  it("keeps the same lnurl detail through setInvoice", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    if (detail.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")

    const afterInvoice = detail.setInvoice({
      paymentRequest: "lnbc1500n1fetched",
      paymentRequestAmount: {
        amount: 1500,
        currency: WalletCurrency.Btc,
        currencyCode: WalletCurrency.Btc,
      },
    })

    expect(afterInvoice.paymentType).toBe(PaymentType.Lnurl)
    expect(afterInvoice.destination).toBe(detail.destination)
    expect(afterInvoice.sendingWalletDescriptor).toEqual(detail.sendingWalletDescriptor)
  })

  it("carries a success action set after the fact", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    if (detail.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")
    const successAction = {
      tag: "message",
      message: "Thanks!",
      description: null,
      url: null,
      ciphertext: null,
      iv: null,
      decipher: () => null,
    } as const

    const withAction = detail.setSuccessAction(successAction)

    if (withAction.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")
    expect(withAction.successAction).toBe(successAction)
  })

  it("recomputes the settlement amount with a replaced converter", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    const doubled: typeof convertMoneyAmount = jest.fn((amount, target) => ({
      amount: amount.amount * 2,
      currency: target,
      currencyCode: target,
    }))

    const reconverted = detail.setConvertMoneyAmount(doubled)

    expect(reconverted.settlementAmount).toEqual(
      expect.objectContaining({ amount: 3000, currency: WalletCurrency.Btc }),
    )
  })

  describe("amount handling", () => {
    it("can neither quote nor send while the amount is zero", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          unitOfAccountAmount: {
            amount: 0,
            currency: WalletCurrency.Btc,
            currencyCode: WalletCurrency.Btc,
          },
        }),
      )

      expect(detail.canSendPayment).toBe(false)
      expect(detail.canGetFee).toBe(false)
    })

    it("locks the amount when min === max (destination-specified amount)", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ min: 5000 as Satoshis, max: 5000 as Satoshis }),
        }),
      )
      expect(detail.canSetAmount).toBe(false)
      expect(detail.destinationSpecifiedAmount).toEqual(
        expect.objectContaining({ amount: 5000, currency: WalletCurrency.Btc }),
      )
    })

    it("allows amount changes when min !== max", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      expect(detail.canSetAmount).toBe(true)
    })

    it("setAmount returns a new detail with the updated amount", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSetAmount) throw new Error("expected canSetAmount=true")
      const newAmount = {
        amount: 2000,
        currency: WalletCurrency.Btc,
        currencyCode: WalletCurrency.Btc,
      }
      const updated = detail.setAmount(newAmount)
      expect(updated.unitOfAccountAmount).toEqual(newAmount)
    })
  })

  describe("memo handling", () => {
    it("uses lnurl description as the destination-specified memo by default", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ destinationSpecifiedMemo: "Test description" }),
      )
      expect(detail.memo).toBe("Test description")
    })

    it("sender memo wins when no destination memo is given", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ senderSpecifiedMemo: "user note" }),
      )
      expect(detail.memo).toBe("user note")
    })

    it("setMemo returns a new detail with the updated memo", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")
      const updated = detail.setMemo("new memo")
      expect(updated.memo).toBe("new memo")
    })

    it("setMemo overrides a destination-specified memo", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ destinationSpecifiedMemo: "Payment to user@example.com" }),
      )
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")

      expect(detail.setMemo("dinner").memo).toBe("dinner")
    })

    it("keeps the typed memo across successive edits", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ destinationSpecifiedMemo: "Payment to user@example.com" }),
      )
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")
      const once = detail.setMemo("din")
      if (!once.canSetMemo) throw new Error("expected canSetMemo")

      expect(once.setMemo("dinner").memo).toBe("dinner")
    })

    it("clearing the memo does not fall back to the destination memo", () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ destinationSpecifiedMemo: "Payment to user@example.com" }),
      )
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")

      expect(detail.setMemo("").memo).toBe("")
    })

    it("sends the typed memo as the comment instead of the destination description", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ commentAllowed: 200 }),
          destinationSpecifiedMemo: "Payment to user@example.com",
        }),
      )
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")
      const updated = detail.setMemo("dinner")
      if (!updated.canGetFee) throw new Error("expected canGetFee")

      await updated.getFee({} as never)

      expect(updated).toMatchObject({ comment: "dinner" })
      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: "dinner" }),
      )
    })

    /** The receiver shows the comment as the payer's note: an untouched note field would
     *  otherwise send them their own "Pay to" text. */
    it("sends no comment while the note still shows the destination description", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ commentAllowed: 200 }),
          destinationSpecifiedMemo: "Payment to user@example.com",
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")

      await detail.getFee({} as never)

      expect(detail.memo).toBe("Payment to user@example.com")
      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: undefined }),
      )
    })

    it("truncates the comment to the length the destination allows", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ lnurlParams: baseLnurlParams({ commentAllowed: 10 }) }),
      )
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")
      const updated = detail.setMemo("a note far longer than the destination accepts")
      if (!updated.canGetFee) throw new Error("expected canGetFee")

      await updated.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: "a note far" }),
      )
    })
  })

  describe("prepareLnurl options (currency-aware shape)", () => {
    /** The SDK's pay request wants a string for the domain; the lnurl-pay library leaves it
     *  unset when the response named none. */
    it("hands the SDK an empty domain when the lnurl params carry none", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({ lnurlParams: baseLnurlParams({ domain: undefined }) }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")

      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ payRequest: expect.objectContaining({ domain: "" }) }),
      )
    })

    /** blink-wip#2503: only a send-all takes the fee out of a dollar send. */
    it("USD wallet: passes the amount in sats + no tokenIdentifier + ToBitcoin + no feePolicy", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
          unitOfAccountAmount: {
            amount: 100,
            currency: WalletCurrency.Usd,
            currencyCode: "USD",
          },
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          amount: BigInt(100),
          tokenIdentifier: undefined,
          conversionOptions: expect.objectContaining({
            conversionType: { tag: "ToBitcoin" },
          }),
          feePolicy: undefined,
        }),
      )
    })

    it("BTC wallet: passes amount in sats + no tokenIdentifier + no conversionOptions + no feePolicy", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          amount: BigInt(1500),
          tokenIdentifier: undefined,
          conversionOptions: undefined,
          feePolicy: undefined,
        }),
      )
    })

    it("includes the comment only when commentAllowed > 0 and a memo is set", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ commentAllowed: 200 }),
          senderSpecifiedMemo: "with comment",
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: "with comment" }),
      )
    })

    it("omits the comment when commentAllowed is 0 even if a memo is set", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ commentAllowed: 0 }),
          senderSpecifiedMemo: "would-be comment",
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: undefined }),
      )
    })

    it("omits the comment when commentAllowed > 0 but memo is empty", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ commentAllowed: 200 }),
          senderSpecifiedMemo: "",
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({ comment: undefined }),
      )
    })
  })

  describe("getFee", () => {
    it("returns the fee in BTC sats from extractLnurlFee", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExtractLnurlFee.mockReturnValue(5)
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.amount?.amount).toBe(5)
      expect(result.amount?.currency).toBe(WalletCurrency.Btc)
    })

    /** blink-wip#2503: what the conversion takes and the routing, on top of the amount.
     *  $1.04 of USDB is 104 sats here; the conversion buys 101, and routing is 2. */
    it("returns a dollar send's fee in BTC sats, as what the conversion takes and the routing", async () => {
      mockPrepareLnurl.mockResolvedValue({
        ...quote(),
        amountSats: BigInt(100),
        conversionEstimate: { amountIn: BigInt(1_040_000), amountOut: BigInt(101) },
      })
      mockExtractLnurlFee.mockReturnValue(2)
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
          unitOfAccountAmount: {
            amount: 100,
            currency: WalletCurrency.Usd,
            currencyCode: "USD",
          },
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.amount?.currency).toBe(WalletCurrency.Btc)
      expect(result.amount?.amount).toBe(104 - 101 + 2)
    })

    it("returns undefined amount when prepareLnurl throws", async () => {
      mockPrepareLnurl.mockRejectedValue(new Error("boom"))
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.amount).toBeUndefined()
    })

    // Without the classified code the confirmation screen can only show its generic
    // "unable to calculate fee", which names no cause and leaves the slider disabled.
    it("carries the classified code in errors when prepareLnurl throws", async () => {
      mockPrepareLnurl.mockRejectedValue({ tag: "LnurlError", inner: ["bad callback"] })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.errors).toEqual([
        {
          __typename: "GraphQLApplicationError",
          message: SelfCustodialErrorCode.InvalidInput,
        },
      ])
    })

    it("falls back to the Generic code for an unclassified throw", async () => {
      mockPrepareLnurl.mockRejectedValue(new Error("boom"))
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.Generic)
    })

    it("leaves errors unset on a successful quote", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExtractLnurlFee.mockReturnValue(5)
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      const result = await detail.getFee({} as never)
      expect(result.errors).toBeUndefined()
    })
  })

  describe("sendPaymentMutation", () => {
    it("returns Success with successAction in extraInfo on success (Message)", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p1" },
        successAction: { tag: "Message", inner: { data: { message: "Thanks!" } } },
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.status).toBe(PaymentSendResult.Success)
      expect(result.extraInfo?.successAction?.tag).toBe("message")
      expect(result.extraInfo?.successAction?.message).toBe("Thanks!")
      expect(result.extraInfo?.successAction?.decipher("any-preimage")).toBeNull()
    })

    it("converts a URL successAction to the lnurl-pay shape", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p1" },
        successAction: {
          tag: "Url",
          inner: { data: { description: "Receipt", url: "https://r.example/1" } },
        },
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.extraInfo?.successAction?.tag).toBe("url")
      expect(result.extraInfo?.successAction?.url).toBe("https://r.example/1")
      expect(result.extraInfo?.successAction?.description).toBe("Receipt")
      expect(result.extraInfo?.successAction?.decipher("any-preimage")).toBeNull()
    })

    it("carries the decrypted plaintext on `message` (not via decipher) for AES Decrypted", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p1" },
        successAction: {
          tag: "Aes",
          inner: {
            result: {
              tag: "Decrypted",
              inner: { data: { description: "AES desc", plaintext: "secret123" } },
            },
          },
        },
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      const successAction = result.extraInfo?.successAction
      expect(successAction?.tag).toBe("aes")
      expect(successAction?.message).toBe("secret123")
      expect(successAction?.description).toBe("AES desc")
      expect(successAction?.ciphertext).toBeNull()
      expect(successAction?.iv).toBeNull()
      expect(successAction?.decipher("any-preimage")).toBeNull()
    })

    it("maps AES ErrorStatus to description with no plaintext leakage", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p1" },
        successAction: {
          tag: "Aes",
          inner: {
            result: {
              tag: "ErrorStatus",
              inner: { reason: "Could not decrypt: bad key" },
            },
          },
        },
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      const successAction = result.extraInfo?.successAction
      expect(successAction?.tag).toBe("aes")
      expect(successAction?.message).toBeNull()
      expect(successAction?.description).toBe("Could not decrypt: bad key")
      expect(successAction?.decipher("any-preimage")).toBeNull()
    })

    it("returns Failure with classifier code on SDK error", async () => {
      mockPrepareLnurl.mockRejectedValue({ tag: "LnurlError", inner: ["bad"] })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.status).toBe(PaymentSendResult.Failure)
      expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.InvalidInput)
    })

    it("classifies NetworkError tag with the network-error code", async () => {
      mockPrepareLnurl.mockRejectedValue({ tag: "NetworkError", inner: ["timeout"] })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.status).toBe(PaymentSendResult.Failure)
      expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.NetworkError)
    })

    it("classifies a generic (untagged) error with the generic code", async () => {
      mockPrepareLnurl.mockRejectedValue(new Error("boom"))
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.status).toBe(PaymentSendResult.Failure)
      expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.Generic)
    })

    it("propagates preimage from Lightning htlcDetails and createdAt from payment.timestamp on success", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: {
          id: "p1",
          timestamp: BigInt(1747691078),
          details: {
            tag: "Lightning",
            inner: { htlcDetails: { preimage: "deadbeef-preimage" } },
          },
        },
        successAction: undefined,
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.status).toBe(PaymentSendResult.Success)
      expect(result.extraInfo?.preimage).toBe("deadbeef-preimage")
      expect(result.transaction?.createdAt).toBe(1747691078)
    })

    it("returns undefined preimage when payment.details is non-Lightning", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockResolvedValue({
        payment: {
          id: "p1",
          timestamp: BigInt(1747691078),
          details: { tag: "Spark", inner: {} },
        },
        successAction: undefined,
      })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const result = await detail.sendPaymentMutation({} as never)
      expect(result.extraInfo?.preimage).toBeUndefined()
      expect(result.transaction?.createdAt).toBe(1747691078)
    })
  })

  describe("metadataStr preservation (LUD-06 description hash)", () => {
    it("uses the raw metadata string from lnurlParams.rawData when available", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const rawMetadata = '[ ["text/plain","Spaces in raw"] ]'
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({
            rawData: { metadata: rawMetadata },
            metadata: [["text/plain", "Spaces in raw"]],
          }),
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          payRequest: expect.objectContaining({ metadataStr: rawMetadata }),
        }),
      )
    })

    it("falls back to JSON.stringify when rawData.metadata is missing", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ rawData: {} }),
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          payRequest: expect.objectContaining({
            metadataStr: '[["text/plain","Test"]]',
          }),
        }),
      )
    })
  })

  describe("min/max → millisats conversion in payRequest", () => {
    it("multiplies sat values by 1000 to produce SDK-shaped millisats", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          lnurlParams: baseLnurlParams({ min: 100 as Satoshis, max: 200 as Satoshis }),
        }),
      )
      if (!detail.canGetFee) throw new Error("expected canGetFee")
      await detail.getFee({} as never)

      expect(mockPrepareLnurl).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          payRequest: expect.objectContaining({
            minSendable: BigInt(100000),
            maxSendable: BigInt(200000),
          }),
        }),
      )
    })
  })
})

describe("createSelfCustodialLnurlPaymentDetails idempotency key", () => {
  const btcWallet = { id: "w1", currency: WalletCurrency.Btc }
  const usdWallet = { id: "w-usd", currency: WalletCurrency.Usd }
  const btcAmount = {
    amount: 1500,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  }
  const usdAmount = { amount: 100, currency: WalletCurrency.Usd, currencyCode: "USD" }

  /** The send hook mints the key into the detail's holder before every attempt, inside
   *  its own try, and reads it back on a retry; here that hand-off is played by hand. */
  const mint = <D extends { idempotencyKeyRef?: { current?: string } }>(
    detail: D,
    key = "uuid-1",
  ): D => {
    if (!detail.idempotencyKeyRef) throw new Error("expected idempotencyKeyRef")
    detail.idempotencyKeyRef.current = key
    return detail
  }

  /** Sends and answers with the key the SDK was handed, whatever wallet the detail is for. */
  const send = async (detail: {
    canSendPayment: boolean
    sendPaymentMutation?: (params: never) => Promise<unknown>
  }) => {
    if (!detail.canSendPayment || !detail.sendPaymentMutation) {
      throw new Error("expected canSendPayment")
    }
    await detail.sendPaymentMutation({} as never)
    return mockExecuteLnurl.mock.calls[mockExecuteLnurl.mock.calls.length - 1][2]
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrepareLnurl.mockResolvedValue(quote())
    mockExecuteLnurl.mockResolvedValue({
      payment: { id: "p1" },
      successAction: undefined,
    })
  })

  it("exposes an empty holder for the send hook to mint into", () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())

    expect(detail.idempotencyKeyRef).toEqual({})
  })

  it("keeps a holder it was handed", () => {
    const idempotencyKeyRef = { current: "uuid-handed" }

    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({ idempotencyKeyRef }),
    )

    expect(detail.idempotencyKeyRef).toBe(idempotencyKeyRef)
  })

  it("sends with no key until the hook has minted one", async () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())

    expect(await send(detail)).toBeUndefined()
  })

  it("forwards the minted key on a bitcoin send", async () => {
    const detail = mint(createSelfCustodialLnurlPaymentDetails(createParams()))

    expect(await send(detail)).toBe("uuid-1")
  })

  /** The wallet decides, not the currency the amount was typed in: a dollar-display
   *  user paying from bitcoin types dollars and still gets the key. */
  it("forwards it on a bitcoin send whose amount was typed in dollars", async () => {
    const detail = mint(
      createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: btcWallet,
          unitOfAccountAmount: usdAmount,
        }),
      ),
    )

    expect(await send(detail)).toBe("uuid-1")
  })

  /**
   * The SDK rejects a key on any payment with a token leg, and a dollar send converts
   * USDB on the way out, so with a key every dollar send failed as invalid input.
   */
  it("sends from the dollar wallet without a key, which the SDK refuses on a conversion", async () => {
    const detail = mint(
      createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: usdWallet,
          unitOfAccountAmount: usdAmount,
        }),
      ),
    )

    expect(await send(detail)).toBeUndefined()
  })

  it("drops it on a dollar send whose amount was typed in bitcoin", async () => {
    const detail = mint(
      createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: usdWallet,
          unitOfAccountAmount: btcAmount,
        }),
      ),
    )

    expect(await send(detail)).toBeUndefined()
  })

  it("reuses the same key across retries within the same paymentDetail", async () => {
    const detail = mint(createSelfCustodialLnurlPaymentDetails(createParams()))

    expect(await send(detail)).toBe("uuid-1")
    expect(await send(detail)).toBe("uuid-1")
  })

  /**
   * Every rebuild that keeps the payment shares the holder, so a key minted before the
   * user backed out of the confirmation screen, or before the converter refreshed, is
   * the key the retry goes out with; a rebuild that started a fresh holder would let
   * that retry pay twice.
   */
  it("preserves the key across every recreation that keeps the payment", async () => {
    const detail = mint(createSelfCustodialLnurlPaymentDetails(createParams()))
    if (!detail.canSetMemo) throw new Error("expected canSetMemo")
    if (detail.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")

    const reMemoed = detail.setMemo("new memo")
    expect(reMemoed.idempotencyKeyRef).toBe(detail.idempotencyKeyRef)
    expect(await send(reMemoed)).toBe("uuid-1")

    const reConverted = reMemoed.setConvertMoneyAmount(convertMoneyAmount)
    expect(reConverted.idempotencyKeyRef).toBe(detail.idempotencyKeyRef)
    expect(await send(reConverted)).toBe("uuid-1")

    if (reConverted.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")
    const reInvoiced = reConverted.setInvoice({
      paymentRequest: "lnbc1500n1fetched",
      paymentRequestAmount: btcAmount,
    })
    expect(reInvoiced.idempotencyKeyRef).toBe(detail.idempotencyKeyRef)
    expect(await send(reInvoiced)).toBe("uuid-1")

    if (reInvoiced.paymentType !== PaymentType.Lnurl) throw new Error("expected lnurl")
    const reActioned = reInvoiced.setSuccessAction(undefined)
    expect(reActioned.idempotencyKeyRef).toBe(detail.idempotencyKeyRef)
    expect(await send(reActioned)).toBe("uuid-1")
  })

  /**
   * A new amount or wallet is a new payment, as the custodial details treat it: the SDK
   * answers a reused key with the payment it already made, which would report the old
   * amount as sent.
   */
  it("drops the key on a new amount or wallet", async () => {
    const detail = mint(createSelfCustodialLnurlPaymentDetails(createParams()))
    if (!detail.canSetAmount) throw new Error("expected canSetAmount")

    const reAmounted = detail.setAmount({ ...btcAmount, amount: 2000 })
    expect(reAmounted.idempotencyKeyRef).not.toBe(detail.idempotencyKeyRef)
    expect(await send(reAmounted)).toBeUndefined()

    const reWalleted = detail.setSendingWalletDescriptor({
      id: "w-btc-2",
      currency: WalletCurrency.Btc,
    })
    expect(reWalleted.idempotencyKeyRef).not.toBe(detail.idempotencyKeyRef)
    expect(await send(reWalleted)).toBeUndefined()
  })

  /** The wallet decides whether the key goes out, on whichever holder the switched
   *  detail carries. The setter's generic is crossed at runtime the same way the details
   *  screen crosses it, with the wallet's own currency. */
  it("sends with a key once switched to bitcoin, and without one once switched back to dollars", async () => {
    const fromDollars = mint(
      createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: usdWallet,
          unitOfAccountAmount: usdAmount,
        }),
      ),
    )
    expect(await send(fromDollars)).toBeUndefined()

    const switchedToBitcoin = mint(
      fromDollars.setSendingWalletDescriptor(btcWallet as never),
      "uuid-2",
    )
    expect(await send(switchedToBitcoin)).toBe("uuid-2")
    expect(await send(switchedToBitcoin)).toBe("uuid-2")

    const switchedBack = mint(
      switchedToBitcoin.setSendingWalletDescriptor(usdWallet as never),
      "uuid-3",
    )
    expect(await send(switchedBack)).toBeUndefined()
  })
})

describe("createSelfCustodialLnurlPaymentDetails dollar send that throws after dispatch", () => {
  const usdParams = () =>
    createParams({
      sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      unitOfAccountAmount: {
        amount: 100,
        currency: WalletCurrency.Usd,
        currencyCode: "USD",
      },
    })

  const COMPLETED = 0
  const PENDING = 1
  const RETRY_HASH = "b".repeat(64)

  /** A payment as the wallet records a send that threw after dispatch: a bare Lightning
   *  payment of the invoice, carrying its hash and, once released, its preimage. No
   *  lnurlPayInfo, which the wallet writes only once a pay-request send finished. */
  const paymentOf = (paymentHash: string, status: number) => ({
    id: "found-1",
    status,
    timestamp: BigInt(1747691078),
    details: {
      tag: "Lightning",
      inner: {
        htlcDetails: { paymentHash, preimage: "found-preimage" },
        lnurlPayInfo: undefined,
      },
    },
  })

  /** The same payment as the wallet records it once the send finished normally: the
   *  address and the success action it processed travel on the Lightning details. */
  const finishedPaymentOf = (paymentHash: string, status: number) => ({
    ...paymentOf(paymentHash, status),
    details: {
      tag: "Lightning",
      inner: {
        htlcDetails: { paymentHash, preimage: "found-preimage" },
        lnurlPayInfo: {
          lnAddress: "user@example.com",
          domain: "example.com",
          processedSuccessAction: {
            tag: "Message",
            inner: { data: { message: "Thanks!" } },
          },
        },
      },
    },
  })

  /** The same invoice, settled as a Spark transfer because the payee was a Spark wallet. */
  const sparkPaymentOf = (paymentHash: string, status: number) => ({
    id: "found-spark",
    status,
    timestamp: BigInt(1747691078),
    details: {
      tag: "Spark",
      inner: { htlcDetails: { paymentHash, preimage: "spark-preimage" } },
    },
  })

  const found = (payment: unknown) => ({ status: "found", payment, failed: [] })
  const notFound = () => ({ status: "not-found", failed: [] })
  const unreadable = (error: unknown) => ({ status: "unreadable", error })

  const sendFromDollars = async (params = usdParams()) => {
    const detail = createSelfCustodialLnurlPaymentDetails(params)
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")
    return detail.sendPaymentMutation({} as never)
  }

  type Lookup = {
    sdk: unknown
    startedAtMs: number
    matches: (payment: unknown) => boolean
  }
  const lookupAt = (index: number) => mockFindLostSend.mock.calls[index][0] as Lookup
  const lastLookup = () => lookupAt(mockFindLostSend.mock.calls.length - 1)

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrepareLnurl.mockResolvedValue(quote())
    mockExecuteLnurl.mockRejectedValue({ tag: "NetworkError" })
    mockFindLostSend.mockResolvedValue(notFound())
  })

  /**
   * Without a key the SDK cannot refuse a duplicate, and its own guidance for a send
   * that throws after dispatch is to look for the payment before sending again. The
   * lookup starts at the attempt and is bound to the invoice this attempt paid.
   */
  it("looks the payment up from the moment of the attempt, by the hash of the invoice it paid", async () => {
    const before = Date.now()

    await sendFromDollars()

    const lookup = lastLookup()
    expect(lookup.startedAtMs).toBeGreaterThanOrEqual(before)
    expect(lookup.startedAtMs).toBeLessThanOrEqual(Date.now())
    expect(lookup.matches(paymentOf(QUOTED_HASH, COMPLETED))).toBe(true)
    expect(lookup.matches(finishedPaymentOf(QUOTED_HASH, COMPLETED))).toBe(true)
    expect(lookup.matches(paymentOf(RETRY_HASH, COMPLETED))).toBe(false)
  })

  /** The wallet records the address only once a send finished normally, and a payment
   *  to the same address made moments earlier is not this one, so neither is looked at. */
  it("neither needs the address the wallet did not record nor takes another payment to it", async () => {
    await sendFromDollars()

    const { matches } = lastLookup()
    expect(matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
    expect(matches(finishedPaymentOf(RETRY_HASH, COMPLETED))).toBe(false)
  })

  it("recognises the invoice whichever rail the wallet settled it over", async () => {
    await sendFromDollars()

    const { matches } = lastLookup()
    expect(matches(sparkPaymentOf(QUOTED_HASH, COMPLETED))).toBe(true)
    expect(matches(sparkPaymentOf(RETRY_HASH, COMPLETED))).toBe(false)
    expect(matches({ id: "x", details: { tag: "Spark", inner: {} } })).toBe(false)
    expect(matches({ id: "x", details: { tag: "Token", inner: {} } })).toBe(false)
    expect(matches({ id: "x", details: undefined })).toBe(false)
  })

  it("matches a raw lnurl's payment the same way, with no address or domain to go by", async () => {
    await sendFromDollars(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        unitOfAccountAmount: {
          amount: 100,
          currency: WalletCurrency.Usd,
          currencyCode: "USD",
        },
        lnurlParams: baseLnurlParams({ identifier: "", domain: undefined }),
      }),
    )

    expect(lastLookup().matches(paymentOf(QUOTED_HASH, COMPLETED))).toBe(true)
  })

  it("reports the payment as sent when the wallet shows it completed", async () => {
    mockFindLostSend.mockResolvedValue(found(finishedPaymentOf(QUOTED_HASH, COMPLETED)))

    const result = await sendFromDollars()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.transaction?.createdAt).toBe(1747691078)
    expect(result.extraInfo?.preimage).toBe("found-preimage")
    expect(result.extraInfo?.successAction?.tag).toBe("message")
    expect(result.extraInfo?.successAction?.message).toBe("Thanks!")
    expect(result.errors).toBeUndefined()
  })

  /** Reported as the send itself would have reported it: the SDK hands a payment back
   *  as soon as it is dispatched, pending or not, and every rail reports that as sent. */
  it("reports it as sent when the wallet still shows it in flight, as the send would have", async () => {
    mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, PENDING)))

    const result = await sendFromDollars()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.transaction?.createdAt).toBe(1747691078)
    expect(result.extraInfo?.preimage).toBe("found-preimage")
    expect(result.extraInfo?.successAction).toBeUndefined()
  })

  /** The SDK refused the send on the way in: nothing was dispatched, so nothing is
   *  looked for and the error shows at once. Whether that is so is the SDK's word, not
   *  this code's, so the attempt is remembered and the next send looks first. */
  it("shows a failure the SDK raised before sending at once, and still remembers the attempt", async () => {
    mockExecuteLnurl.mockRejectedValue({ tag: "LnurlError" })
    const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")

    const first = await detail.sendPaymentMutation({} as never)

    expect(mockFindLostSend).not.toHaveBeenCalled()
    expect(first.status).toBe(PaymentSendResult.Failure)
    expect(first.errors?.[0]?.message).toBe(SelfCustodialErrorCode.InvalidInput)

    mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
    mockExecuteLnurl.mockClear()
    const next = await detail.sendPaymentMutation({} as never)

    expect(mockFindLostSend).toHaveBeenCalledTimes(1)
    expect(lastLookup().matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
    expect(next.status).toBe(PaymentSendResult.Success)
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  it("carries the preimage of a payment the wallet settled over Spark", async () => {
    mockFindLostSend.mockResolvedValue(found(sparkPaymentOf(QUOTED_HASH, COMPLETED)))

    const result = await sendFromDollars()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo?.preimage).toBe("spark-preimage")
    expect(result.extraInfo?.successAction).toBeUndefined()
  })

  it("carries no preimage or success action for a found payment without them", async () => {
    mockFindLostSend.mockResolvedValue(
      found({
        id: "found-2",
        status: COMPLETED,
        timestamp: BigInt(1747691078),
        details: { tag: "Spark", inner: {} },
      }),
    )

    const result = await sendFromDollars()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo?.preimage).toBeUndefined()
    expect(result.extraInfo?.successAction).toBeUndefined()
  })

  /** Only a wallet that shows nothing makes the send safe to try again. */
  it("reports the failure only when the wallet shows nothing", async () => {
    const result = await sendFromDollars()

    expect(mockFindLostSend).toHaveBeenCalledTimes(1)
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.NetworkError)
  })

  it("reports the failure, and keeps the attempt to look for, when the history could not be read", async () => {
    mockFindLostSend.mockResolvedValue(unreadable({ tag: "NetworkError" }))
    const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")

    const first = await detail.sendPaymentMutation({} as never)
    expect(first.status).toBe(PaymentSendResult.Failure)

    mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
    const retry = await detail.sendPaymentMutation({} as never)

    expect(retry.status).toBe(PaymentSendResult.Success)
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
  })

  describe("the retry after a lost attempt", () => {
    const FIRST_ATTEMPT_MS = 1_747_691_078_000
    const RETRY_MS = FIRST_ATTEMPT_MS + 30_000

    let nowSpy: jest.SpyInstance

    beforeEach(() => {
      nowSpy = jest.spyOn(Date, "now").mockReturnValue(FIRST_ATTEMPT_MS)
    })

    afterEach(() => {
      nowSpy.mockRestore()
    })

    const lostFirstAttempt = async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const first = await detail.sendPaymentMutation({} as never)
      expect(first.status).toBe(PaymentSendResult.Failure)
      nowSpy.mockReturnValue(RETRY_MS)
      /** The retry quotes afresh, so it pays a different invoice from the lost attempt. */
      mockPrepareLnurl.mockResolvedValue(quote(RETRY_HASH))
      return detail
    }

    /** The SDK's guidance is to look "before sending it again": the wallet may only have
     *  caught up with the payment once the connection is back, which is when the retry
     *  comes, so the retry looks for the earlier attempt's payment before it sends. */
    it("looks for the earlier attempt's invoice before sending, from that attempt's moment", async () => {
      const detail = await lostFirstAttempt()
      mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
      mockPrepareLnurl.mockClear()
      mockExecuteLnurl.mockClear()

      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Success)
      expect(lastLookup().startedAtMs).toBe(FIRST_ATTEMPT_MS)
      expect(lastLookup().matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
      expect(mockPrepareLnurl).not.toHaveBeenCalled()
      expect(mockExecuteLnurl).not.toHaveBeenCalled()
    })

    it("sends again when the earlier attempt still shows nothing, then looks for both invoices", async () => {
      const detail = await lostFirstAttempt()
      mockFindLostSend.mockClear()

      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Failure)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(2)
      expect(mockFindLostSend).toHaveBeenCalledTimes(2)
      /** Before the retry sends: only the lost attempt's invoice can have been paid. */
      expect(lookupAt(0).startedAtMs).toBe(FIRST_ATTEMPT_MS)
      expect(lookupAt(0).matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
      expect(lookupAt(0).matches(paymentOf(RETRY_HASH, PENDING))).toBe(false)
      /** After the retry threw too: either invoice may have landed. */
      expect(lookupAt(1).startedAtMs).toBe(FIRST_ATTEMPT_MS)
      expect(lookupAt(1).matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
      expect(lookupAt(1).matches(paymentOf(RETRY_HASH, PENDING))).toBe(true)
    })

    /** A history that could not be read may hold the earlier payment, so nothing is sent
     *  over it: the retry fails as the connection problem it is, and the next one asks
     *  again. */
    it("sends nothing while the earlier attempt's history cannot be read", async () => {
      const detail = await lostFirstAttempt()
      mockFindLostSend.mockResolvedValue(unreadable({ tag: "NetworkError" }))
      mockPrepareLnurl.mockClear()
      mockExecuteLnurl.mockClear()

      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Failure)
      expect(retry.errors?.[0]?.message).toBe(SelfCustodialErrorCode.NetworkError)
      expect(mockPrepareLnurl).not.toHaveBeenCalled()
      expect(mockExecuteLnurl).not.toHaveBeenCalled()

      mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
      const later = await detail.sendPaymentMutation({} as never)

      expect(later.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).not.toHaveBeenCalled()
    })

    it("stops looking once a send went through", async () => {
      const detail = await lostFirstAttempt()
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p2" },
        successAction: undefined,
      })
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)
      mockFindLostSend.mockClear()

      mockExecuteLnurl.mockRejectedValue({ tag: "NetworkError" })
      await detail.sendPaymentMutation({} as never)

      expect(mockFindLostSend).toHaveBeenCalledTimes(1)
      expect(lastLookup().startedAtMs).toBe(RETRY_MS)
      expect(lastLookup().matches(paymentOf(QUOTED_HASH, PENDING))).toBe(false)
      expect(lastLookup().matches(paymentOf(RETRY_HASH, PENDING))).toBe(true)
    })

    it("stops looking once the earlier payment was found", async () => {
      const detail = await lostFirstAttempt()
      mockFindLostSend.mockResolvedValueOnce(found(paymentOf(QUOTED_HASH, COMPLETED)))
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)
      mockFindLostSend.mockClear()

      await detail.sendPaymentMutation({} as never)

      expect(mockFindLostSend).toHaveBeenCalledTimes(1)
      expect(lastLookup().startedAtMs).toBe(RETRY_MS)
      expect(lastLookup().matches(paymentOf(QUOTED_HASH, PENDING))).toBe(false)
    })

    /** The lost attempts ride the same holder as the key, and unlike the key they ride
     *  through every rebuild: the payment that may have gone out is as real after a new
     *  memo, a price tick, a new amount or a switch of wallet. */
    it("is carried by every rebuild, a new amount and wallet included", async () => {
      const detail = await lostFirstAttempt()
      if (!detail.canSetMemo) throw new Error("expected canSetMemo")
      if (!detail.canSetAmount) throw new Error("expected canSetAmount")

      const rebuilt = [
        detail.setMemo("new memo"),
        detail.setConvertMoneyAmount(convertMoneyAmount),
        detail.setAmount({
          amount: 200,
          currency: WalletCurrency.Usd,
          currencyCode: "USD",
        }),
        detail.setSendingWalletDescriptor({
          id: "w-btc",
          currency: WalletCurrency.Btc,
        } as never),
      ]
      for (const rebuild of rebuilt) {
        mockFindLostSend.mockClear()
        if (!rebuild.canSendPayment) throw new Error("expected canSendPayment")

        await rebuild.sendPaymentMutation({} as never)

        expect(lookupAt(0).startedAtMs).toBe(FIRST_ATTEMPT_MS)
        expect(lookupAt(0).matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
      }
    })

    /** Once switched to the bitcoin wallet the new send carries a key, but the lost
     *  attempt did not: its payment is looked for before this one is dispatched. */
    it("still looks for the lost dollar attempt before a bitcoin send", async () => {
      const detail = await lostFirstAttempt()
      const switched = detail.setSendingWalletDescriptor({
        id: "w-btc",
        currency: WalletCurrency.Btc,
      } as never)
      if (!switched.idempotencyKeyRef) throw new Error("expected idempotencyKeyRef")
      switched.idempotencyKeyRef.current = "uuid-1"
      mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
      mockExecuteLnurl.mockClear()

      if (!switched.canSendPayment) throw new Error("expected canSendPayment")
      const result = await switched.sendPaymentMutation({} as never)

      expect(result.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).not.toHaveBeenCalled()
    })

    it("keeps the lost attempt when the retry's own quote fails", async () => {
      const detail = await lostFirstAttempt()
      mockPrepareLnurl.mockRejectedValueOnce({ tag: "NetworkError" })
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const failedQuote = await detail.sendPaymentMutation({} as never)
      expect(failedQuote.status).toBe(PaymentSendResult.Failure)
      mockFindLostSend.mockClear()

      await detail.sendPaymentMutation({} as never)

      expect(lookupAt(0).startedAtMs).toBe(FIRST_ATTEMPT_MS)
      expect(lookupAt(0).matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
    })
  })

  /** Nothing has moved when the quote fails, so there is nothing to look for. */
  it("looks nothing up when the quote itself failed", async () => {
    mockPrepareLnurl.mockRejectedValue({ tag: "NetworkError" })

    const result = await sendFromDollars()

    expect(mockFindLostSend).not.toHaveBeenCalled()
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
    expect(result.status).toBe(PaymentSendResult.Failure)
  })

  /** With a key the SDK refuses a retried duplicate itself, so the failure can be shown
   *  as one without asking the wallet first. */
  it("looks nothing up for a bitcoin send, whose retry the key guards", async () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    if (!detail.idempotencyKeyRef) throw new Error("expected idempotencyKeyRef")
    detail.idempotencyKeyRef.current = "uuid-1"
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")

    const result = await detail.sendPaymentMutation({} as never)

    expect(mockFindLostSend).not.toHaveBeenCalled()
    expect(result.status).toBe(PaymentSendResult.Failure)
  })

  /** A new amount or wallet starts the key over, and with it goes the SDK's refusal of a
   *  duplicate. The attempt that threw is remembered all the same, so the send made after
   *  that looks for its payment first. */
  /** The earlier attempt was asked for another amount: its payment is shown as the earlier
   *  payment it is, never as this send, and nothing more goes out. */
  it("remembers a bitcoin attempt that threw, for the send made after a new amount", async () => {
    const detail = createSelfCustodialLnurlPaymentDetails(createParams())
    if (!detail.idempotencyKeyRef) throw new Error("expected idempotencyKeyRef")
    detail.idempotencyKeyRef.current = "uuid-1"
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")
    if (!detail.canSetAmount) throw new Error("expected canSetAmount")
    await detail.sendPaymentMutation({} as never)
    mockFindLostSend.mockResolvedValue(found(paymentOf(QUOTED_HASH, COMPLETED)))
    mockExecuteLnurl.mockClear()

    const reAmounted = detail.setAmount({
      amount: 3000,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    })
    if (!reAmounted.canSendPayment) throw new Error("expected canSendPayment")
    const result = await reAmounted.sendPaymentMutation({} as never)

    expect(mockFindLostSend).toHaveBeenCalledTimes(1)
    expect(lastLookup().matches(paymentOf(QUOTED_HASH, PENDING))).toBe(true)
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe("sc_earlier_payment_found")
    expect(result.extraInfo?.earlierPaymentId).toBe("found-1")
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  /**
   * The real lookup against a history shaped the way the wallet writes a send that threw
   * after dispatch: a bare Lightning payment of the invoice, with no lnurlPayInfo. This is
   * the seam where a match by address could never find the payment it was for.
   */
  describe("against the wallet's own history", () => {
    const lostSendRecord = (paymentHash: string) => ({
      id: "transfer-1",
      status: PENDING,
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
      details: {
        tag: "Lightning",
        inner: {
          htlcDetails: { paymentHash, preimage: undefined },
          lnurlPayInfo: undefined,
        },
      },
    })

    const historyShows = (...payments: unknown[]) => {
      mockListSentPaymentsSince.mockResolvedValue({ payments })
    }

    beforeEach(() => {
      mockFindLostSend.mockImplementation(actualFindLostSend)
      mockSyncSelfCustodialWallet.mockResolvedValue(undefined)
      historyShows()
    })

    it("finds the dispatched payment as the wallet records it, instead of re-arming the slider", async () => {
      historyShows(lostSendRecord(QUOTED_HASH))

      const result = await sendFromDollars()

      expect(result.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })

    it("does not dispatch a second payment on the retry once the wallet shows the first", async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const first = await detail.sendPaymentMutation({} as never)
      expect(first.status).toBe(PaymentSendResult.Failure)

      historyShows(lostSendRecord(QUOTED_HASH))
      mockExecuteLnurl.mockResolvedValue({
        payment: { id: "p2" },
        successAction: undefined,
      })
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })

    it("finds the lost attempt by its own invoice although the retry quoted a new one", async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)

      mockPrepareLnurl.mockResolvedValue(quote(RETRY_HASH))
      historyShows(lostSendRecord(QUOTED_HASH))
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })

    /** SDK 0.27 finishes a Lightning send that committed funds before the SSP was asked
     *  to pay, on a later sync. Until then the wallet records the committed swap as a send
     *  it cannot describe: Pending, with no invoice and no hash to match. */
    it("pays nothing again while the wallet holds a committed send it has not described", async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      const first = await detail.sendPaymentMutation({} as never)
      expect(first.status).toBe(PaymentSendResult.Failure)

      historyShows({
        id: "transfer-1",
        status: PENDING,
        timestamp: BigInt(Math.floor(Date.now() / 1000)),
        details: undefined,
      })
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Failure)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)

      /** A later sync resumes the send, and its payment carries the invoice it paid. */
      historyShows(lostSendRecord(QUOTED_HASH))
      const later = await detail.sendPaymentMutation({} as never)

      expect(later.status).toBe(PaymentSendResult.Success)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })

    it("sends nothing on the retry while the wallet cannot catch up with the server", async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)

      mockSyncSelfCustodialWallet.mockRejectedValue({ tag: "NetworkError" })
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Failure)
      expect(retry.errors?.[0]?.message).toBe(SelfCustodialErrorCode.NetworkError)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })

    it("sends nothing on the retry while the history cannot be read", async () => {
      const detail = createSelfCustodialLnurlPaymentDetails(usdParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)

      mockListSentPaymentsSince.mockRejectedValue({ tag: "NetworkError" })
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Failure)
      expect(retry.errors?.[0]?.message).toBe(SelfCustodialErrorCode.NetworkError)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
    })
  })
})

describe("createSelfCustodialLnurlPaymentDetails lost attempts", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  /** The identifier is the server's word, and another endpoint may give the same one:
   *  a lost send to one must not be taken for a send to the other. */
  it("keeps them by the lnurl the sender gave, not by the identifier it names", async () => {
    const usd = {
      sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      unitOfAccountAmount: {
        amount: 100,
        currency: WalletCurrency.Usd,
        currencyCode: "USD",
      },
    }
    const sendTo = (lnurl: string) => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          ...usd,
          lnurl,
          lnurlParams: baseLnurlParams({ identifier: "same@example.com" }),
        }),
      )
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      return detail.sendPaymentMutation({} as never)
    }
    mockPrepareLnurl.mockResolvedValue(quote())
    mockExecuteLnurl
      .mockRejectedValueOnce({ tag: "NetworkError" })
      .mockResolvedValueOnce({
        payment: { id: "p2", status: 0, timestamp: BigInt(1), details: undefined },
        successAction: undefined,
      })
    mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [] })

    await sendTo("lnurl1first")
    mockFindLostSend.mockClear()
    const other = await sendTo("lnurl1second")

    expect(other.status).toBe(PaymentSendResult.Success)
    expect(mockFindLostSend).not.toHaveBeenCalled()
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(2)
  })
})

describe("createSelfCustodialLnurlPaymentDetails send telemetry", () => {
  const COMPLETED = 0
  const PENDING = 1
  const FAILED = 2
  const SEND = 0

  const loggedEvents = () => mockLogEvent.mock.calls.map(([name]) => name)
  const observe = (status: number) =>
    measureObservedPayment({ id: "p1", status, paymentType: SEND, method: 0 } as never)

  const sendTo = async (identifier: string, status: number) => {
    mockPrepareLnurl.mockResolvedValue(quote())
    mockExecuteLnurl.mockResolvedValue({ payment: { id: "p1", status } })
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({ lnurlParams: baseLnurlParams({ identifier }) }),
    )
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")
    return detail.sendPaymentMutation({} as never)
  }

  beforeEach(() => {
    jest.clearAllMocks()
    resetMeasuredOnceKeys()
    resetSettlementTracking()
    setMeasurementContext({
      accountId: "sc-1",
      mode: AccountMode.Enhanced,
      network: "mainnet",
    })
    mockExtractLnurlFee.mockReturnValue(5)
  })

  afterAll(() => {
    resetMeasurementContext()
  })

  it("reports a completed LNURL send as settled on the lnurl_pay rail", async () => {
    await sendTo("user@example.com", COMPLETED)

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_settled",
    ])
    expect(mockLogEvent).toHaveBeenLastCalledWith(
      "sc_payment_send_settled",
      expect.objectContaining({ rail: "lnurl_pay" }),
    )
  })

  it("reports nothing past initiated for a pending send, until the SDK settles it", async () => {
    const result = await sendTo("alice@blink.sv", PENDING)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])

    observe(COMPLETED)

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_settled",
      "sc_blink_payment_sent",
    ])
  })

  it("counts no Blink payment for a send to a Blink address that fails", async () => {
    await sendTo("alice@blink.sv", PENDING)
    observe(FAILED)

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_failed",
    ])
  })

  it("reports a found earlier attempt by its own status, not as settled", async () => {
    mockPrepareLnurl.mockResolvedValue(quote())
    mockExecuteLnurl.mockRejectedValue({ tag: "NetworkError" })
    mockFindLostSend.mockResolvedValue({
      status: "found",
      payment: { id: "p1", status: PENDING },
      failed: [],
    })
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w2", currency: WalletCurrency.Usd },
        unitOfAccountAmount: {
          amount: 150,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        },
      }),
    )
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")

    await detail.sendPaymentMutation({} as never)

    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
  })

  describe("a dollar send that threw after dispatch", () => {
    const usdDescriptor = { id: "w2", currency: WalletCurrency.Usd }
    const dollarDetail = () => {
      const detail = createSelfCustodialLnurlPaymentDetails(
        createParams({
          sendingWalletDescriptor: usdDescriptor,
          unitOfAccountAmount: {
            amount: 150,
            currency: WalletCurrency.Usd,
            currencyCode: WalletCurrency.Usd,
          },
        }),
      )
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      return detail
    }
    /** The wallet's record of a payment of the quoted invoice, as a lookup finds it. */
    const paidInvoice = (status: number, paymentHash = QUOTED_HASH) => ({
      status: "found",
      payment: {
        id: "p1",
        status,
        details: { tag: "Lightning", inner: { htlcDetails: { paymentHash } } },
      },
      failed: [],
    })
    const settledParams = () =>
      mockLogEvent.mock.calls.find(([name]) => name === "sc_payment_send_settled")?.[1]

    beforeEach(() => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockRejectedValue({ tag: "NetworkError" })
      mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [] })
    })

    it("counts the send once when a retry finds the payment it had lost", async () => {
      const detail = dollarDetail()

      const first = await detail.sendPaymentMutation({} as never)
      expect(first.status).toBe(PaymentSendResult.Failure)

      mockFindLostSend.mockResolvedValue(paidInvoice(COMPLETED))
      const retry = await detail.sendPaymentMutation({} as never)

      expect(retry.status).toBe(PaymentSendResult.Success)
      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_settled",
      ])
    })

    it("reports a found payment with the wallet it was sent from, not the rebuilt detail's", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)

      /** The user switches the send to the bitcoin wallet; the lost attempt carries over. */
      const rebuilt = detail.setSendingWalletDescriptor?.({
        id: "w1",
        currency: WalletCurrency.Btc,
      })
      if (!rebuilt?.canSendPayment) throw new Error("expected canSendPayment")
      mockFindLostSend.mockResolvedValue(paidInvoice(COMPLETED))
      await rebuilt.sendPaymentMutation({} as never)

      expect(settledParams()).toEqual(
        expect.objectContaining({ sending_wallet: WalletCurrency.Usd }),
      )
    })

    it("counts a retry that has to pay anew as a send of its own", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)

      mockExecuteLnurl.mockResolvedValue({ payment: { id: "p2", status: COMPLETED } })
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_initiated",
        "sc_payment_send_settled",
      ])
    })

    it("reports nothing past initiated while the payment may still turn up", async () => {
      await dollarDetail().sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
    })

    /** The lookup passes a failed payment over (it is not the send landing), so the
     *  retry sends anew; the attempt it ended still owes its failure. */
    it("reports a lost attempt as failed once its payment shows failed", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)

      const failedPayment = paidInvoice(FAILED).payment
      mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [failedPayment] })
      mockExecuteLnurl.mockResolvedValue({ payment: { id: "p2", status: COMPLETED } })
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_failed",
        "sc_payment_send_initiated",
        "sc_payment_send_settled",
      ])
      expect(
        mockLogEvent.mock.calls.find(([name]) => name === "sc_payment_send_failed")?.[1],
      ).toEqual(expect.objectContaining({ sending_wallet: WalletCurrency.Usd }))
    })

    /** The lookup hands back the payment that landed beside every failed one it read,
     *  so forgetting the lost attempts leaves none of them owing an outcome. */
    it("reports an older attempt's failure beside a newer one found completed", async () => {
      const OLDER_HASH = "b".repeat(64)
      const detail = dollarDetail()
      mockPrepareLnurl.mockResolvedValueOnce(quote(OLDER_HASH))
      await detail.sendPaymentMutation({} as never)
      await detail.sendPaymentMutation({} as never)

      mockFindLostSend.mockResolvedValue({
        ...paidInvoice(COMPLETED),
        failed: [{ ...paidInvoice(FAILED, OLDER_HASH).payment, id: "p0" }],
      })
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_initiated",
        "sc_payment_send_failed",
        "sc_payment_send_settled",
      ])
    })

    it("reports that failure once, however often the history shows it", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)
      const failedPayment = paidInvoice(FAILED).payment
      mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [failedPayment] })

      await detail.sendPaymentMutation({} as never)
      await detail.sendPaymentMutation({} as never)

      expect(
        loggedEvents().filter((name) => name === "sc_payment_send_failed"),
      ).toHaveLength(1)
    })

    it("reports nothing for a failed payment while the history cannot be read", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)

      mockFindLostSend.mockResolvedValue({
        status: "unreadable",
        error: new Error("down"),
      })
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
    })

    it("reports a quote that fails before anything is sent as failed", async () => {
      mockPrepareLnurl.mockRejectedValue({ tag: "InsufficientFunds" })

      await dollarDetail().sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_failed",
      ])
    })

    it("reports a found payment under the context the send began in, not a later one", async () => {
      const detail = dollarDetail()
      await detail.sendPaymentMutation({} as never)

      setMeasurementContext({
        accountId: "sc-2",
        mode: AccountMode.Enhanced,
        network: "mainnet",
      })
      mockFindLostSend.mockResolvedValue(paidInvoice(COMPLETED))
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
    })
  })

  describe("a send the SDK refused on the way in", () => {
    it.each([
      ["InsufficientFunds", "sc_insufficient_funds"],
      ["BelowMinimum", "sc_below_minimum"],
      ["InvalidInput", "sc_invalid_input"],
    ])(
      "reports %s as one failure, even though the attempt is kept to look for",
      async (tag, code) => {
        mockPrepareLnurl.mockResolvedValue(quote())
        mockExecuteLnurl.mockRejectedValue({ tag })
        mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [] })
        const detail = createSelfCustodialLnurlPaymentDetails(createParams())
        if (!detail.canSendPayment) throw new Error("expected canSendPayment")

        await detail.sendPaymentMutation({} as never)

        expect(loggedEvents()).toEqual([
          "sc_payment_send_initiated",
          "sc_payment_send_failed",
        ])
        expect(mockLogEvent).toHaveBeenLastCalledWith(
          "sc_payment_send_failed",
          expect.objectContaining({ error_code: code }),
        )
      },
    )

    it("does not report it again as settled if its invoice later turns up paid", async () => {
      mockPrepareLnurl.mockResolvedValue(quote())
      mockExecuteLnurl.mockRejectedValue({ tag: "InsufficientFunds" })
      const detail = createSelfCustodialLnurlPaymentDetails(createParams())
      if (!detail.canSendPayment) throw new Error("expected canSendPayment")
      await detail.sendPaymentMutation({} as never)

      mockFindLostSend.mockResolvedValue({
        status: "found",
        payment: {
          id: "p1",
          status: COMPLETED,
          details: {
            tag: "Lightning",
            inner: { htlcDetails: { paymentHash: QUOTED_HASH } },
          },
        },
        failed: [],
      })
      await detail.sendPaymentMutation({} as never)

      expect(loggedEvents()).toEqual([
        "sc_payment_send_initiated",
        "sc_payment_send_failed",
      ])
    })
  })
})

describe("createSelfCustodialLnurlPaymentDetails reporting a bitcoin send", () => {
  const lostResponse = { tag: "NetworkError" }
  const detailFor = (sats: number, key: string) => {
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({
        unitOfAccountAmount: {
          amount: sats,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
        idempotencyKeyRef: { current: key },
      }),
    )
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")
    return detail
  }
  const earlierPayment = (sats: number) => ({
    id: "p-earlier",
    status: 0,
    amount: BigInt(sats),
    timestamp: BigInt(1_700_000_000),
    details: {
      tag: "Lightning",
      inner: { htlcDetails: { paymentHash: QUOTED_HASH, preimage: "pre" } },
    },
  })

  beforeEach(() => {
    ;[mockPrepareLnurl, mockExecuteLnurl, mockFindLostSend].forEach((mock) =>
      mock.mockReset(),
    )
    mockPrepareLnurl.mockResolvedValue(quote())
  })

  it("reports a send whose answer came without a payment as sent", async () => {
    mockExecuteLnurl.mockResolvedValue({ successAction: undefined })

    const result = await detailFor(1500, "key-a").sendPaymentMutation({} as never)

    expect(result).toEqual({
      status: PaymentSendResult.Success,
      transaction: undefined,
      extraInfo: { preimage: undefined, successAction: undefined },
    })
  })

  it("reports an earlier attempt's payment for another amount as that payment", async () => {
    mockExecuteLnurl.mockRejectedValueOnce(lostResponse)
    await detailFor(1500, "key-a").sendPaymentMutation({} as never)

    mockFindLostSend.mockResolvedValue({
      status: "found",
      payment: earlierPayment(1500),
      failed: [],
    })
    const result = await detailFor(2500, "key-b").sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe("sc_earlier_payment_found")
    expect(result.extraInfo?.earlierPaymentId).toBe("p-earlier")
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
  })

  it("reports an earlier attempt's payment for the same amount as the send", async () => {
    mockExecuteLnurl.mockRejectedValueOnce(lostResponse)
    await detailFor(1500, "key-a").sendPaymentMutation({} as never)

    mockFindLostSend.mockResolvedValue({
      status: "found",
      payment: earlierPayment(1500),
      failed: [],
    })
    const result = await detailFor(1500, "key-b").sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo?.preimage).toBe("pre")
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
  })
})

describe("createSelfCustodialLnurlPaymentDetails send-all", () => {
  const FEES_INCLUDED = 1
  const balance = {
    amount: 100_000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  }

  beforeEach(() => {
    jest.clearAllMocks()
    convertMoneyAmount.mockImplementation((amount, target) => ({
      amount: amount.amount,
      currency: target,
      currencyCode: target,
    }))
    mockExtractLnurlFee.mockReturnValue(5)
    mockPrepareLnurl.mockResolvedValue(quote())
  })

  const feePolicyOf = async <T extends WalletCurrency>(detail: PaymentDetail<T>) => {
    if (!detail.canGetFee) throw new Error("expected canGetFee")
    await detail.getFee({} as never)
    return mockPrepareLnurl.mock.calls[mockPrepareLnurl.mock.calls.length - 1][1]
      .feePolicy
  }

  it("sends all from the Bitcoin wallet with the fee taken out", async () => {
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )

    expect(sendAll.canSendMax).toBe(true)
    expect(sendAll.isSendingMax).toBe(true)
    expect(sendAll.isFeeIncluded).toBe(true)
    expect(await feePolicyOf(sendAll)).toBe(FEES_INCLUDED)
  })

  it("sends a send-all with the fee taken out, not only quotes it", async () => {
    mockExecuteLnurl.mockResolvedValue({
      payment: { id: "p1", status: 0 /* PaymentStatus.Completed */ },
    })
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment) throw new Error("expected canSendPayment")

    await sendAll.sendPaymentMutation({} as never)

    expect(mockPrepareLnurl).toHaveBeenLastCalledWith(
      expect.any(Object),
      expect.objectContaining({ feePolicy: FEES_INCLUDED }),
    )
  })

  /** blink-wip#2048 SR2: the SDK prepares the send again, so what went out can differ from
   *  review's quote. Sent and the receipt read it from here. */
  it("hands back what a send-all sent, for Sent and the receipt", async () => {
    mockPrepareLnurl.mockResolvedValue({ ...quote(), feePolicy: FEES_INCLUDED })
    mockExecuteLnurl.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(99_000), fees: BigInt(1_000) },
    })
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment) throw new Error("expected canSendPayment")

    const result = await sendAll.sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo?.settled).toEqual({ amountSats: 99_000, feeSats: 1_000 })
  })

  it("leaves the receipt to review's quote when the SDK answered without a payment", async () => {
    mockPrepareLnurl.mockResolvedValue({ ...quote(), feePolicy: FEES_INCLUDED })
    mockExecuteLnurl.mockResolvedValue({})
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment) throw new Error("expected canSendPayment")

    const result = await sendAll.sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo?.settled).toBeUndefined()
  })

  /** The pay request's invoice goes out through the provider, whose fee is 0 on the
   *  payment until it names it, and what was taken for the fee never reaches the payee. */
  it("hands back the fee taken from the balance, while the SDK's is still 0", async () => {
    mockPrepareLnurl.mockResolvedValue({ ...quote(), feePolicy: FEES_INCLUDED })
    mockExecuteLnurl.mockResolvedValue({
      payment: { id: "p1", status: 1, amount: BigInt(99_000), fees: BigInt(0) },
    })
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment) throw new Error("expected canSendPayment")

    const result = await sendAll.sendPaymentMutation({} as never)

    expect(result.extraInfo?.settled).toEqual({ amountSats: 99_000, feeSats: 1_000 })
  })

  /** blink-wip#2048 SR3: the fee on top of the whole balance would spend more than it holds. */
  it("sends nothing, and quotes nothing, when the SDK did not take the fee out", async () => {
    mockPrepareLnurl.mockResolvedValue({ ...quote(), feePolicy: 0 /* FeesExcluded */ })
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment || !sendAll.canGetFee) throw new Error("expected a send")

    const fee = await sendAll.getFee({} as never)
    const result = await sendAll.sendPaymentMutation({} as never)

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  /** blink-wip#2048 E4: what arrives may move under 100 sats between review and send. */
  it.each([
    ["sends", 99, PaymentSendResult.Success],
    ["sends nothing", 100, PaymentSendResult.Failure],
  ])("%s when the fee moved by %i sats since review", async (_, moved, status) => {
    mockPrepareLnurl.mockResolvedValue({ ...quote(), feePolicy: FEES_INCLUDED })
    mockExecuteLnurl.mockResolvedValue({ payment: { id: "p1", status: 0 } })
    const sendAll = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )
    if (!sendAll.canSendPayment || !sendAll.canGetFee) throw new Error("expected a send")

    mockExtractLnurlFee.mockReturnValue(5)
    await sendAll.getFee({} as never)
    mockExtractLnurlFee.mockReturnValue(5 + moved)
    const result = await sendAll.sendPaymentMutation({} as never)

    expect(result.status).toBe(status)
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(
      status === PaymentSendResult.Success ? 1 : 0,
    )
  })

  it("puts the fee back on top once an amount is typed", async () => {
    const typed = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    ).setAmount!(balance)

    expect(typed.isSendingMax).toBe(false)
    expect(typed.isFeeIncluded).toBe(false)
    expect(await feePolicyOf(typed)).toBeUndefined()
  })

  it("leaves a plain Bitcoin amount's fee on top", async () => {
    const plain =
      createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(balance)

    expect(plain.isFeeIncluded).toBe(false)
    expect(await feePolicyOf(plain)).toBeUndefined()
  })

  it("drops the send-all on a wallet switch", async () => {
    const switched = createSelfCustodialLnurlPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    ).setSendingWalletDescriptor({ id: "w-other", currency: WalletCurrency.Btc })

    expect(switched.isSendingMax).toBe(false)
    expect(await feePolicyOf(switched)).toBeUndefined()
  })
})

/** blink-wip#2426: the Dollar wallet sends all of what it holds, the fee taken out.
 *  blink-wip#2503: any other dollar send delivers its whole amount, the fee on top. */
describe("createSelfCustodialLnurlPaymentDetails dollar send", () => {
  const FEES_INCLUDED = 1
  const usdWallet = { id: "w-usd", currency: WalletCurrency.Usd }
  /** $1.18 on screen, 1,179,711 USDB base units in the wallet. */
  const usdBalance = { amount: 118, currency: WalletCurrency.Usd, currencyCode: "USD" }
  const BALANCE_BASE_UNITS = BigInt(1_179_711)
  /** A cent is 17 sats at the display price. */
  const SATS_PER_CENT = 17
  /** The Lightning fee, which comes off what the conversion buys. */
  const ROUTING_SATS = 5

  const dollarDetail = () =>
    createSelfCustodialLnurlPaymentDetails(
      createParams({
        sendingWalletDescriptor: usdWallet,
        unitOfAccountAmount: usdBalance,
      }),
    )

  /** `amountSats` is what the conversion buys; what arrives is that less the routing. */
  const dollarQuote = (convertedSats: number) => ({
    ...quote(),
    amountSats: BigInt(convertedSats),
    feePolicy: FEES_INCLUDED,
  })

  beforeEach(() => {
    jest.clearAllMocks()
    convertMoneyAmount.mockImplementation((amount, target) => ({
      amount:
        amount.currency === WalletCurrency.Usd && target === WalletCurrency.Btc
          ? amount.amount * SATS_PER_CENT
          : amount.amount,
      currency: target,
      currencyCode: target,
    }))
    mockFetchUsdbBalance.mockResolvedValue(BALANCE_BASE_UNITS)
    mockExtractLnurlFee.mockReturnValue(ROUTING_SATS)
    mockPrepareLnurl.mockResolvedValue(dollarQuote(1_990))
    mockExecuteLnurl.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(1_990), fees: BigInt(3) },
    })
  })

  const sendAllDetail = () => dollarDetail().setAmount!(usdBalance, true)

  /** A typed amount asks for sats: the conversion buys what arrives and the fee. */
  const typedQuote = ({ usdbIn = 1_200_000, convertedSats = 2_012 } = {}) => ({
    ...quote(),
    amountSats: BigInt(118 * SATS_PER_CENT),
    conversionEstimate: { amountIn: BigInt(usdbIn), amountOut: BigInt(convertedSats) },
  })

  const preparedAmounts = () =>
    mockPrepareLnurl.mock.calls.map(([, options]) => options.amount)

  it("offers a send-all and takes the fee out of it only", () => {
    const detail = dollarDetail()

    expect(detail.canSendMax).toBe(true)
    expect(detail.isFeeIncluded).toBe(false)
    expect(detail.isSendingMax).toBe(false)
    expect(sendAllDetail().isFeeIncluded).toBe(true)
  })

  it("quotes and sends a send-all with the USDB the wallet holds, not the rounded balance", async () => {
    const sendAll = dollarDetail().setAmount!(usdBalance, true)
    if (!sendAll.canGetFee || !sendAll.canSendPayment) throw new Error("expected a send")

    await sendAll.getFee({} as never)
    await sendAll.sendPaymentMutation({} as never)

    expect(sendAll.isSendingMax).toBe(true)
    expect(mockFetchUsdbBalance).toHaveBeenCalledTimes(2)
    expect(preparedAmounts()).toEqual([BALANCE_BASE_UNITS, BALANCE_BASE_UNITS])
  })

  /** blink-wip#2503: $11.65 sent from $19.84 arrived as $11.60, the fee taken out. */
  it("asks for a typed amount in sats, with no token, no balance read and the fee on top", async () => {
    const typed = dollarDetail()
    if (!typed.canGetFee) throw new Error("expected canGetFee")

    await typed.getFee({} as never)

    expect(mockFetchUsdbBalance).not.toHaveBeenCalled()
    expect(preparedAmounts()).toEqual([BigInt(118 * SATS_PER_CENT)])
    expect(mockPrepareLnurl).toHaveBeenLastCalledWith(
      expect.any(Object),
      expect.objectContaining({
        feePolicy: undefined,
        tokenIdentifier: undefined,
        conversionOptions: expect.objectContaining({
          conversionType: { tag: "ToBitcoin" },
        }),
      }),
    )
  })

  /** $1.20 of USDB is 2,040 sats; the conversion buys 2,012 of them for the payment. */
  it("quotes a typed amount's fee as what the conversion takes and the routing", async () => {
    mockPrepareLnurl.mockResolvedValue(typedQuote())
    const typed = dollarDetail()
    if (!typed.canGetFee) throw new Error("expected canGetFee")

    const fee = await typed.getFee({} as never)

    expect(fee.amount?.amount).toBe(120 * SATS_PER_CENT - 2_012 + ROUTING_SATS)
  })

  /** blink-wip#2503, ruled 2026-12-08: what arrives is the amount asked for, so a price
   *  that moved shows in the USDB the send spends. Within a cent it goes out. */
  it("sends a typed amount whose USDB moved by a cent since review", async () => {
    mockPrepareLnurl.mockResolvedValue(typedQuote())
    const typed = dollarDetail()
    if (!typed.canGetFee || !typed.canSendPayment) throw new Error("expected a send")
    await typed.getFee({} as never)
    mockPrepareLnurl.mockResolvedValue(typedQuote({ usdbIn: 1_210_000 }))

    const result = await typed.sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(mockExecuteLnurl).toHaveBeenCalledTimes(1)
  })

  it("says the price moved when a typed amount would spend over a cent more", async () => {
    mockPrepareLnurl.mockResolvedValue(typedQuote())
    const typed = dollarDetail()
    if (!typed.canGetFee || !typed.canSendPayment) throw new Error("expected a send")
    await typed.getFee({} as never)
    mockPrepareLnurl.mockResolvedValue(
      typedQuote({ usdbIn: 1_300_000, convertedSats: 2_100 }),
    )

    const result = await typed.sendPaymentMutation({} as never)

    expect(result.errors?.[0]?.message).toBe("sc_quote_moved")
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  /** A typed amount that would leave dollar dust converts the whole balance: review
   *  warns, as it does for an invoice. */
  it("tells review when the conversion takes the whole balance to leave no dust", async () => {
    mockPrepareLnurl.mockResolvedValue({
      ...typedQuote(),
      conversionEstimate: {
        amountIn: BigInt(1_200_000),
        amountOut: BigInt(2_012),
        amountAdjustment: "IncreasedToAvoidDust",
      },
    })
    const typed = dollarDetail()
    if (!typed.canGetFee) throw new Error("expected canGetFee")

    const fee = await typed.getFee({} as never)

    expect(fee).toEqual(
      expect.objectContaining({ amountAdjustment: "increased_to_avoid_dust" }),
    )
  })

  it("asks for the sats a pay request fixes", async () => {
    const fixed = createSelfCustodialLnurlPaymentDetails(
      createParams({
        sendingWalletDescriptor: usdWallet,
        lnurlParams: baseLnurlParams({ min: 1_500 as Satoshis, max: 1_500 as Satoshis }),
        unitOfAccountAmount: {
          amount: 1_500,
          currency: WalletCurrency.Btc,
          currencyCode: "BTC",
        },
      }),
    )
    if (!fixed.canGetFee) throw new Error("expected canGetFee")

    await fixed.getFee({} as never)

    expect(preparedAmounts()).toEqual([BigInt(1_500)])
  })

  /** Seen on mainnet ($20, 2026-12-03): review quoted 74 sats, the send took 171. The
   *  Lightning fee comes off what the conversion buys, so it is part of the fee. */
  it("quotes a send-all's fee as all of the amount that does not arrive, the routing included", async () => {
    const detail = sendAllDetail()
    if (!detail.canGetFee) throw new Error("expected canGetFee")
    mockPrepareLnurl.mockResolvedValue(dollarQuote(1_990))

    const fee = await detail.getFee({} as never)

    expect(fee.amount?.amount).toBe(118 * SATS_PER_CENT - (1_990 - ROUTING_SATS))
  })

  it("sends nothing when a routing fee that moved takes more than a cent off what arrives", async () => {
    const detail = sendAllDetail()
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")
    await detail.getFee({} as never)
    mockExtractLnurlFee.mockReturnValue(ROUTING_SATS + SATS_PER_CENT + 1)

    const result = await detail.sendPaymentMutation({} as never)

    expect(result.errors?.[0]?.message).toBe("sc_quote_moved")
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  it.each([
    ["sends", 1_990 - SATS_PER_CENT, PaymentSendResult.Success],
    ["sends nothing", 1_990 - SATS_PER_CENT - 1, PaymentSendResult.Failure],
  ])(
    "%s a send-all when what arrives moved by a cent, or a cent and a sat, since review",
    async (_, sendArriving, status) => {
      const detail = sendAllDetail()
      if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")
      await detail.getFee({} as never)
      mockPrepareLnurl.mockResolvedValue(dollarQuote(sendArriving))

      const result = await detail.sendPaymentMutation({} as never)

      expect(result.status).toBe(status)
      expect(mockExecuteLnurl).toHaveBeenCalledTimes(
        status === PaymentSendResult.Success ? 1 : 0,
      )
    },
  )

  it("says the price moved when what a send-all delivers moved by more than a cent", async () => {
    const detail = sendAllDetail()
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")
    await detail.getFee({} as never)
    mockPrepareLnurl.mockResolvedValue(dollarQuote(1_990 - SATS_PER_CENT - 1))

    const result = await detail.sendPaymentMutation({} as never)

    expect(result.errors?.[0]?.message).toBe("sc_quote_moved")
  })

  it("hands back what a send-all delivered, and as its fee all that was spent and did not arrive", async () => {
    const detail = sendAllDetail()
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")

    const result = await detail.sendPaymentMutation({} as never)

    expect(result.extraInfo?.settled).toEqual({
      amountSats: 1_990,
      feeSats: 118 * SATS_PER_CENT - 1_990,
    })
  })

  /** blink-wip#2426: the balance moved between review and the slide (money arrived), so
   *  the send-all would spend other USDB than review showed. */
  it("sends nothing when the USDB a send-all would spend moved since review", async () => {
    const sendAll = dollarDetail().setAmount!(usdBalance, true)
    if (!sendAll.canGetFee || !sendAll.canSendPayment) throw new Error("expected a send")
    await sendAll.getFee({} as never)
    mockFetchUsdbBalance.mockResolvedValue(BALANCE_BASE_UNITS + BigInt(500_000))

    const result = await sendAll.sendPaymentMutation({} as never)

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe("sc_balance_moved")
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  /** A conversion the SDK quoted without an estimate is not the send asked for. */
  it("quotes and sends nothing for a conversion quoted without an estimate", async () => {
    mockPrepareLnurl.mockResolvedValue({
      ...dollarQuote(1_990),
      conversionEstimate: undefined,
    })
    const detail = dollarDetail()
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")

    const fee = await detail.getFee({} as never)
    const result = await detail.sendPaymentMutation({} as never)

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  /** blink-wip#2426: with no display price (sats-only mode) the send can't be held to a
   *  cent, with the converter the app uses then: nothing is quoted or sent. */
  it("quotes nothing and sends nothing without a display price", async () => {
    const satsOnly = createPriceConverters(satsOnlyPriceOfCurrencyInCurrency, "SAT")
    const detail = createSelfCustodialLnurlPaymentDetails(
      createParams({
        sendingWalletDescriptor: usdWallet,
        unitOfAccountAmount: usdBalance,
        convertMoneyAmount: satsOnly.convertMoneyAmount,
      }),
    )
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")

    const fee = await detail.getFee({} as never)
    const result = await detail.sendPaymentMutation({} as never)

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockExecuteLnurl).not.toHaveBeenCalled()
  })

  it("drops the send-all once switched back from dollars", async () => {
    const switched = dollarDetail().setAmount!(
      usdBalance,
      true,
    ).setSendingWalletDescriptor({ id: "w1", currency: WalletCurrency.Btc })

    expect(switched.isSendingMax).toBe(false)
    expect(switched.isFeeIncluded).toBe(false)
  })
})

/** blink-wip#2426 R6: a dollar send whose dollars were converted and then not paid. */
describe("createSelfCustodialLnurlPaymentDetails dollar send that converted and did not pay", () => {
  const ATTEMPT_INVOICE = "lnbc1attempt"
  const usdDetail = (currency: WalletCurrency = WalletCurrency.Usd) =>
    createSelfCustodialLnurlPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: `w-${currency}`, currency },
        unitOfAccountAmount: { amount: 100, currency, currencyCode: currency },
      }),
    )
  const send = async (currency: WalletCurrency = WalletCurrency.Usd) => {
    const detail = usdDetail(currency)
    if (!detail.canSendPayment) throw new Error("expected canSendPayment")
    return detail.sendPaymentMutation({} as never)
  }
  const quoteWithInvoice = () => ({
    ...quote(),
    invoiceDetails: { paymentHash: QUOTED_HASH, invoice: { bolt11: ATTEMPT_INVOICE } },
    amountSats: BigInt(95),
  })

  beforeEach(() => {
    jest.clearAllMocks()
    convertMoneyAmount.mockImplementation((amount, target) => ({
      amount: amount.amount,
      currency: target,
      currencyCode: target,
    }))
    mockPrepareLnurl.mockResolvedValue(quoteWithInvoice())
    mockExecuteLnurl.mockRejectedValue({ tag: "NetworkError" })
    mockFindLostSend.mockResolvedValue({ status: "not-found", failed: [] })
    mockHasConversionLeftUnpaid.mockResolvedValue(true)
  })

  it("says the dollars are now bitcoin, looking up the invoice this attempt paid", async () => {
    const dispatchedAtMs = 1_700_000_000_500
    jest.spyOn(Date, "now").mockReturnValue(dispatchedAtMs)

    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe("sc_converted_not_sent")
    expect(mockHasConversionLeftUnpaid).toHaveBeenCalledWith(expect.anything(), {
      paymentRequest: ATTEMPT_INVOICE,
      dispatchedAtMs,
    })
    jest.restoreAllMocks()
  })

  /** Paying an invoice already paid: the wallet answers with the earlier payment of it. */
  it("says so when what the wallet answers with is an earlier payment of the invoice", async () => {
    mockFindLostSend.mockResolvedValue({
      status: "found",
      payment: {
        id: "earlier",
        status: 0,
        timestamp: BigInt(1747691078),
        details: {
          tag: "Lightning",
          inner: { htlcDetails: { paymentHash: QUOTED_HASH } },
        },
      },
      failed: [],
    })

    const result = await send()

    expect(result.errors?.[0]?.message).toBe("sc_converted_not_sent")
  })

  it("keeps a bitcoin send's failure as it was, with nothing to look up", async () => {
    await send(WalletCurrency.Btc)

    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })

  it("looks nothing up for an attempt that never got an invoice", async () => {
    mockPrepareLnurl.mockRejectedValue(new Error("pay request unreachable"))

    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })

  /** blink-mobile#4476 review: a retry whose earlier attempt converted and did not pay is
   *  stopped at the slide, after its invoice came: it never went out, so the price sheet
   *  shows, not the earlier attempt's conversion. */
  it("looks nothing up for an attempt stopped at the slide, after its invoice", async () => {
    mockFetchUsdbBalance.mockResolvedValue(BigInt(1_000_000))
    const detail = usdDetail().setAmount!(
      { amount: 100, currency: WalletCurrency.Usd, currencyCode: "USD" },
      true,
    )
    if (!detail.canGetFee || !detail.canSendPayment) throw new Error("expected a send")
    await detail.getFee({} as never)
    mockPrepareLnurl.mockResolvedValue({ ...quoteWithInvoice(), amountSats: BigInt(80) })

    const result = await detail.sendPaymentMutation({} as never)

    expect(mockExecuteLnurl).not.toHaveBeenCalled()
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
    expect(result.errors?.[0]?.message).toBe("sc_quote_moved")
  })
})
