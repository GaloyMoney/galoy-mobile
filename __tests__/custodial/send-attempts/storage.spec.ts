import { it } from "@jest/globals"
import {
  CustodialSendAttempt,
  loadSendAttempts,
  saveSendAttempts,
  SEND_ATTEMPTS_TTL_MS,
} from "@app/custodial/send-attempts/storage"

const mockReportError = jest.fn()

jest.mock("@app/utils/error-logging", () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}))

const store = new Map<string, string>()
const storageFailure: { read?: unknown; write?: unknown } = {}

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => {
      if (storageFailure.read) throw storageFailure.read
      return store.get(key) ?? null
    },
    setItem: async (key: string, value: string) => {
      if (storageFailure.write) throw storageFailure.write
      store.set(key, value)
    },
    removeItem: async (key: string) => {
      if (storageFailure.write) throw storageFailure.write
      store.delete(key)
    },
  },
}))

const ACCOUNT = "account-1"
const STORAGE_KEY = `custodialSendAttempts:${ACCOUNT}`
const NOW = 1_800_000_000_000

const attempt = (
  overrides: Partial<CustodialSendAttempt> = {},
): CustodialSendAttempt => ({
  idempotencyKey: "key-1",
  finder: { kind: "paymentHash", paymentHash: "hash-1" },
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:1000", settlement: "BTC:1000" },
  firstSentAtMs: NOW - 1000,
  lastSentAtMs: NOW - 1000,
  lookBackFromSec: 1_799_999_000,
  knownTransactionIds: ["tx-1"],
  ...overrides,
})

const stored = (value: unknown) => store.set(STORAGE_KEY, JSON.stringify(value))

describe("custodial send attempts storage", () => {
  beforeEach(() => {
    store.clear()
    delete storageFailure.read
    delete storageFailure.write
    mockReportError.mockClear()
  })

  it("keeps an account's attempts for the next launch, by destination", async () => {
    const attempts = new Map([
      ["to:invoice", attempt()],
      ["to:bc1q", attempt({ finder: { kind: "address", address: "bc1q" } })],
      [
        "user:alice",
        attempt({
          finder: { kind: "user", recipientWalletId: "wallet-alice", username: "alice" },
        }),
      ],
    ])

    await saveSendAttempts(ACCOUNT, attempts)

    expect(await loadSendAttempts(ACCOUNT, NOW)).toEqual(attempts)
  })

  it("removes what it kept once an account holds no attempt", async () => {
    stored({ "to:invoice": attempt() })

    await saveSendAttempts(ACCOUNT, new Map())

    expect(store.has(STORAGE_KEY)).toBe(false)
  })

  it("reads nothing kept as nothing", async () => {
    expect(await loadSendAttempts(ACCOUNT, NOW)).toEqual(new Map())
  })

  it("reads what no longer parses as an object as nothing", async () => {
    stored(["not", "a", "record"])

    expect(await loadSendAttempts(ACCOUNT, NOW)).toEqual(new Map())
  })

  it("drops an attempt past its time without the others", async () => {
    stored({
      "to:fresh": attempt(),
      "to:stale": attempt({ lastSentAtMs: NOW - SEND_ATTEMPTS_TTL_MS }),
    })

    expect([...(await loadSendAttempts(ACCOUNT, NOW)).keys()]).toEqual(["to:fresh"])
  })

  it("tells an attempt's age by the phone's clock when given no other", async () => {
    stored({
      "to:fresh": attempt({ lastSentAtMs: Date.now() }),
      "to:stale": attempt({ lastSentAtMs: Date.now() - SEND_ATTEMPTS_TTL_MS - 1000 }),
    })

    expect([...(await loadSendAttempts(ACCOUNT)).keys()]).toEqual(["to:fresh"])
  })

  const malformed: [string, unknown][] = [
    ["is not an object", "attempt"],
    ["has no key", { ...attempt(), idempotencyKey: 1 }],
    ["has no wallet", { ...attempt(), sendingWalletId: undefined }],
    ["has a time that isn't a number", { ...attempt(), firstSentAtMs: "soon" }],
    ["has a time that isn't finite", { ...attempt(), lookBackFromSec: null }],
    ["has known ids that aren't strings", { ...attempt(), knownTransactionIds: [1] }],
    ["has no known ids", { ...attempt(), knownTransactionIds: "tx-1" }],
    ["has no request", { ...attempt(), request: undefined }],
    [
      "has a request without its amounts",
      { ...attempt(), request: { entered: "SAT:1" } },
    ],
    ["has no finder", { ...attempt(), finder: null }],
    ["has a finder of no kind it knows", { ...attempt(), finder: { kind: "spark" } }],
    [
      "has an invoice finder without its hash",
      { ...attempt(), finder: { kind: "paymentHash" } },
    ],
    ["has an address finder without it", { ...attempt(), finder: { kind: "address" } }],
    [
      "has a user finder without their username",
      { ...attempt(), finder: { kind: "user", recipientWalletId: "wallet-alice" } },
    ],
  ]

  it.each(malformed)("drops an attempt that %s", async (_, value) => {
    stored({ "to:bad": value, "to:good": attempt() })

    expect([...(await loadSendAttempts(ACCOUNT, NOW)).keys()]).toEqual(["to:good"])
  })

  it("reports and throws a read that fails, which is no answer", async () => {
    storageFailure.read = new Error("disk")

    await expect(loadSendAttempts(ACCOUNT, NOW)).rejects.toThrow("disk")
    expect(mockReportError).toHaveBeenCalledWith(
      "Custodial send attempts load",
      storageFailure.read,
    )
  })

  it("reports and throws a write that fails, for the caller to try again", async () => {
    storageFailure.write = new Error("disk full")

    await expect(
      saveSendAttempts(ACCOUNT, new Map([["to:x", attempt()]])),
    ).rejects.toThrow("disk full")
    expect(mockReportError).toHaveBeenCalledWith(
      "Custodial send attempts save",
      storageFailure.write,
    )
  })

  it("reports and throws a removal that fails", async () => {
    storageFailure.write = new Error("disk full")

    await expect(saveSendAttempts(ACCOUNT, new Map())).rejects.toThrow("disk full")
  })
})
