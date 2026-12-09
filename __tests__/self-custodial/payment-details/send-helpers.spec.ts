/* eslint-disable camelcase */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck — GetFee<T> type expects GQL fee probe params that self-custodial doesn't use
import { it } from "@jest/globals"

import { PaymentSendResult, WalletCurrency } from "@app/graphql/generated"

import {
  assertSendAllQuoteHolds,
  createGetFee,
  createGetFeeOnchain,
  createSendMutation,
  createSendMutationOnchain,
  withUnpaidConversion,
} from "@app/self-custodial/payment-details/send-helpers"
import {
  findLostSend,
  findPaymentUnderKey,
} from "@app/self-custodial/payment-details/lost-send"
import {
  measureObservedPayment,
  resetMeasuredOnceKeys,
  resetMeasurementContext,
  resetSettlementTracking,
  setMeasurementContext,
} from "@app/self-custodial/measurement"
import { scopeLostAttemptsTo } from "@app/self-custodial/payment-details/lost-attempts"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"
import { AccountMode } from "@app/types/account"
import { ConvertAmountAdjustment } from "@app/types/payment"

const mockPrepareSendPayment = jest.fn()
const mockHasConversionLeftUnpaid = jest.fn()
const mockIsStableBalanceActive = jest.fn()

/** Whether a dollar send converted without paying is the bridge's to read, with its own
 *  spec; here only what is done with its answer. */
jest.mock("@app/self-custodial/payment-details/unpaid-conversion", () => ({
  hasConversionLeftUnpaid: (...args: unknown[]) => mockHasConversionLeftUnpaid(...args),
}))
jest.mock("@app/self-custodial/bridge/stable-balance", () => ({
  isStableBalanceActive: (...args: unknown[]) => mockIsStableBalanceActive(...args),
}))

const telemetry = { rail: "bolt11", sendingWallet: WalletCurrency.Btc }
const telemetryOnchain = { rail: "onchain", sendingWallet: WalletCurrency.Btc }
const mockSendPayment = jest.fn()

jest.mock("@app/self-custodial/analytics-identity", () => ({
  /** The identity owner's own spec covers when delivery is safe; here it is in place. */
  isEnhancedIdentityApplied: () => true,
  onEnhancedIdentityApplied: () => () => undefined,
}))

jest.mock("@breeztech/breez-sdk-spark-react-native", () => {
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
  return {
    AmountAdjustmentReason: {
      FlooredToMinLimit: "FlooredToMinLimit",
      IncreasedToAvoidDust: "IncreasedToAvoidDust",
    },
    BitcoinNetwork: { Bitcoin: 0, Regtest: 4 },
    FeePolicy: { FeesExcluded: 0, FeesIncluded: 1 },
    InputType_Tags: { SparkAddress: "SparkAddress" },
    Network: { Mainnet: 0, Regtest: 1 },
    SendPaymentMethod_Tags: {
      BitcoinAddress: "BitcoinAddress",
      Bolt11Invoice: "Bolt11Invoice",
      SparkAddress: "SparkAddress",
      SparkInvoice: "SparkInvoice",
    },
    OnchainConfirmationSpeed: { Fast: 0, Medium: 1, Slow: 2 },
    PaymentStatus: { Completed: 0, Pending: 1, Failed: 2 },
    SyncWalletRequest: { create: (request: unknown) => request },
    GetPaymentRequest: { create: (request: unknown) => request },
    PaymentType: { Send: 0, Receive: 1 },
    Seed: { Mnemonic: jest.fn().mockImplementation((args: unknown) => args) },
    StableBalanceActiveLabel: {
      Set: jest.fn().mockImplementation((args: unknown) => ({ tag: "Set", inner: args })),
    },
    SendPaymentOptions: {
      BitcoinAddress: jest.fn().mockImplementation((args: unknown) => args),
      Bolt11Invoice: jest.fn().mockImplementation((args: unknown) => args),
    },
    connect: jest.fn(),
    defaultConfig: jest.fn().mockReturnValue({}),
    initLogging: jest.fn(),
    PaymentRequest: {
      Input: jest.fn().mockImplementation((inner: unknown) => ({ tag: "Input", inner })),
    },
    PrepareSendPaymentRequest: {
      create: jest.fn((args: Record<string, unknown>) => args),
    },
    SendPaymentRequest: {
      create: jest.fn((args: Record<string, unknown>) => args),
    },
    SdkError: {
      instanceOf: (obj: unknown) =>
        typeof obj === "object" &&
        obj !== null &&
        "tag" in obj &&
        Object.values(tags).includes((obj as { tag: string }).tag),
    },
    SdkError_Tags: tags,
  }
})

jest.mock("@app/screens/send-bitcoin-screen/fee-tier-selector", () => ({
  FeeTierOption: { Fast: "fast", Medium: "medium", Slow: "slow" },
}))

const mockLogEvent = jest.fn()
jest.mock("@react-native-firebase/analytics", () => () => ({
  logEvent: (...args: unknown[]) => mockLogEvent(...args),
}))

const mockRecordError = jest.fn()
jest.mock("@react-native-firebase/crashlytics", () => () => ({
  recordError: (...args: unknown[]) => mockRecordError(...args),
  log: jest.fn(),
}))

const mockListPayments = jest.fn()
const mockSyncWallet = jest.fn()
const mockGetPayment = jest.fn()

const mockSdk = {
  prepareSendPayment: (...args: unknown[]) => mockPrepareSendPayment(...args),
  sendPayment: (...args: unknown[]) => mockSendPayment(...args),
  listPayments: (...args: unknown[]) => mockListPayments(...args),
  syncWallet: (...args: unknown[]) => mockSyncWallet(...args),
  getPayment: (...args: unknown[]) => mockGetPayment(...args),
} as never

const sdkError = (tag: string, inner?: readonly [string]) => ({ tag, inner })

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

describe("createGetFee", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("returns the Spark transfer fee in sats when both routes are available", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: {
          lightningFeeSats: BigInt(10),
          sparkTransferFeeSats: BigInt(5),
        },
      },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amount?.amount).toBe(5)
    expect(result.amount?.currency).toBe(WalletCurrency.Btc)
  })

  it("falls back to the Lightning fee when there is no Spark route", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: {
          lightningFeeSats: BigInt(10),
          sparkTransferFeeSats: undefined,
        },
      },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amount?.amount).toBe(10)
  })

  it("reports zero fee for Spark-address sends (no user-visible fee)", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: { tag: "SparkAddress", inner: {} },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "sp1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amount?.amount).toBe(0)
  })

  it("returns undefined amount when prepare fails", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("fail"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amount).toBeUndefined()
  })

  // A failed quote used to return a bare `{ amount: undefined }`, so the confirmation
  // screen could only show its generic "unable to calculate fee" dead end. The classified
  // code lets it name the cause — most often a full-balance send the user can just lower.
  it("classifies a thrown SdkError(InsufficientFunds) into the errors array", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amount).toBeUndefined()
    expect(result.errors).toEqual([
      {
        __typename: "GraphQLApplicationError",
        message: SelfCustodialErrorCode.InsufficientFunds,
      },
    ])
  })

  it("classifies a thrown SdkError(NetworkError) into the errors array", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("NetworkError"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.NetworkError)
  })

  it("falls back to the Generic code for a non-SdkError throw", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("fail"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.Generic)
  })

  // `use-fee` only reports thrown errors, and this never throws — so without reporting
  // here the failure is invisible in Crashlytics.
  it("records an unexplained fee failure to crashlytics", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("prepare refused"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    await getFee()

    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "prepare refused" }),
    )
  })

  // The SDK adds the fee on top of the amount, so sending the full balance is the common
  // way to fail a quote. The user lowers the amount and succeeds — not a defect, and it
  // would otherwise fire a non-fatal per attempt, per user, on a flow that works.
  it("keeps an InsufficientFunds quote failure a breadcrumb, not a non-fatal", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.InsufficientFunds)
    expect(mockRecordError).not.toHaveBeenCalled()
  })

  it("keeps a BelowMinimum quote failure a breadcrumb, not a non-fatal", async () => {
    mockPrepareSendPayment.mockRejectedValue(
      sdkError("Generic", ["amount below minimum"]),
    )

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.BelowMinimum)
    expect(mockRecordError).not.toHaveBeenCalled()
  })

  it("still records an InvalidInput quote failure — it can mean our own bug", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InvalidInput"))

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.InvalidInput)
    expect(mockRecordError).toHaveBeenCalled()
  })

  it("records non-Error throws as a scoped Error so Sentry never gets a bare string", async () => {
    mockPrepareSendPayment.mockRejectedValue("network blip")

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    await getFee()

    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          "Self-custodial Lightning fee failed: network blip",
        ),
      }),
    )
  })

  it("leaves errors unset on a successful quote", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { sparkTransferFeeSats: BigInt(3), lightningFeeSats: BigInt(21) },
      },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.errors).toBeUndefined()
    expect(mockRecordError).not.toHaveBeenCalled()
  })

  it("threads the SDK dust adjustment through to amountAdjustment", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { lightningFeeSats: BigInt(10), sparkTransferFeeSats: BigInt(5) },
      },
      conversionEstimate: { amountAdjustment: "IncreasedToAvoidDust" },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amountAdjustment).toBe(ConvertAmountAdjustment.IncreasedToAvoidDust)
  })

  it("leaves amountAdjustment undefined when the SDK reports no conversion estimate", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { lightningFeeSats: BigInt(10), sparkTransferFeeSats: BigInt(5) },
      },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
    })
    const result = await getFee()

    expect(result.amountAdjustment).toBeUndefined()
  })

  it("forwards amount and tokenIdentifier on the prepare call", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: BigInt(1000),
      tokenIdentifier: "usdb-token-id",
    })
    await getFee()

    expect(mockPrepareSendPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: BigInt(1000),
        tokenIdentifier: "usdb-token-id",
      }),
    )
  })

  it("forwards conversionOptions on the prepare call (USDB→BTC Lightning)", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })
    const conversionOptions = {
      conversionType: { tag: "ToBitcoin", inner: { fromTokenIdentifier: "usdb" } },
      maxSlippageBps: undefined,
      completionTimeoutSecs: undefined,
    } as never

    const getFee = createGetFee({
      sdk: mockSdk,
      paymentRequest: "lnbc1...",
      amount: undefined,
      conversionOptions,
    })
    await getFee()

    expect(mockPrepareSendPayment).toHaveBeenCalledWith(
      expect.objectContaining({ conversionOptions }),
    )
  })
})

describe("createGetFeeOnchain", () => {
  const onchainPrepared = {
    paymentMethod: {
      tag: "BitcoinAddress",
      inner: {
        feeQuote: {
          speedFast: { userFeeSat: BigInt(500), l1BroadcastFeeSat: BigInt(300) },
          speedMedium: { userFeeSat: BigInt(250), l1BroadcastFeeSat: BigInt(150) },
          speedSlow: { userFeeSat: BigInt(100), l1BroadcastFeeSat: BigInt(60) },
        },
      },
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("returns the Medium tier total for medium tier requests", async () => {
    mockPrepareSendPayment.mockResolvedValue(onchainPrepared)

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "medium",
    )
    const result = await getFee()

    expect(result.amount?.amount).toBe(400)
    expect(result.amount?.currency).toBe(WalletCurrency.Btc)
  })

  it("returns the Fast tier total for fast tier requests", async () => {
    mockPrepareSendPayment.mockResolvedValue(onchainPrepared)

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "fast",
    )
    const result = await getFee()

    expect(result.amount?.amount).toBe(800)
  })

  it("returns undefined amount when extractOnchainFees returns null (regression)", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      amount: BigInt(50000),
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "lnbc1...", amount: BigInt(50000) },
      "medium",
    )
    const result = await getFee()

    expect(result.amount).toBeUndefined()
  })

  // Nothing throws on this path, so it produced no error code and no crash report at all.
  it("reports the Generic code when extractOnchainFees returns null", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      amount: BigInt(50000),
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "lnbc1...", amount: BigInt(50000) },
      "medium",
    )
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.Generic)
    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("no BitcoinAddress fee quote"),
      }),
    )
  })

  it("returns undefined amount when prepare fails", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("fail"))

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "fast",
    )
    const result = await getFee()

    expect(result.amount).toBeUndefined()
  })

  it("classifies a thrown SdkError(InsufficientFunds) into the errors array", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "fast",
    )
    const result = await getFee()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.InsufficientFunds)
  })

  it("records onchain fee failures to crashlytics with a scoped Error", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("prepare refused"))

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "fast",
    )
    await getFee()

    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "prepare refused" }),
    )
  })

  it("leaves errors unset on a successful quote", async () => {
    mockPrepareSendPayment.mockResolvedValue(onchainPrepared)

    const getFee = createGetFeeOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "medium",
    )
    const result = await getFee()

    expect(result.errors).toBeUndefined()
    expect(mockRecordError).not.toHaveBeenCalled()
  })
})

describe("createSendMutation", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("returns success on a successful send", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Success)
  })

  it("classifies a thrown SdkError(InsufficientFunds) into the InsufficientFunds code", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.InsufficientFunds)
  })

  it("classifies a wrapped Generic('insufficient funds') as InsufficientFunds", async () => {
    mockPrepareSendPayment.mockRejectedValue(
      sdkError("Generic", [
        "Wallet: Service error: token output service error: insufficient funds",
      ]),
    )

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    const result = await send()

    expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.InsufficientFunds)
  })

  it("classifies a non-SdkError thrown value as Generic", async () => {
    mockPrepareSendPayment.mockRejectedValue(new Error("boom"))

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.Generic)
  })

  it("records send failures to crashlytics with a scoped Error (regression)", async () => {
    mockRecordError.mockClear()
    mockPrepareSendPayment.mockRejectedValue(new Error("payment refused"))

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    await send()

    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "payment refused" }),
    )
  })

  it("records non-Error throws as a scoped Error so Sentry never gets a bare string", async () => {
    mockRecordError.mockClear()
    mockPrepareSendPayment.mockRejectedValue("network blip")

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
      },
      { telemetry },
    )
    await send()

    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          "Self-custodial Lightning send failed: network blip",
        ),
      }),
    )
  })

  it("forwards tokenIdentifier on the prepare call", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: BigInt(1500),
        tokenIdentifier: "usdb-token-id",
      },
      { telemetry },
    )
    await send()

    expect(mockPrepareSendPayment).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIdentifier: "usdb-token-id" }),
    )
  })

  it("forwards conversionOptions on the prepare call (USDB→BTC Lightning)", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })
    const conversionOptions = {
      conversionType: { tag: "ToBitcoin", inner: { fromTokenIdentifier: "usdb" } },
      maxSlippageBps: undefined,
      completionTimeoutSecs: undefined,
    } as never

    const send = createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1...",
        amount: undefined,
        conversionOptions,
      },
      { telemetry },
    )
    await send()

    expect(mockPrepareSendPayment).toHaveBeenCalledWith(
      expect.objectContaining({ conversionOptions }),
    )
  })
})

describe("createSendMutationOnchain", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("forwards the medium tier confirmation speed to executeSend", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: { tag: "BitcoinAddress", inner: {} },
    })
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })

    const send = createSendMutationOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "medium",
      { telemetry: telemetryOnchain },
    )
    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(mockSendPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ confirmationSpeed: 1 }),
      }),
    )
  })

  it("classifies thrown SdkError errors via classifySdkError", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("NetworkError"))

    const send = createSendMutationOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "fast",
      { telemetry: telemetryOnchain },
    )
    const result = await send()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0].message).toBe(SelfCustodialErrorCode.NetworkError)
  })
})

describe("findLostSend", () => {
  const COMPLETED = 0
  const PENDING = 1
  const FAILED = 2
  const STARTED_AT_MS = 1_747_691_078_000
  const PAGE_SIZE = 50

  /** A sent payment the wallet has described, as any it has caught up with. */
  const sent = (id: string, status: number, to = "friend") => ({
    id,
    status,
    to,
    details: { tag: "Lightning" },
  })
  /** A sent payment the wallet has not described yet: nothing to match on. */
  const undescribed = (id: string, status: number) => ({ id, status, details: undefined })
  const toFriend = (payment: { to?: string }) => payment.to === "friend"
  /** A page the wallet filled to the brim, none of it the payment looked for. */
  const fullPageOfOthers = () =>
    Array.from({ length: PAGE_SIZE }, (_, i) => sent(`other-${i}`, COMPLETED, "someone"))

  /** Answers the wallet's listing once per call, in order. */
  const walletAnswers = (...pages: Array<Array<ReturnType<typeof sent>>>) => {
    pages.forEach((payments) => mockListPayments.mockResolvedValueOnce({ payments }))
  }

  /** A wallet of its own per test. The bridge keeps one sync in flight per wallet, so a
   *  sync a test leaves pending must not be handed to the next one. */
  let lookupSdk = mockSdk
  const lookup = () =>
    findLostSend({
      sdk: lookupSdk,
      startedAtMs: STARTED_AT_MS,
      walletClockSec: STARTED_AT_MS / 1000,
      matches: toFriend,
    })

  /** Runs the lookup to its end, releasing each wait between looks. */
  const settle = async <T>(pending: Promise<T>): Promise<T> => {
    for (let i = 0; i < 3; i += 1) {
      await Promise.resolve()
      await jest.advanceTimersByTimeAsync(2000)
    }
    return pending
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockSyncWallet.mockResolvedValue(undefined)
    lookupSdk = {
      listPayments: (...args: unknown[]) => mockListPayments(...args),
      syncWallet: (...args: unknown[]) => mockSyncWallet(...args),
    } as never
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** The caller matches by payment hash, so the window only bounds the work: it opens
   *  a day before the attempt's own clock, because the wallet stamps a payment with the
   *  server's clock and a phone's can be set well ahead of it. Only what was sent from
   *  this wallet is asked for. */
  /** A phone clock days ahead puts the attempt's own time after the payment's, which
   *  the wallet stamps by the server's clock: the wallet's newest send then, stamped the
   *  same way, still reaches it. */
  it("reaches back from the wallet's own clock when it is earlier than the phone's", async () => {
    walletAnswers([sent("p1", COMPLETED)])
    const twoDaysEarlier = STARTED_AT_MS / 1000 - 2 * 24 * 60 * 60

    await settle(
      findLostSend({
        sdk: mockSdk,
        startedAtMs: STARTED_AT_MS,
        walletClockSec: twoDaysEarlier,
        matches: toFriend,
      }),
    )

    expect(mockListPayments).toHaveBeenCalledWith(
      expect.objectContaining({ fromTimestamp: BigInt(twoDaysEarlier - 24 * 60 * 60) }),
    )
  })

  /** A phone clock behind the server's: its own time is the earlier, and is used. */
  it("reaches back from the phone's clock when it is the earlier", async () => {
    walletAnswers([sent("p1", COMPLETED)])

    await settle(
      findLostSend({
        sdk: mockSdk,
        startedAtMs: STARTED_AT_MS,
        walletClockSec: STARTED_AT_MS / 1000 + 2 * 24 * 60 * 60,
        matches: toFriend,
      }),
    )

    expect(mockListPayments).toHaveBeenCalledWith(
      expect.objectContaining({ fromTimestamp: BigInt(1_747_691_078 - 24 * 60 * 60) }),
    )
  })

  it("reads the whole history when the wallet held no send to go by", async () => {
    walletAnswers([sent("p1", COMPLETED)])

    await settle(
      findLostSend({
        sdk: mockSdk,
        startedAtMs: STARTED_AT_MS,
        walletClockSec: 0,
        matches: toFriend,
      }),
    )

    expect(mockListPayments).toHaveBeenCalledWith(
      expect.objectContaining({ fromTimestamp: BigInt(0) }),
    )
  })

  it("asks for outgoing payments from a day before the attempt", async () => {
    walletAnswers([sent("p1", COMPLETED)])

    await settle(lookup())

    expect(mockListPayments).toHaveBeenCalledWith(
      expect.objectContaining({
        typeFilter: [0],
        fromTimestamp: BigInt(1_747_691_078 - 24 * 60 * 60),
        offset: 0,
        limit: PAGE_SIZE,
        sortAscending: false,
      }),
    )
  })

  /** The history is local, and a send that threw reaches it only once the wallet has
   *  caught up with the server, so every look asks it to first. */
  it("has the wallet catch up with the server before every look", async () => {
    walletAnswers([], [], [])

    await settle(lookup())

    expect(mockSyncWallet).toHaveBeenCalledTimes(3)
    expect(mockSyncWallet.mock.invocationCallOrder[0]).toBeLessThan(
      mockListPayments.mock.invocationCallOrder[0],
    )
  })

  it("returns the completed payment to the destination on the first look", async () => {
    walletAnswers([sent("other", COMPLETED, "someone-else"), sent("p1", COMPLETED)])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "found", payment: sent("p1", COMPLETED), failed: [] })
    expect(mockListPayments).toHaveBeenCalledTimes(1)
  })

  it("returns a pending payment when that is all the wallet shows", async () => {
    walletAnswers([sent("p1", PENDING)])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "found", payment: sent("p1", PENDING), failed: [] })
  })

  it("prefers a completed payment over a pending one for the same attempt", async () => {
    walletAnswers([sent("in-flight", PENDING), sent("done", COMPLETED)])

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "done" } })
  })

  /** A failed payment is not the attempt landing; it is exactly what makes a retry safe. */
  it("passes a failed payment back beside the one that landed", async () => {
    walletAnswers([sent("p1", FAILED), sent("p2", COMPLETED)])

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p2" } })
    expect(found).toMatchObject({ failed: [{ id: "p1" }] })
  })

  it("passes over a failed payment", async () => {
    walletAnswers([sent("p1", FAILED)], [sent("p1", FAILED)], [sent("p1", FAILED)])

    const found = await settle(lookup())

    /** Not the attempt landing, so still safe to send again; passed back so telemetry
     *  can close the attempt it ended. */
    expect(found).toEqual({ status: "not-found", failed: [sent("p1", FAILED)] })
  })

  /** A busy wallet fills the first page with later sends; the payment is on the next. */
  it("turns the page when the wallet fills one, and stops at a short one", async () => {
    walletAnswers(fullPageOfOthers(), [
      sent("other-x", COMPLETED, "someone"),
      sent("p1", PENDING),
    ])

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
    expect(mockListPayments).toHaveBeenCalledTimes(2)
    expect(mockListPayments).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: PAGE_SIZE, limit: PAGE_SIZE }),
    )
  })

  /** An older attempt's failed payment can sit a page below the one that landed, and
   *  that attempt reports its end only once it is seen. */
  it("reads past a completed match to the failed ones on later pages", async () => {
    walletAnswers(
      [...fullPageOfOthers().slice(1), sent("p2", COMPLETED)],
      [sent("p1", FAILED)],
    )

    const found = await settle(lookup())

    expect(found).toMatchObject({
      status: "found",
      payment: { id: "p2" },
      failed: [{ id: "p1" }],
    })
    expect(mockListPayments).toHaveBeenCalledTimes(2)
  })

  /** Pages that never run short leave the later ones unread, but not the match. */
  it("keeps a completed match when twenty full pages have no end", async () => {
    mockListPayments.mockResolvedValueOnce({
      payments: [...fullPageOfOthers().slice(1), sent("p1", COMPLETED)],
    })
    mockListPayments.mockResolvedValue({ payments: fullPageOfOthers() })

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
    expect(mockListPayments).toHaveBeenCalledTimes(20)
  })

  /** A match is a payment of the invoice, whatever a later page would have said. */
  it("keeps a match made before a page that could not be read", async () => {
    walletAnswers([...fullPageOfOthers().slice(1), sent("p1", PENDING)])
    mockListPayments.mockRejectedValueOnce(new Error("sdk offline"))

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
  })

  /** A failed payment of the invoice is not the attempt landing, so it settles nothing
   *  about the pages after it. */
  it("does not let a failed match stand in for the pages that could not be read", async () => {
    mockListPayments.mockImplementation(async ({ offset }: { offset: number }) => {
      if (offset === 0)
        return { payments: [...fullPageOfOthers().slice(1), sent("p1", FAILED)] }
      throw new Error("sdk offline")
    })

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "unreadable" })
  })

  /** Pages that never run short are a history that was not read to its end. */
  it("answers unreadable, not nothing found, when twenty full pages have no end", async () => {
    mockListPayments.mockResolvedValue({ payments: fullPageOfOthers() })

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "unreadable" })
    expect(mockListPayments).toHaveBeenCalledTimes(3 * 20)
    expect(mockRecordError).toHaveBeenCalled()
  })

  /** The payment can land in the history a moment after the call that dispatched it
   *  gave up, so the wallet is asked again, spaced out, before giving up. */
  it("asks again after a wait when the first look shows nothing", async () => {
    walletAnswers([], [sent("p1", COMPLETED)])

    const pending = lookup()
    await Promise.resolve()
    expect(mockListPayments).toHaveBeenCalledTimes(1)

    const found = await settle(pending)

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
    expect(mockListPayments).toHaveBeenCalledTimes(2)
  })

  it("gives up after three looks that show nothing", async () => {
    walletAnswers([], [], [])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "not-found", failed: [] })
    expect(mockListPayments).toHaveBeenCalledTimes(3)
  })

  /** A history that cannot be read is not proof the payment was never made. */
  it("still finds the payment on a later look after a listing that threw", async () => {
    mockListPayments.mockRejectedValueOnce(new Error("sdk offline"))
    walletAnswers([sent("p1", COMPLETED)])

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
    expect(mockRecordError).toHaveBeenCalled()
  })

  /** The last look decides: each one reads the history afresh after the wallet caught
   *  up, so an earlier look that could not read says nothing about one that did. */
  it("answers unreadable when the last look could not read the history", async () => {
    const offline = new Error("sdk offline")
    walletAnswers([], [])
    mockListPayments.mockRejectedValueOnce(offline)

    const found = await settle(lookup())

    expect(found).toEqual({ status: "unreadable", error: offline })
    expect(mockListPayments).toHaveBeenCalledTimes(3)
  })

  it("answers nothing found once a later look read the history after one that could not", async () => {
    mockListPayments.mockRejectedValueOnce(new Error("sdk offline"))
    walletAnswers([], [])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "not-found", failed: [] })
  })

  /** A history the wallet could not refresh may be missing the payment, so it cannot
   *  show the payment is absent: answering "not-found" would let the send go twice. */
  it("answers unreadable when the wallet could not catch up with the server on the last look", async () => {
    const offline = new Error("no connection")
    walletAnswers([], [], [])
    mockSyncWallet.mockResolvedValueOnce(undefined)
    mockSyncWallet.mockResolvedValueOnce(undefined)
    mockSyncWallet.mockRejectedValueOnce(offline)

    const found = await settle(lookup())

    expect(found).toEqual({ status: "unreadable", error: offline })
    expect(mockListPayments).toHaveBeenCalledTimes(3)
  })

  /** The sync also waits for exit-chain collection and fails with it, so a failed sync
   *  must not hide a payment the local history already holds. */
  it("finds the payment in the local history when the wallet could not catch up", async () => {
    mockSyncWallet.mockRejectedValue(new Error("exit chain collection failed"))
    walletAnswers([sent("p1", COMPLETED)])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "found", payment: sent("p1", COMPLETED), failed: [] })
    expect(mockListPayments).toHaveBeenCalledTimes(1)
  })

  it("reports a sync that failed during the lookup", async () => {
    const offline = new Error("no connection")
    mockSyncWallet.mockRejectedValue(offline)
    walletAnswers([sent("p1", COMPLETED)])

    await settle(lookup())

    expect(mockRecordError).toHaveBeenCalledTimes(1)
  })

  /** A send the wallet has not described yet carries nothing to match on, and may be the
   *  attempt itself: it is not known to be absent. */
  it("answers unreadable while the window holds a send the wallet has not described", async () => {
    walletAnswers(
      [undescribed("bare", PENDING)],
      [undescribed("bare", PENDING)],
      [undescribed("bare", PENDING)],
    )

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "unreadable" })
  })

  it("finds the payment once the wallet has described it", async () => {
    walletAnswers([undescribed("bare", PENDING)], [sent("p1", PENDING)])

    const found = await settle(lookup())

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
  })

  it("passes over an undescribed send that failed", async () => {
    walletAnswers([undescribed("bare", FAILED)], [], [])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "not-found", failed: [] })
  })

  /**
   * The whole lookup against a wallet that cannot reach the server at all, which is the
   * shape degraded connectivity takes: a sync also waits for an exit-chain collection pass,
   * so there is more that can fail before the history is caught up.
   *
   * What matters is the answer it does not give. "not-found" is the only one that makes the
   * send safe to try again, and a history the wallet never refreshed has not shown the
   * payment absent, however empty the local copy reads. It stays bounded at the three looks
   * rather than waiting on the wallet, and the error it met travels with it.
   */
  it("stays bounded and never reports a send absent when the wallet never catches up", async () => {
    const offline = new Error("exit chain collection failed")
    mockSyncWallet.mockReset()
    mockSyncWallet.mockRejectedValue(offline)
    walletAnswers([], [], [])

    const found = await settle(lookup())

    expect(found).toEqual({ status: "unreadable", error: offline })
    expect(mockSyncWallet).toHaveBeenCalledTimes(3)
    expect(mockListPayments).toHaveBeenCalledTimes(3)
  })

  /**
   * The other shape of a wallet that cannot reach the server: one that never answers at
   * all, rather than one that fails. Three attempts bound how many looks are taken, not
   * how long one may take, and an awaited SDK call carries nothing of its own to stop it,
   * so without a deadline the lookup would simply stay pending — and a send that never
   * reaches an outcome is worse than one reported unreadable.
   *
   * The abandoned call is deliberately left running rather than cancelled: cancelling a
   * user sync drops the loop that owns the SDK's sync coordinator while its `sync_running`
   * flag is set, which wedges every later sync for as long as the wallet stays connected.
   */
  it("abandons a look the wallet never answers, and still never reports a send absent", async () => {
    mockSyncWallet.mockReset()
    mockSyncWallet.mockImplementation(() => new Promise(() => {}))

    const pending = lookup()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await jest.advanceTimersByTimeAsync(15_000)
      await jest.advanceTimersByTimeAsync(2000)
    }
    const found = await pending

    expect(found).toMatchObject({ status: "unreadable" })
    expect((found as { error: Error }).error.message).toContain("timed out after 15000ms")
    /** One sync, not three: a look that gives up leaves it running, and the looks after
     *  it are handed that one rather than each starting another. */
    expect(mockSyncWallet).toHaveBeenCalledTimes(1)
    /** Nothing was cancelled: the SDK is asked to sync and nothing else. */
    expect(mockSyncWallet).toHaveBeenLastCalledWith(expect.anything())
    /** The history was never read, so it was never treated as readable. */
    expect(mockListPayments).not.toHaveBeenCalled()
  })

  /**
   * The deadline must not cost the lookup the one thing it exists to find. A payment of
   * the invoice can sit on a page the wallet has already answered while a later page
   * stalls, and reporting that as unreadable would tell the user a send failed that the
   * history had already shown landing.
   */
  it("keeps a payment the pages already showed when a later page never answers", async () => {
    mockListPayments.mockResolvedValueOnce({
      payments: [...fullPageOfOthers().slice(1), sent("p1", COMPLETED)],
    })
    mockListPayments.mockImplementationOnce(() => new Promise(() => {}))

    const pending = lookup()
    await jest.advanceTimersByTimeAsync(15_000)
    const found = await pending

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
    /** It answered on the first look, so no further look was taken. */
    expect(mockSyncWallet).toHaveBeenCalledTimes(1)
  })

  /**
   * The SDK calls cannot be cancelled, so an abandoned look keeps running inside its sync
   * and comes back whenever the wallet finally answers — which is exactly when the wallet
   * is busiest. Nothing is waiting for that look any more, so it must not then go on to
   * read the history: up to 20 pages per abandoned look, released together on recovery.
   */
  it("does not read the history when the wallet answers a look that already ran out of time", async () => {
    const releases: Array<() => void> = []
    mockSyncWallet.mockReset()
    mockSyncWallet.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releases.push(resolve)
        }),
    )

    const pending = lookup()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await jest.advanceTimersByTimeAsync(15_000)
      await jest.advanceTimersByTimeAsync(2000)
    }
    const found = await pending
    expect(found).toMatchObject({ status: "unreadable" })

    /** Connectivity returns and every sync the lookup left running settles. */
    releases.forEach((release) => release())
    await jest.advanceTimersByTimeAsync(0)

    expect(releases.length).toBeGreaterThan(0)
    expect(mockListPayments).not.toHaveBeenCalled()
  })

  /**
   * "unreadable" keeps the lost attempt on purpose, so the user's next retry looks again.
   * That retry must not start another sync while the first is still running, or a wallet
   * that stays unreachable collects a native future per look per retry.
   */
  it("hands a second lookup the sync the first one left running", async () => {
    const releases: Array<() => void> = []
    mockSyncWallet.mockReset()
    mockSyncWallet.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releases.push(resolve)
        }),
    )

    const runLookup = async () => {
      const pending = lookup()
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await jest.advanceTimersByTimeAsync(15_000)
        await jest.advanceTimersByTimeAsync(2000)
      }
      return pending
    }

    expect(await runLookup()).toMatchObject({ status: "unreadable" })
    expect(await runLookup()).toMatchObject({ status: "unreadable" })

    expect(mockSyncWallet).toHaveBeenCalledTimes(1)

    /** And when it finally answers, neither lookup's looks read the history. */
    releases.forEach((release) => release())
    await jest.advanceTimersByTimeAsync(0)
    expect(mockListPayments).not.toHaveBeenCalled()
  })

  /** Sharing lasts only while the sync does: once it answers, a later lookup syncs afresh
   *  rather than reading a history nobody caught up. */
  it("syncs again for a lookup that starts after the shared sync answered", async () => {
    walletAnswers([], [], [], [], [], [])

    await settle(lookup())
    const before = mockSyncWallet.mock.calls.length
    await settle(lookup())

    expect(mockSyncWallet.mock.calls.length).toBeGreaterThan(before)
  })

  /** The same guard between pages: a look can be part-way through the history when its
   *  time runs out, and the pages left are as pointless as the first. */
  it("stops paging when the look runs out of time part-way through the history", async () => {
    let releasePage: () => void = () => undefined
    mockListPayments.mockResolvedValueOnce({ payments: fullPageOfOthers() })
    mockListPayments.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releasePage = () => resolve({ payments: fullPageOfOthers() })
        }),
    )

    const pending = lookup()
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await jest.advanceTimersByTimeAsync(15_000)
      await jest.advanceTimersByTimeAsync(2000)
    }
    await pending

    const pagesBefore = mockListPayments.mock.calls.length
    releasePage()
    await jest.advanceTimersByTimeAsync(0)

    /** The page that was in flight comes back, and no further page is asked for. */
    expect(mockListPayments).toHaveBeenCalledTimes(pagesBefore)
  })

  /** The same holds for a pending payment, which the scan does not stop on: it keeps
   *  paging for the failed ones, so the stall lands after the match is already in hand. */
  it("keeps a pending payment the pages already showed when a later page never answers", async () => {
    mockListPayments.mockResolvedValueOnce({
      payments: [...fullPageOfOthers().slice(1), sent("p1", PENDING)],
    })
    mockListPayments.mockImplementationOnce(() => new Promise(() => {}))

    const pending = lookup()
    await jest.advanceTimersByTimeAsync(15_000)
    const found = await pending

    expect(found).toMatchObject({ status: "found", payment: { id: "p1" } })
  })
})

describe("send telemetry", () => {
  const COMPLETED = 0
  const PENDING = 1
  const FAILED = 2
  const SEND = 0

  const loggedEvents = () => mockLogEvent.mock.calls.map(([name]) => name)
  const sentPayment = (status: number) => ({ payment: { id: "pay-1", status } })
  const observe = (status: number) =>
    measureObservedPayment({
      id: "pay-1",
      status,
      paymentType: SEND,
      method: 0,
    } as never)

  const sendBolt11 = () =>
    createSendMutation(
      { sdk: mockSdk, paymentRequest: "lnbc1...", amount: undefined },
      { telemetry },
    )()

  beforeEach(() => {
    jest.clearAllMocks()
    resetMeasuredOnceKeys()
    resetSettlementTracking()
    setMeasurementContext({
      accountId: "sc-1",
      mode: AccountMode.Enhanced,
      network: "mainnet",
    })
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })
  })

  afterAll(() => {
    resetMeasurementContext()
  })

  it("reports a send the SDK completed as settled", async () => {
    mockSendPayment.mockResolvedValue(sentPayment(COMPLETED))

    await sendBolt11()

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_settled",
    ])
    expect(mockLogEvent).toHaveBeenLastCalledWith("sc_payment_send_settled", {
      network: "mainnet",
      rail: "bolt11",
      sending_wallet: WalletCurrency.Btc,
    })
  })

  it("holds a dispatched-but-pending send until the SDK settles it, once", async () => {
    mockSendPayment.mockResolvedValue(sentPayment(PENDING))

    const result = await sendBolt11()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])

    observe(COMPLETED)
    observe(COMPLETED)

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_settled",
    ])
  })

  it("reports a pending send the SDK later fails as failed, never settled", async () => {
    mockSendPayment.mockResolvedValue(sentPayment(PENDING))

    await sendBolt11()
    observe(FAILED)

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_failed",
    ])
    expect(mockLogEvent).toHaveBeenLastCalledWith(
      "sc_payment_send_failed",
      expect.objectContaining({ rail: "bolt11", error_code: "sc_settlement_failed" }),
    )
  })

  it("resolves a pending send whose outcome was announced before the call returned", async () => {
    observe(COMPLETED)
    mockSendPayment.mockResolvedValue(sentPayment(PENDING))

    await sendBolt11()

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_settled",
    ])
  })

  it("reports a send the SDK returned as failed as failed", async () => {
    mockSendPayment.mockResolvedValue(sentPayment(FAILED))

    await sendBolt11()

    expect(loggedEvents()).toEqual([
      "sc_payment_send_initiated",
      "sc_payment_send_failed",
    ])
  })

  it("reports a send the SDK refused on the way in as failed with its classified code", async () => {
    mockSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    await sendBolt11()

    expect(mockLogEvent).toHaveBeenLastCalledWith(
      "sc_payment_send_failed",
      expect.objectContaining({ error_code: SelfCustodialErrorCode.InsufficientFunds }),
    )
  })

  /** A throw after dispatch leaves the outcome unknown: the payment may have gone out, and
   *  is looked for. Telemetry waits for the SDK's word rather than count a send that may
   *  yet settle as failed. */
  it("waits on a send whose outcome a throw left unknown, reporting nothing yet", async () => {
    mockSendPayment.mockRejectedValue(sdkError("NetworkError"))

    const result = await sendBolt11()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
  })

  it("does not count a broadcast onchain send as settled", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: { tag: "BitcoinAddress", inner: {} },
    })
    mockSendPayment.mockResolvedValue(sentPayment(PENDING))

    await createSendMutationOnchain(
      { sdk: mockSdk, paymentRequest: "bc1q...", amount: BigInt(50000) },
      "medium",
      { telemetry: telemetryOnchain },
    )()

    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
  })

  it.each([
    [
      "another account",
      { accountId: "sc-2", mode: AccountMode.Enhanced, network: "mainnet" },
    ],
    ["Incognito", { accountId: "sc-1", mode: AccountMode.Anon, network: "mainnet" }],
    [
      "another network",
      { accountId: "sc-1", mode: AccountMode.Enhanced, network: "regtest" },
    ],
  ] as const)(
    "does not report a rejection that arrives after a switch to %s",
    async (_label, next) => {
      let rejectSend: (err: unknown) => void = () => undefined
      mockSendPayment.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            rejectSend = reject
          }),
      )

      const pending = sendBolt11()
      for (let tick = 0; tick < 50 && mockSendPayment.mock.calls.length === 0; tick += 1)
        await Promise.resolve()
      setMeasurementContext(next)
      /** Refused on the way in, so it would be reported as failed in the context the send
       *  began in: the one thing that must not reach the context that followed. */
      rejectSend(sdkError("InsufficientFunds"))
      const result = await pending

      expect(result.status).toBe(PaymentSendResult.Failure)
      expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
    },
  )

  it("still reports the send itself as sent when the SDK returns no payment", async () => {
    mockSendPayment.mockResolvedValue(undefined)

    const result = await sendBolt11()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(loggedEvents()).toEqual(["sc_payment_send_initiated"])
  })
})

describe("findPaymentUnderKey", () => {
  const COMPLETED = 0
  const PENDING = 1
  const FAILED = 2
  const KEY = "11111111-1111-4111-8111-111111111111"
  /** What the SDK's SQLite storage answers an id it holds no payment for. */
  const notFound = () =>
    sdkError("StorageError", ["Underlying implementation error: Query returned no rows"])
  const lookup = () => findPaymentUnderKey({ sdk: mockSdk, key: KEY.toUpperCase() })

  /** Runs the lookup to its end, releasing each wait between looks. */
  const settle = async <T>(pending: Promise<T>): Promise<T> => {
    for (let i = 0; i < 3; i += 1) {
      await Promise.resolve()
      await jest.advanceTimersByTimeAsync(2000)
    }
    return pending
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockSyncWallet.mockResolvedValue(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** Exact, with no window: a phone clock days ahead cannot leave the payment out. */
  it("asks the caught-up wallet for the payment by its id, the key", async () => {
    mockGetPayment.mockResolvedValue({ payment: { id: KEY, status: COMPLETED } })

    const result = await settle(lookup())

    expect(result).toEqual({
      status: "found",
      payment: { id: KEY, status: COMPLETED },
      failed: [],
    })
    expect(mockSyncWallet).toHaveBeenCalledTimes(1)
    expect(mockGetPayment).toHaveBeenCalledWith({ paymentId: KEY })
    expect(mockListPayments).not.toHaveBeenCalled()
  })

  it("finds a payment still in flight", async () => {
    mockGetPayment.mockResolvedValue({ payment: { id: KEY, status: PENDING } })

    const result = await settle(lookup())

    expect(result.status).toBe("found")
  })

  it("finds one that lands on a later look", async () => {
    mockGetPayment
      .mockRejectedValueOnce(notFound())
      .mockResolvedValueOnce({ payment: { id: KEY, status: COMPLETED } })

    const result = await settle(lookup())

    expect(result.status).toBe("found")
    expect(mockGetPayment).toHaveBeenCalledTimes(2)
  })

  it("answers not-found once every look shows no payment under the key", async () => {
    mockGetPayment.mockRejectedValue(notFound())

    const result = await settle(lookup())

    expect(result).toEqual({ status: "not-found", failed: [] })
    expect(mockGetPayment).toHaveBeenCalledTimes(3)
  })

  it("does not take a failed payment under the key for the attempt landing", async () => {
    mockGetPayment.mockResolvedValue({ payment: { id: KEY, status: FAILED } })

    const result = await settle(lookup())

    expect(result).toEqual({
      status: "not-found",
      failed: [{ id: KEY, status: FAILED }],
    })
  })

  /** The SDK's other storage backends answer a missing id this way. */
  it('takes InvalidInput("Not found") for no payment under the key as well', async () => {
    mockGetPayment.mockRejectedValue(sdkError("InvalidInput", ["Not found"]))

    const result = await settle(lookup())

    expect(result).toEqual({ status: "not-found", failed: [] })
  })

  it("is unreadable when the wallet cannot be read", async () => {
    mockGetPayment.mockRejectedValue(
      sdkError("StorageError", ["Connection error: database is locked"]),
    )

    const result = await settle(lookup())

    expect(result.status).toBe("unreadable")
  })

  it("is unreadable when the wallet throws an error that is not the SDK's", async () => {
    mockGetPayment.mockRejectedValue(new Error("bridge torn down"))

    const result = await settle(lookup())

    expect(result.status).toBe("unreadable")
  })

  it("is unreadable when the wallet cannot catch up with the server", async () => {
    mockSyncWallet.mockRejectedValue(sdkError("NetworkError"))
    mockGetPayment.mockRejectedValue(notFound())

    const result = await settle(lookup())

    expect(result.status).toBe("unreadable")
  })
})

/** blink-wip#2048: a send-all asks the SDK to take the fee out of the balance. */
describe("a send-all", () => {
  const FEES_EXCLUDED = 0
  const FEES_INCLUDED = 1
  const sendAll = {
    sdk: mockSdk,
    paymentRequest: "lnbc1...",
    amount: BigInt(100_000),
    feePolicy: FEES_INCLUDED,
  }

  const onchainPrepared = {
    paymentMethod: {
      tag: "BitcoinAddress",
      inner: {
        feeQuote: {
          speedFast: { userFeeSat: BigInt(500), l1BroadcastFeeSat: BigInt(300) },
          speedMedium: { userFeeSat: BigInt(250), l1BroadcastFeeSat: BigInt(150) },
          speedSlow: { userFeeSat: BigInt(100), l1BroadcastFeeSat: BigInt(60) },
        },
      },
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  /** SR2: the SDK prepares the send again, so what went out can differ from review. */
  it("reports what the SDK says went out, for Sent and the receipt", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
      feePolicy: FEES_INCLUDED,
    })
    mockSendPayment.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(99_120), fees: BigInt(880) },
    })

    const result = await createSendMutation(sendAll as never, { telemetry })()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo).toEqual({ settled: { amountSats: 99_120, feeSats: 880 } })
  })

  /** A Lightning send comes back before the provider names its fee, at 0 until then. */
  it("reports the fee as what of the amount did not go out, while the SDK's is still 0", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
      feePolicy: FEES_INCLUDED,
    })
    mockSendPayment.mockResolvedValue({
      payment: { id: "p1", status: 1, amount: BigInt(99_120), fees: BigInt(0) },
    })

    const result = await createSendMutation(sendAll as never, { telemetry })()

    expect(result.extraInfo).toEqual({ settled: { amountSats: 99_120, feeSats: 880 } })
  })

  it("reports nothing extra for a plain amount, whose figures review already had", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
      feePolicy: FEES_EXCLUDED,
    })
    mockSendPayment.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(100_000), fees: BigInt(880) },
    })

    const result = await createSendMutation(
      { ...sendAll, feePolicy: undefined } as never,
      { telemetry },
    )()

    expect(result.extraInfo).toBeUndefined()
  })

  /** SR3: the fee on top of the whole balance would spend more than the wallet holds. */
  it("sends nothing when the SDK did not take the fee out of the amount", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
      feePolicy: FEES_EXCLUDED,
    })

    const result = await createSendMutation(sendAll as never, { telemetry })()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("sends nothing on-chain either when the SDK did not take the fee out", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      ...onchainPrepared,
      feePolicy: FEES_EXCLUDED,
    })

    const result = await createSendMutationOnchain(
      { ...sendAll, paymentRequest: "bc1q..." } as never,
      "medium",
      { telemetry: telemetryOnchain },
    )()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("fails the quote rather than show a fee the SDK would put on top", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      ...onchainPrepared,
      feePolicy: FEES_EXCLUDED,
    })

    const result = await createGetFeeOnchain(
      { ...sendAll, paymentRequest: "bc1q..." } as never,
      "medium",
    )()

    expect(result.amount).toBeUndefined()
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.Generic)
  })
})

/** blink-wip#2048 E4, ruled 2026-11-07: a send-all is prepared again at the slide, and
 *  when what arrives moved by 100 sats or more since review, nothing is sent. */
describe("a send-all whose quote moved since review", () => {
  const FEES_INCLUDED = 1

  const lightningQuote = (feeSats: number) => ({
    paymentMethod: {
      tag: "Bolt11Invoice",
      inner: {
        invoiceDetails: { paymentHash: "hash-1" },
        lightningFeeSats: BigInt(feeSats),
      },
    },
    feePolicy: FEES_INCLUDED,
  })

  const onchainQuote = (mediumFeeSats: number, fastFeeSats = 800) => ({
    paymentMethod: {
      tag: "BitcoinAddress",
      inner: {
        feeQuote: {
          speedFast: { userFeeSat: BigInt(fastFeeSats), l1BroadcastFeeSat: BigInt(0) },
          speedMedium: {
            userFeeSat: BigInt(mediumFeeSats),
            l1BroadcastFeeSat: BigInt(0),
          },
          speedSlow: { userFeeSat: BigInt(100), l1BroadcastFeeSat: BigInt(0) },
        },
      },
    },
    feePolicy: FEES_INCLUDED,
  })

  const sendAll = () => ({
    sdk: mockSdk,
    paymentRequest: "lnbc1...",
    amount: BigInt(100_000),
    feePolicy: FEES_INCLUDED,
    quoteRef: {},
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })
  })

  /** Quotes review's fee, then sends against a fresh one. */
  const sendAfterReview = async (reviewFee: number, sendFee: number) => {
    const params = sendAll()
    mockPrepareSendPayment.mockResolvedValueOnce(lightningQuote(reviewFee))
    await createGetFee(params as never)()
    mockPrepareSendPayment.mockResolvedValueOnce(lightningQuote(sendFee))
    return createSendMutation(params as never, { telemetry })()
  }

  it.each([
    ["up", 300],
    ["down", 100],
  ])("sends nothing when the fee moved %s by 100 sats", async (_, sendFee) => {
    const result = await sendAfterReview(200, sendFee)

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("sends when the fee moved by less than 100 sats", async () => {
    const result = await sendAfterReview(200, 299)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(mockSendPayment).toHaveBeenCalledTimes(1)
  })

  /** SDK 0.27.1 quotes a Spark transfer at 0; one that charges is held to review's fee
   *  as Lightning is. */
  it("holds a Spark send-all to the Spark fee review quoted", async () => {
    const sparkQuote = (feeSats: number) => ({
      paymentMethod: {
        tag: "SparkAddress",
        inner: { address: "sp1...", fee: BigInt(feeSats), tokenIdentifier: undefined },
      },
      feePolicy: FEES_INCLUDED,
    })
    const params = { ...sendAll(), paymentRequest: "sp1..." }
    mockPrepareSendPayment.mockResolvedValueOnce(sparkQuote(50))
    const review = await createGetFee(params as never)()
    mockPrepareSendPayment.mockResolvedValueOnce(sparkQuote(150))

    const result = await createSendMutation(params as never, { telemetry })()

    expect(review.amount?.amount).toBe(50)
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("checks only the priority it sends at on-chain", async () => {
    const params = { ...sendAll(), paymentRequest: "bc1q..." }
    mockPrepareSendPayment.mockResolvedValueOnce(onchainQuote(400))
    await createGetFeeOnchain(params as never, "medium" as never)()

    mockPrepareSendPayment.mockResolvedValueOnce(onchainQuote(450, 2_000))
    const held = await createSendMutationOnchain(params as never, "medium" as never, {
      telemetry: telemetryOnchain,
    })()
    mockPrepareSendPayment.mockResolvedValueOnce(onchainQuote(500))
    const moved = await createSendMutationOnchain(params as never, "medium" as never, {
      telemetry: telemetryOnchain,
    })()

    expect(held.status).toBe(PaymentSendResult.Success)
    expect(moved.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
  })

  it("has nothing to hold a fresh quote to when it names no fee", () => {
    expect(() => assertSendAllQuoteHolds({ feeSats: 200 }, undefined)).not.toThrow()
  })

  it("never holds a plain send, whose fee is paid on top", async () => {
    const plain = { ...sendAll(), feePolicy: undefined, quoteRef: undefined }
    mockPrepareSendPayment.mockResolvedValueOnce({ ...lightningQuote(200), feePolicy: 0 })
    await createGetFee(plain as never)()
    mockPrepareSendPayment.mockResolvedValueOnce({ ...lightningQuote(900), feePolicy: 0 })

    const result = await createSendMutation(plain as never, { telemetry })()

    expect(result.status).toBe(PaymentSendResult.Success)
  })
})

/** blink-wip#2048 step-down: the SDK replaces an on-chain quote near expiry at send, and
 *  can then send at a slower speed than the sender chose. */
describe("an on-chain send whose quote the SDK would replace at send", () => {
  const NOW_SEC = 1_800_000_000
  let nowSpy: jest.SpyInstance

  const quoteLasting = (secondsLeft: number, extra: object = {}) => ({
    paymentMethod: {
      tag: "BitcoinAddress",
      inner: {
        feeQuote: {
          expiresAt: BigInt(NOW_SEC + secondsLeft),
          isEstimate: false,
          speedFast: { userFeeSat: BigInt(800), l1BroadcastFeeSat: BigInt(0) },
          speedMedium: { userFeeSat: BigInt(400), l1BroadcastFeeSat: BigInt(0) },
          speedSlow: { userFeeSat: BigInt(100), l1BroadcastFeeSat: BigInt(0) },
        },
      },
    },
    ...extra,
  })
  const estimate = {
    paymentMethod: {
      tag: "BitcoinAddress",
      inner: {
        feeQuote: { ...quoteLasting(0).paymentMethod.inner.feeQuote, isEstimate: true },
      },
    },
  }

  beforeEach(() => {
    jest.clearAllMocks()
    nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW_SEC * 1000)
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 0 } })
  })

  afterEach(() => {
    nowSpy.mockRestore()
  })

  const onchainSend = () => ({
    sdk: mockSdk,
    paymentRequest: "bc1q...",
    amount: BigInt(50_000),
    quoteClockRef: {},
  })
  const quoteReview = (params: object, quote: object) => {
    mockPrepareSendPayment.mockResolvedValueOnce(quote)
    return createGetFeeOnchain(params as never, "medium" as never)()
  }
  const slide = (params: object, quote: object) => {
    mockPrepareSendPayment.mockResolvedValueOnce(quote)
    return createSendMutationOnchain(params as never, "medium" as never, {
      telemetry: telemetryOnchain,
    })()
  }

  it("sends nothing, and asks for a new quote, on one with 20 seconds or less left", async () => {
    const params = onchainSend()
    await quoteReview(params, quoteLasting(60))

    const result = await slide(params, quoteLasting(20))

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("sends on a quote with more than 20 seconds left", async () => {
    const params = onchainSend()
    await quoteReview(params, quoteLasting(60))

    const result = await slide(params, quoteLasting(21))

    expect(result.status).toBe(PaymentSendResult.Success)
  })

  /** A clock running ahead of the provider's makes every fresh quote look this close, so
   *  refusing would refuse every slide. */
  it("sends as before when review's own fresh quote looked as close", async () => {
    const params = onchainSend()
    await quoteReview(params, quoteLasting(5))

    const result = await slide(params, quoteLasting(5))

    expect(result.status).toBe(PaymentSendResult.Success)
  })

  it("holds the send again once review's new quote reads right on the clock", async () => {
    const params = onchainSend()
    await quoteReview(params, quoteLasting(5))
    await quoteReview(params, quoteLasting(60))

    const result = await slide(params, quoteLasting(10))

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
  })

  it.each([
    ["an estimate, which the SDK always replaces", estimate],
    ["a quote a conversion funds", quoteLasting(5, { conversionEstimate: {} })],
  ])("leaves %s to the SDK", async (_, quote) => {
    const params = onchainSend()
    await quoteReview(params, quote)

    const result = await slide(params, quote)

    expect(result.status).toBe(PaymentSendResult.Success)
  })
})

/** blink-wip#2426: a dollar send spends exactly its amount, the conversion included. */
describe("a dollar send", () => {
  const FEES_INCLUDED = 1
  const BALANCE_BASE_UNITS = BigInt(1_179_711)

  /** A quote for a dollar send: `amount` is what arrives, in sats, out of `amountIn` USDB
   *  that buy `amountOut` sats, and 3 sats of routing. */
  const dollarQuote = (
    arrivingSats: number,
    amountIn = 1_180_000,
    { amountOut = 0, amountAdjustment = undefined as string | undefined } = {},
  ) => ({
    paymentMethod: {
      tag: "Bolt11Invoice",
      inner: {
        invoiceDetails: { paymentHash: "hash-1" },
        lightningFeeSats: BigInt(3),
      },
    },
    amount: BigInt(arrivingSats),
    conversionEstimate: {
      amountIn: BigInt(amountIn),
      amountOut: BigInt(amountOut),
      fee: BigInt(0),
      amountAdjustment,
    },
    feePolicy: FEES_INCLUDED,
  })

  /** $1.18 to an invoice with no amount: 1,980 sats at the display price, and a cent
   *  is 17 sats, so what arrives may move by 17 sats. */
  const dollarSend = (overrides: Record<string, unknown> = {}) => ({
    sdk: mockSdk,
    paymentRequest: "lnbc1...",
    amount: BigInt(1_180_000),
    tokenIdentifier: "usdb-token",
    feePolicy: FEES_INCLUDED,
    dollar: { kind: "feeIncluded", spentSats: 1_980, quoteRef: { movedSats: 18 } },
    ...overrides,
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendPayment.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(1_972), fees: BigInt(3) },
    })
  })

  /** Quotes review's fee, then sends against a fresh quote. */
  const sendAfterReview = async (reviewArriving: number, sendArriving: number) => {
    const params = dollarSend()
    mockPrepareSendPayment.mockResolvedValueOnce(dollarQuote(reviewArriving))
    await createGetFee(params as never)()
    mockPrepareSendPayment.mockResolvedValueOnce(dollarQuote(sendArriving))
    return createSendMutation(params as never, { telemetry })()
  }

  /** 1,980 sats spent; the conversion buys 1,972 and 3 of routing come off them. */
  it("quotes as its fee everything that does not arrive, conversion and routing included", async () => {
    mockPrepareSendPayment.mockResolvedValue(dollarQuote(1_972))

    const result = await createGetFee(dollarSend() as never)()

    expect(result.amount?.amount).toBe(11)
  })

  it("quotes what the conversion takes alone when a send that takes its fee out quotes no routing", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      ...dollarQuote(1_972),
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })

    const result = await createGetFee(dollarSend() as never)()

    expect(result.amount?.amount).toBe(8)
  })

  it("quotes no fee, never a negative one, when the pool pays above the display price", async () => {
    mockPrepareSendPayment.mockResolvedValue(dollarQuote(1_990))

    const result = await createGetFee(dollarSend() as never)()

    expect(result.amount?.amount).toBe(0)
  })

  /** An invoice that fixes the amount in sats: 600 USDB base units to the sat. */
  const fixedAmountSend = (usdbToSats = (baseUnits: bigint) => Number(baseUnits) / 600) =>
    dollarSend({ amount: undefined, dollar: { kind: "fixedAmount", usdbToSats } })

  it("quotes an invoice that fixes the amount by what the conversion takes, and routing", async () => {
    /** $1.20 is 2,000 sats; the conversion buys 1,983 of them, 1,980 for the invoice and
     *  3 for routing: 17 sats to the conversion and 3 to routing. */
    mockPrepareSendPayment.mockResolvedValue(
      dollarQuote(1_980, 1_200_000, { amountOut: 1_983 }),
    )

    const result = await createGetFee(fixedAmountSend() as never)()

    expect(result.amount?.amount).toBe(20)
  })

  /** blink-mobile#4476 review: $5.20 held, a $5 invoice. The SDK converts it all so no
   *  dollar dust is left, and the 337 sats bought on top stay in the Bitcoin wallet. */
  it("does not count as fee the sats the conversion buys on top, which stay in the wallet", async () => {
    mockPrepareSendPayment.mockResolvedValue(
      dollarQuote(8_500, 5_200_000, {
        amountOut: 8_840,
        amountAdjustment: "IncreasedToAvoidDust",
      }),
    )

    const result = await createGetFee(
      fixedAmountSend((baseUnits) =>
        Math.round((Number(baseUnits) / 1e6) * 1_700),
      ) as never,
    )()

    expect(result.amount?.amount).toBe(3)
    expect(result.amountAdjustment).toBe(ConvertAmountAdjustment.IncreasedToAvoidDust)
  })

  it("quotes the routing fee alone when the pool pays above the display price", async () => {
    mockPrepareSendPayment.mockResolvedValue(
      dollarQuote(1_980, 1_200_000, { amountOut: 2_010 }),
    )

    const result = await createGetFee(fixedAmountSend() as never)()

    expect(result.amount?.amount).toBe(3)
  })

  it("quotes what the conversion takes alone when no routing fee is quoted", async () => {
    const quote = dollarQuote(1_980, 1_200_000, { amountOut: 1_983 })
    mockPrepareSendPayment.mockResolvedValue({
      ...quote,
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: { invoiceDetails: { paymentHash: "hash-1" } },
      },
    })

    const result = await createGetFee(fixedAmountSend() as never)()

    expect(result.amount?.amount).toBe(17)
  })

  it("quotes nothing for an invoice that fixes the amount without a display price", async () => {
    mockPrepareSendPayment.mockResolvedValue(
      dollarQuote(1_980, 1_200_000, { amountOut: 1_983 }),
    )

    const result = await createGetFee(fixedAmountSend(() => Number.NaN) as never)()

    expect(result.amount).toBeUndefined()
  })

  /** blink-wip#2503, ruled 2026-12-08: an invoice paid from dollars with the fee on top
   *  delivers the sats it asks for, so a price that moved shows in the USDB it spends,
   *  held to review's within a cent or 0.1%. One that fixes its amount leaves the amount
   *  to the invoice; one with no amount asks for the typed amount in sats. */
  describe.each([
    ["an invoice that fixes its amount", {}],
    ["an invoice with no amount", { readAmount: () => Promise.resolve(BigInt(1_980)) }],
  ])("for %s, the fee on top", (_, invoice) => {
    const FEES_EXCLUDED = 0
    const feeOnTopQuote = (amountIn: number) => ({
      ...dollarQuote(1_980, amountIn, { amountOut: 1_983 }),
      feePolicy: FEES_EXCLUDED,
    })

    /** Review quotes 1,200,000 USDB; the slide's fresh quote spends `slideUsdbIn`. */
    const sendAfterReviewSpending = async (slideUsdbIn: number) => {
      const params = dollarSend({
        amount: undefined,
        tokenIdentifier: undefined,
        feePolicy: undefined,
        ...invoice,
        dollar: {
          kind: "fixedAmount",
          usdbToSats: (baseUnits: bigint) => Number(baseUnits) / 600,
          quoteRef: { movedSats: 18 },
        },
      })
      mockPrepareSendPayment.mockResolvedValueOnce(feeOnTopQuote(1_200_000))
      await createGetFee(params as never)()
      mockPrepareSendPayment.mockResolvedValueOnce(feeOnTopQuote(slideUsdbIn))
      return createSendMutation(params as never, { telemetry })()
    }

    it("sends when the USDB it spends moved by a cent since review", async () => {
      const result = await sendAfterReviewSpending(1_210_000)

      expect(result.status).toBe(PaymentSendResult.Success)
      expect(mockSendPayment).toHaveBeenCalledTimes(1)
    })

    it("says the price moved and sends nothing when it would spend over a cent more", async () => {
      const result = await sendAfterReviewSpending(1_220_000)

      expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
      expect(mockSendPayment).not.toHaveBeenCalled()
    })
  })

  /** blink-wip#2426: a USDB transfer converts nothing; its fee is the transfer's own. */
  it("quotes a USDB transfer by the transfer's own fee", async () => {
    mockPrepareSendPayment.mockResolvedValue({
      paymentMethod: {
        tag: "SparkAddress",
        inner: { address: "sp1...", fee: BigInt(0), tokenIdentifier: "usdb-token" },
      },
      amount: BigInt(1_179_711),
      conversionEstimate: undefined,
    })

    const result = await createGetFee(
      dollarSend({
        feePolicy: undefined,
        dollar: { kind: "transfer", quoteRef: {} },
      }) as never,
    )()

    expect(result.amount?.amount).toBe(0)
  })

  /** blink-wip#2426: with no display price (sats-only) the amount in sats is NaN, and a
   *  quote built on it would never stop a moved send. Nothing is quoted or sent. */
  it("quotes nothing and sends nothing without a display price", async () => {
    mockPrepareSendPayment.mockResolvedValue(dollarQuote(1_972))
    const params = dollarSend({
      dollar: {
        kind: "feeIncluded",
        spentSats: Number.NaN,
        quoteRef: { movedSats: Number.NaN },
      },
    })

    const fee = await createGetFee(params as never)()
    const result = await createSendMutation(params as never, { telemetry })()

    expect(fee.amount).toBeUndefined()
    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("prepares a send-all, quote and send, with the USDB the wallet holds then", async () => {
    mockPrepareSendPayment.mockResolvedValue(dollarQuote(1_972))
    const readAmount = jest.fn().mockResolvedValue(BALANCE_BASE_UNITS)
    const params = dollarSend({ readAmount })

    await createGetFee(params as never)()
    await createSendMutation(params as never, { telemetry })()

    expect(readAmount).toHaveBeenCalledTimes(2)
    expect(mockPrepareSendPayment).toHaveBeenCalledTimes(2)
    for (const [request] of mockPrepareSendPayment.mock.calls) {
      expect(request).toEqual(expect.objectContaining({ amount: BALANCE_BASE_UNITS }))
    }
  })

  it("sends when what arrives moved by a cent or less since review", async () => {
    const result = await sendAfterReview(1_972, 1_955)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(mockSendPayment).toHaveBeenCalledTimes(1)
  })

  it("sends nothing when a routing fee that moved takes more than a cent off what arrives", async () => {
    const params = dollarSend()
    mockPrepareSendPayment.mockResolvedValueOnce(dollarQuote(1_972))
    await createGetFee(params as never)()
    mockPrepareSendPayment.mockResolvedValueOnce({
      ...dollarQuote(1_972),
      paymentMethod: {
        tag: "Bolt11Invoice",
        inner: {
          invoiceDetails: { paymentHash: "hash-1" },
          lightningFeeSats: BigInt(21),
        },
      },
    })

    const result = await createSendMutation(params as never, { telemetry })()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("sends nothing when what arrives moved by more than a cent", async () => {
    const result = await sendAfterReview(1_972, 1_954)

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("reports what arrived, and as its fee all that was spent and did not arrive", async () => {
    const result = await sendAfterReview(1_972, 1_972)

    expect(result.extraInfo).toEqual({ settled: { amountSats: 1_972, feeSats: 8 } })
  })

  /** What the send asks for decides how it is quoted, never the answer's fields: a
   *  conversion the SDK quoted without one is not the send that was asked for. */
  it.each([
    [
      "takes its fee out",
      { kind: "feeIncluded", spentSats: 1_980, quoteRef: { movedSats: 18 } },
    ],
    ["fixes the amount in sats", { kind: "fixedAmount", usdbToSats: () => 2_000 }],
  ])(
    "quotes and sends nothing for a conversion that %s quoted without one",
    async (_, dollar) => {
      mockPrepareSendPayment.mockResolvedValue({
        ...dollarQuote(1_972),
        conversionEstimate: undefined,
      })
      const params = dollarSend({ dollar })

      const fee = await createGetFee(params as never)()
      const result = await createSendMutation(params as never, { telemetry })()

      expect(fee.amount).toBeUndefined()
      expect(result.status).toBe(PaymentSendResult.Failure)
      expect(mockSendPayment).not.toHaveBeenCalled()
    },
  )

  /** blink-mobile#4476 review: the balance moved, not the price, and review says so. */
  it("sends nothing when the USDB a send-all would spend moved since review", async () => {
    const readAmount = jest
      .fn()
      .mockResolvedValueOnce(BALANCE_BASE_UNITS)
      .mockResolvedValueOnce(BALANCE_BASE_UNITS + BigInt(500_000))
    const params = dollarSend({ readAmount })
    mockPrepareSendPayment.mockResolvedValue(dollarQuote(1_972))

    await createGetFee(params as never)()
    const result = await createSendMutation(params as never, { telemetry })()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.BalanceMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
    expect(mockRecordError).not.toHaveBeenCalled()
  })

  /** blink-mobile#4476 review: a dollar arrives between review and the slide of a Spark
   *  send-all, a transfer that has no price at all. */
  it("holds a USDB transfer send-all to the balance review quoted", async () => {
    /** The SDK quotes a token payment for the amount it was asked to move. */
    const transferQuote = (request: { amount: bigint }) => ({
      paymentMethod: {
        tag: "SparkAddress",
        inner: { address: "sp1...", fee: BigInt(0), tokenIdentifier: "usdb-token" },
      },
      amount: request.amount,
      conversionEstimate: undefined,
    })
    const readAmount = jest
      .fn()
      .mockResolvedValueOnce(BALANCE_BASE_UNITS)
      .mockResolvedValueOnce(BALANCE_BASE_UNITS + BigInt(1_000_000))
    const params = dollarSend({
      paymentRequest: "sp1...",
      readAmount,
      feePolicy: undefined,
      dollar: { kind: "transfer", quoteRef: {} },
    })
    mockPrepareSendPayment.mockImplementation(async (request) => transferQuote(request))

    await createGetFee(params as never)()
    const result = await createSendMutation(params as never, { telemetry })()

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.BalanceMoved)
    expect(mockSendPayment).not.toHaveBeenCalled()
  })

  it("reports nothing it cannot read when the SDK returns no payment", async () => {
    mockSendPayment.mockResolvedValue({ payment: undefined })

    const result = await sendAfterReview(1_972, 1_972)

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(result.extraInfo).toBeUndefined()
  })
})

describe("assertSendAllQuoteHolds", () => {
  it("stops a send-all whose fee moved by the ruled 100 sats", () => {
    expect(() => assertSendAllQuoteHolds({ feeSats: 200 }, 299)).not.toThrow()
    expect(() => assertSendAllQuoteHolds({ feeSats: 200 }, 300)).toThrow()
  })
})

/** blink-wip#2426 R6: a dollar send that converted its dollars and then did not pay. */
describe("a dollar send that converted and did not pay", () => {
  const CONVERSION = { conversionType: { tag: "ToBitcoin" } }
  const quote = {
    paymentMethod: {
      tag: "Bolt11Invoice",
      inner: { invoiceDetails: { paymentHash: "hash-1" }, lightningFeeSats: BigInt(2) },
    },
    amount: BigInt(830),
    conversionEstimate: { amountIn: BigInt(500_000), amountOut: BigInt(839) },
  }
  const dollarSend = (overrides: Record<string, unknown> = {}) =>
    createSendMutation(
      {
        sdk: mockSdk,
        paymentRequest: "lnbc1paid",
        amount: BigInt(500_000),
        tokenIdentifier: "usdb-token",
        conversionOptions: CONVERSION,
        ...overrides,
      } as never,
      { telemetry },
    )

  beforeEach(() => {
    jest.clearAllMocks()
    mockPrepareSendPayment.mockResolvedValue(quote)
    mockHasConversionLeftUnpaid.mockResolvedValue(true)
    mockIsStableBalanceActive.mockResolvedValue(false)
  })

  it("says the dollars are now bitcoin when the payment failed after the conversion", async () => {
    const dispatchedAtMs = 1_700_000_000_500
    jest.spyOn(Date, "now").mockReturnValue(dispatchedAtMs)
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 2 } })

    const result = await dollarSend()()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.ConvertedNotSent)
    expect(mockHasConversionLeftUnpaid).toHaveBeenCalledWith(mockSdk, {
      paymentRequest: "lnbc1paid",
      dispatchedAtMs,
    })
    jest.restoreAllMocks()
  })

  /** blink-mobile#4476 review: a retry of an invoice whose earlier attempt converted and
   *  did not pay. The wallet still holds that conversion, and this attempt never went
   *  out, so it keeps its own failure: the amount option included. */
  it("keeps a quote that failed before anything went out as it was", async () => {
    mockPrepareSendPayment.mockRejectedValue(sdkError("InsufficientFunds"))

    const result = await dollarSend()()

    expect(mockSendPayment).not.toHaveBeenCalled()
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.InsufficientFunds)
  })

  it("keeps a price that moved at the slide as it was, so review says so", async () => {
    const arriving = (sats: number) => ({
      ...quote,
      amount: BigInt(sats),
      conversionEstimate: { amountIn: BigInt(500_000), amountOut: BigInt(0) },
    })
    const params = {
      sdk: mockSdk,
      paymentRequest: "lnbc1paid",
      amount: BigInt(500_000),
      tokenIdentifier: "usdb-token",
      conversionOptions: CONVERSION,
      dollar: { kind: "feeIncluded", spentSats: 850, quoteRef: { movedSats: 18 } },
    }
    mockPrepareSendPayment.mockResolvedValueOnce(arriving(840))
    await createGetFee(params as never)()
    mockPrepareSendPayment.mockResolvedValueOnce(arriving(800))

    const result = await createSendMutation(params as never, { telemetry })()

    expect(mockSendPayment).not.toHaveBeenCalled()
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.QuoteMoved)
  })

  it("says they are being converted back when stable balance is on", async () => {
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 2 } })
    mockIsStableBalanceActive.mockResolvedValue(true)

    const result = await dollarSend()()

    expect(result.errors?.[0]?.message).toBe(
      SelfCustodialErrorCode.ConvertedNotSentConvertingBack,
    )
  })

  it("keeps the failure as it was when the dollars were not converted", async () => {
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 2 } })
    mockHasConversionLeftUnpaid.mockResolvedValue(false)

    const result = await dollarSend()()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).not.toBe(SelfCustodialErrorCode.ConvertedNotSent)
  })

  it("keeps the failure as it was when the wallet can't be read", async () => {
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 2 } })
    mockHasConversionLeftUnpaid.mockRejectedValue(new Error("storage"))

    const result = await dollarSend()()

    expect(result.status).toBe(PaymentSendResult.Failure)
    expect(result.errors?.[0]?.message).not.toBe(SelfCustodialErrorCode.ConvertedNotSent)
  })

  it("does not look when the payment went out", async () => {
    mockSendPayment.mockResolvedValue({
      payment: { id: "p1", status: 0, amount: BigInt(830), fees: BigInt(2) },
    })

    const result = await dollarSend()()

    expect(result.status).toBe(PaymentSendResult.Success)
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })

  it("does not look at a bitcoin send, which converts nothing", async () => {
    mockSendPayment.mockResolvedValue({ payment: { id: "p1", status: 2 } })

    await dollarSend({ conversionOptions: undefined, tokenIdentifier: undefined })()

    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })
})

describe("withUnpaidConversion", () => {
  const sent = { status: PaymentSendResult.Success }
  const failedWith = (message: string) => ({
    status: PaymentSendResult.Failure,
    errors: [{ __typename: "GraphQLApplicationError" as const, message }],
  })
  const attempt = { paymentRequest: "lnbc1paid", dispatchedAtMs: 1_700_000_000_500 }
  const check = (outcome: unknown, wasFound: boolean) =>
    withUnpaidConversion({
      sdk: mockSdk,
      attempt,
      outcome: outcome as never,
      wasFound,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    mockHasConversionLeftUnpaid.mockResolvedValue(true)
    mockIsStableBalanceActive.mockResolvedValue(false)
  })

  /** Paying an invoice that was already paid: the wallet answers with the earlier payment
   *  of it, while this attempt's dollars were converted. */
  it("looks behind a payment the wallet already held", async () => {
    const result = await check(sent, true)

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.ConvertedNotSent)
  })

  it("trusts a payment this attempt made", async () => {
    const result = await check(sent, false)

    expect(result).toBe(sent)
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })

  it("leaves an outcome it can't know to say so", async () => {
    const unknown = failedWith(SelfCustodialErrorCode.OutcomeUnknown)

    const result = await check(unknown, false)

    expect(result).toBe(unknown)
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })

  it("looks behind a failure for good", async () => {
    const result = await check(failedWith(SelfCustodialErrorCode.Generic), false)

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.ConvertedNotSent)
  })

  it("looks behind a failure that carries no reason", async () => {
    const result = await check({ status: PaymentSendResult.Failure }, false)

    expect(result.errors?.[0]?.message).toBe(SelfCustodialErrorCode.ConvertedNotSent)
    expect(mockHasConversionLeftUnpaid).toHaveBeenCalledWith(mockSdk, attempt)
  })

  /** An earlier attempt's payment found before this one went out: nothing of this one
   *  was converted. */
  it("says nothing for an attempt that never went out", async () => {
    const failed = failedWith(SelfCustodialErrorCode.Generic)
    const neverWentOut = (outcome: unknown, wasFound: boolean) =>
      withUnpaidConversion({
        sdk: mockSdk,
        attempt: undefined,
        outcome: outcome as never,
        wasFound,
      })

    expect(await neverWentOut(failed, false)).toBe(failed)
    expect(await neverWentOut(sent, true)).toBe(sent)
    expect(mockHasConversionLeftUnpaid).not.toHaveBeenCalled()
  })
})
