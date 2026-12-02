import { FeePolicy } from "@breeztech/breez-sdk-spark-react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { PaymentType as SelfCustodialPaymentType } from "@app/types/transaction"

import { createSelfCustodialSparkPaymentDetails } from "@app/self-custodial/payment-details/spark"

const mockCreateGetFee = jest.fn().mockReturnValue(jest.fn())
const mockCreateSendMutation = jest.fn().mockReturnValue(jest.fn())

jest.mock("@app/self-custodial/payment-details/send-helpers", () => {
  const actual = jest.requireActual("@app/self-custodial/payment-details/send-helpers")
  return {
    ...actual,
    createGetFee: (...args: unknown[]) => mockCreateGetFee(...args),
    createSendMutation: (...args: unknown[]) => mockCreateSendMutation(...args),
  }
})

jest.mock("@app/self-custodial/config", () => ({
  SparkConfig: {},
  requireSparkTokenIdentifier: () => "usdb-token-id",
  sparkTokenIdentifier: () => "usdb-token-id",
  SparkToken: { Label: "USDB", Ticker: "USDB", DefaultDecimals: 6 },
}))

const createParams = (overrides = {}) => ({
  sdk: {} as never,
  address: "sp1abc",
  unitOfAccountAmount: {
    amount: 1000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  },
  convertMoneyAmount: jest.fn().mockReturnValue({
    amount: 1000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  }),
  sendingWalletDescriptor: { id: "w-btc", currency: WalletCurrency.Btc },
  ...overrides,
})

describe("createSelfCustodialSparkPaymentDetails", () => {
  beforeEach(() => {
    mockCreateGetFee.mockClear()
    mockCreateSendMutation.mockClear()
  })

  it("hands the send what the sender asked for, as entered and as it leaves the wallet", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        unitOfAccountAmount: {
          amount: 70,
          currency: "DisplayCurrency",
          currencyCode: "USD",
        },
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        requestedAs: { entered: "USD:70", settlement: "BTC:1000" },
      }),
    )
  })

  /** The keypad codes sats `SAT`, a conversion from fiat `BTC`: the same sats leave the
   *  wallet as the same amount either way. */
  it("tells the amount that leaves the wallet by its currency, not the code it was entered in", () => {
    const keypadSats = { amount: 1000, currency: WalletCurrency.Btc, currencyCode: "SAT" }
    createSelfCustodialSparkPaymentDetails(
      createParams({
        unitOfAccountAmount: keypadSats,
        convertMoneyAmount: jest.fn().mockReturnValue(keypadSats),
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        requestedAs: { entered: "SAT:1000", settlement: "BTC:1000" },
      }),
    )
  })

  it("returns Spark payment type", () => {
    const detail = createSelfCustodialSparkPaymentDetails(createParams())

    expect(detail.paymentType).toBe(SelfCustodialPaymentType.Spark)
  })

  it("sets destination to the Spark address", () => {
    const detail = createSelfCustodialSparkPaymentDetails(createParams())

    expect(detail.destination).toBe("sp1abc")
  })

  it("exposes send + fee when amount > 0", () => {
    const detail = createSelfCustodialSparkPaymentDetails(createParams())

    expect(detail.canSendPayment).toBe(true)
    expect(detail.canGetFee).toBe(true)
  })

  it("disables send + fee when amount is 0", () => {
    const detail = createSelfCustodialSparkPaymentDetails(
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

  it("passes USDB tokenIdentifier when sending wallet is USD", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount: jest.fn().mockReturnValue({
          amount: 500,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        }),
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIdentifier: "usdb-token-id" }),
      expect.objectContaining({
        telemetry: { rail: "spark", sendingWallet: WalletCurrency.Usd },
      }),
    )
    expect(mockCreateGetFee).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIdentifier: "usdb-token-id" }),
    )
  })

  it("passes tokenIdentifier=undefined when sending wallet is BTC", () => {
    createSelfCustodialSparkPaymentDetails(createParams())

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIdentifier: undefined }),
      expect.objectContaining({
        telemetry: { rail: "spark", sendingWallet: WalletCurrency.Btc },
      }),
    )
    expect(mockCreateGetFee).toHaveBeenCalledWith(
      expect.objectContaining({ tokenIdentifier: undefined }),
    )
  })

  it("scales USD settlement cents into USDB base units", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        convertMoneyAmount: jest.fn().mockReturnValue({
          amount: 70,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        }),
      }),
    )

    // 70 cents ($0.70) × 10^4 = 700_000 USDB base units
    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({ amount: BigInt(700000) }),
      expect.objectContaining({
        telemetry: { rail: "spark", sendingWallet: WalletCurrency.Usd },
      }),
    )
  })

  it("keeps BTC settlement amount in sats", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        convertMoneyAmount: jest.fn().mockReturnValue({
          amount: 12345,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        }),
      }),
    )

    expect(mockCreateSendMutation).toHaveBeenCalledWith(
      expect.objectContaining({ amount: BigInt(12345) }),
      expect.objectContaining({
        telemetry: { rail: "spark", sendingWallet: WalletCurrency.Btc },
      }),
    )
  })

  it("setAmount returns a new detail with the updated amount", () => {
    const detail = createSelfCustodialSparkPaymentDetails(createParams())
    const newAmount = {
      amount: 2000,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    }

    if (!detail.canSetAmount || !detail.setAmount) throw new Error("setAmount missing")
    const updated = detail.setAmount(newAmount)

    expect(updated.unitOfAccountAmount).toEqual(newAmount)
  })

  it("setSendingWalletDescriptor returns a new detail with the updated descriptor", () => {
    const detail = createSelfCustodialSparkPaymentDetails(createParams())
    const newDescriptor = { id: "w-btc-2", currency: WalletCurrency.Btc }

    const updated = detail.setSendingWalletDescriptor(newDescriptor)

    expect(updated.sendingWalletDescriptor).toEqual(newDescriptor)
  })
})

describe("createSelfCustodialSparkPaymentDetails send-all", () => {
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

  it("offers a send-all on both wallets", () => {
    expect(createSelfCustodialSparkPaymentDetails(createParams()).canSendMax).toBe(true)
    expect(
      createSelfCustodialSparkPaymentDetails(
        createParams({
          sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
        }),
      ).canSendMax,
    ).toBe(true)
  })

  /** blink-wip#2426 SA5-S: a plain token transfer of the USDB the wallet holds, read when
   *  it is prepared. No conversion, so no fee to take out and no quote to hold. */
  it("sends all from the Dollar wallet with the USDB it holds, as a token transfer", async () => {
    const sdk = {
      getInfo: jest.fn().mockResolvedValue({
        tokenBalances: {
          "usdb-token-id": {
            balance: BigInt(1_165_148),
            tokenMetadata: { identifier: "usdb-token-id", decimals: 6 },
          },
        },
      }),
    }
    const sendAll = createSelfCustodialSparkPaymentDetails(
      createParams({
        sdk,
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    ).setAmount!(balance, true)

    expect(sendAll.isSendingMax).toBe(true)
    expect(sendAll.isFeeIncluded).toBe(true)
    expect(lastSendParams().readAmount).toBe(lastFeeParams().readAmount)
    await expect(lastFeeParams().readAmount()).resolves.toBe(BigInt(1_165_148))
    expect(lastFeeParams().feePolicy).toBeUndefined()
    expect(lastFeeParams().quoteRef).toBeUndefined()
  })

  /** Held at the slide to the USDB review quoted, as a balance that moved since is quoted
   *  again rather than sent. */
  it("holds the Dollar send-all to the balance review quoted", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    ).setAmount!(balance, true)

    expect(lastFeeParams().dollar).toEqual({ kind: "transfer", quoteRef: {} })
    expect(lastSendParams().dollar).toBe(lastFeeParams().dollar)
  })

  it("holds a typed Dollar amount to nothing more than the SDK's own quote", () => {
    createSelfCustodialSparkPaymentDetails(
      createParams({
        sendingWalletDescriptor: { id: "w-usd", currency: WalletCurrency.Usd },
      }),
    ).setAmount!(balance)

    expect(lastFeeParams().dollar).toBeUndefined()
  })

  it("reads no balance for a bitcoin send-all, which the SDK sizes itself", () => {
    createSelfCustodialSparkPaymentDetails(createParams()).setAmount!(balance, true)

    expect(lastFeeParams().readAmount).toBeUndefined()
    expect(lastFeeParams().quoteRef).toEqual({})
  })

  it("quotes and sends a send-all with the fee taken out", () => {
    const sendAll = createSelfCustodialSparkPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    )

    expect(sendAll.isSendingMax).toBe(true)
    expect(sendAll.isFeeIncluded).toBe(true)
    expect(lastFeeParams().feePolicy).toBe(FeePolicy.FeesIncluded)
    expect(lastSendParams().feePolicy).toBe(FeePolicy.FeesIncluded)
  })

  it("leaves a plain amount's fee on top", () => {
    createSelfCustodialSparkPaymentDetails(createParams()).setAmount!(balance)

    expect(lastFeeParams().feePolicy).toBeUndefined()
  })

  it("puts the fee back on top once an amount is typed", () => {
    const typed = createSelfCustodialSparkPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    ).setAmount!(balance)

    expect(typed.isSendingMax).toBe(false)
    expect(typed.isFeeIncluded).toBe(false)
    expect(lastFeeParams().feePolicy).toBeUndefined()
    expect(lastSendParams().feePolicy).toBeUndefined()
  })

  it("drops the send-all on a wallet switch", () => {
    const switched = createSelfCustodialSparkPaymentDetails(createParams()).setAmount!(
      balance,
      true,
    ).setSendingWalletDescriptor({ id: "w-other", currency: WalletCurrency.Btc })

    expect(switched.isSendingMax).toBe(false)
    expect(lastFeeParams().feePolicy).toBeUndefined()
  })
})
