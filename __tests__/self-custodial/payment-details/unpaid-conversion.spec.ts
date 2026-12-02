import { it } from "@jest/globals"

import { hasConversionLeftUnpaid } from "@app/self-custodial/payment-details/unpaid-conversion"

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
  /** The lost-send module this reads its in-flight rule from maps every SDK error tag. */
  SdkError: { instanceOf: () => false },
  SdkError_Tags: new Proxy({}, { get: (_target, tag) => tag }),
}))
/* eslint-enable camelcase */

const mockListPayments = jest.fn()

jest.mock("@app/self-custodial/bridge", () => ({
  listPayments: (...args: unknown[]) => mockListPayments(...args),
}))

const SEND = 0
const RECEIVE = 1
const COMPLETED = 0
const PENDING = 1
const FAILED = 2
const INVOICE = "lnbc1invoice"
const sdk = {} as never
/** Half a second into the second the attempt went out, by this device's clock. */
const DISPATCHED_SEC = 1_700_000_000
const ATTEMPT = { paymentRequest: INVOICE, dispatchedAtMs: DISPATCHED_SEC * 1000 + 500 }

/** A Lightning payment of `invoice`, as the wallet keeps it. */
const lightningSend = (status: number, invoice = INVOICE) => ({
  paymentType: SEND,
  status,
  details: { tag: "Lightning", inner: { invoice } },
})

/** The sats a dollar send's conversion bought to pay `paymentRequest`, by default a
 *  moment after this attempt went out. */
const conversionReceipt = (
  paymentRequest = INVOICE,
  { tag = "Amm", purpose = "OngoingPayment", timestampSec = DISPATCHED_SEC + 2 } = {},
) => ({
  paymentType: RECEIVE,
  status: COMPLETED,
  timestamp: BigInt(timestampSec),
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

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  it("is false once the request was paid after its conversion", async () => {
    walletHolds(lightningSend(COMPLETED), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
  })

  it("is false while that payment is still on its way", async () => {
    walletHolds(lightningSend(PENDING), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
  })

  it("does not count a failed payment of the request as paying it", async () => {
    walletHolds(lightningSend(FAILED), conversionReceipt())

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  /** Paying an invoice already paid: the earlier payment of it comes after, not before. */
  it("is true when the only payment of the request is older than its conversion", async () => {
    walletHolds(conversionReceipt(), lightningSend(COMPLETED))

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  /** blink-mobile#4476 review: a retry of an invoice whose earlier attempt converted and
   *  did not pay, stopped before it went out itself. */
  it("does not count a conversion an earlier attempt made before this one went out", async () => {
    walletHolds(conversionReceipt(INVOICE, { timestampSec: DISPATCHED_SEC - 1 }))

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
  })

  it("counts a conversion made in the second the attempt went out", async () => {
    walletHolds(conversionReceipt(INVOICE, { timestampSec: DISPATCHED_SEC }))

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  it("counts this attempt's conversion over an earlier attempt's to the same request", async () => {
    walletHolds(
      conversionReceipt(),
      conversionReceipt(INVOICE, { timestampSec: DISPATCHED_SEC - 60 }),
    )

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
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

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
  })

  /** SDK 0.27 can hold a send that committed funds, Pending with no invoice or hash, and
   *  finish it on a later sync: it may be this attempt, still spending the sats. */
  it("says nothing while a send the wallet has not described is in flight", async () => {
    walletHolds(
      { paymentType: SEND, status: PENDING, details: undefined },
      conversionReceipt(),
    )

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
  })

  /** Receipts are in the history too, and one the wallet has not described yet spends
   *  nothing. */
  it("does not count a receipt the wallet has not described as a send in flight", async () => {
    walletHolds(
      { paymentType: RECEIVE, status: PENDING, details: undefined },
      conversionReceipt(),
    )

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  it("does not count an undescribed send that already failed", async () => {
    walletHolds(
      { paymentType: SEND, status: FAILED, details: undefined },
      conversionReceipt(),
    )

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(true)
  })

  it("reads only the wallet's newest payments", async () => {
    walletHolds()

    await expect(hasConversionLeftUnpaid(sdk, ATTEMPT)).resolves.toBe(false)
    expect(mockListPayments).toHaveBeenCalledWith(sdk, 0, 10)
  })
})
