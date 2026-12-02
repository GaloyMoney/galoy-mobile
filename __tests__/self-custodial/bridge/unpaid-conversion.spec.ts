import { it } from "@jest/globals"

import {
  hasConversionLeftUnpaid,
  isStableBalanceActive,
} from "@app/self-custodial/bridge/unpaid-conversion"

/* eslint-disable camelcase */
jest.mock("@breeztech/breez-sdk-spark-react-native", () => ({
  ConversionInfo_Tags: { Amm: "Amm", Orchestra: "Orchestra", Boltz: "Boltz" },
  ConversionPurpose_Tags: {
    OngoingPayment: "OngoingPayment",
    SelfTransfer: "SelfTransfer",
    AutoConversion: "AutoConversion",
  },
  PaymentDetails: {
    Lightning: { instanceOf: (details: { tag: string }) => details.tag === "Lightning" },
    Spark: { instanceOf: (details: { tag: string }) => details.tag === "Spark" },
  },
  PaymentStatus: { Completed: 0, Pending: 1, Failed: 2 },
  PaymentType: { Send: 0, Receive: 1 },
}))
/* eslint-enable camelcase */

const mockListPayments = jest.fn()
const mockGetUserSettings = jest.fn()

jest.mock("@app/self-custodial/bridge/wallet", () => ({
  listPayments: (...args: unknown[]) => mockListPayments(...args),
  getUserSettings: (...args: unknown[]) => mockGetUserSettings(...args),
}))

const SEND = 0
const RECEIVE = 1
const COMPLETED = 0
const PENDING = 1
const FAILED = 2
const INVOICE = "lnbc1invoice"
const sdk = {} as never

/** A Lightning payment of `invoice`, as the wallet keeps it. */
const lightningSend = (status: number, invoice = INVOICE) => ({
  paymentType: SEND,
  status,
  details: { tag: "Lightning", inner: { invoice } },
})

/** The sats a dollar send's conversion bought to pay `paymentRequest`. */
const conversionReceipt = (
  paymentRequest = INVOICE,
  { tag = "Amm", purpose = "OngoingPayment" } = {},
) => ({
  paymentType: RECEIVE,
  status: COMPLETED,
  details: {
    tag: "Spark",
    inner: {
      conversionInfo: {
        tag,
        inner: { purpose: { tag: purpose, inner: { paymentRequest } } },
      },
    },
  },
})

/** Newest first, as the wallet lists them. */
const walletHolds = (...payments: unknown[]) =>
  mockListPayments.mockResolvedValue({ payments })

beforeEach(() => jest.clearAllMocks())

describe("hasConversionLeftUnpaid", () => {
  it("is true when the conversion's sats are the newest the wallet holds for the request", async () => {
    walletHolds(conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(true)
  })

  it("is false once the request was paid after its conversion", async () => {
    walletHolds(lightningSend(COMPLETED), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(false)
  })

  it("is false while that payment is still on its way", async () => {
    walletHolds(lightningSend(PENDING), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(false)
  })

  it("does not count a failed payment of the request as paying it", async () => {
    walletHolds(lightningSend(FAILED), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(true)
  })

  /** Paying an invoice already paid: the earlier payment of it comes after, not before. */
  it("is true when the only payment of the request is older than its conversion", async () => {
    walletHolds(conversionReceipt(), lightningSend(COMPLETED))

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(true)
  })

  it.each([
    ["another request", conversionReceipt("lnbc1other")],
    [
      "a conversion made for no payment",
      conversionReceipt(INVOICE, { purpose: "AutoConversion" }),
    ],
    ["a conversion of another kind", conversionReceipt(INVOICE, { tag: "Boltz" })],
    ["a payment of another request", lightningSend(COMPLETED, "lnbc1other")],
    ["a receipt with no details", { paymentType: RECEIVE, status: COMPLETED }],
    [
      "a send that is not Lightning",
      { ...lightningSend(COMPLETED), details: { tag: "Spark", inner: {} } },
    ],
    [
      "a receipt that is not a Spark transfer",
      { ...conversionReceipt(), details: { tag: "Lightning", inner: {} } },
    ],
  ])("ignores %s", async (_, payment) => {
    walletHolds(payment)

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(false)
  })

  it("reads only the wallet's newest payments", async () => {
    walletHolds()

    await expect(hasConversionLeftUnpaid(sdk, INVOICE)).resolves.toBe(false)
    expect(mockListPayments).toHaveBeenCalledWith(sdk, 0, 10)
  })
})

describe("isStableBalanceActive", () => {
  it("is true when stable balance has a label set", async () => {
    mockGetUserSettings.mockResolvedValue({ stableBalanceActiveLabel: { label: "USDB" } })

    await expect(isStableBalanceActive(sdk)).resolves.toBe(true)
  })

  it("is false when it has none", async () => {
    mockGetUserSettings.mockResolvedValue({ stableBalanceActiveLabel: undefined })

    await expect(isStableBalanceActive(sdk)).resolves.toBe(false)
  })
})
