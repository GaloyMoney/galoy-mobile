import { it } from "@jest/globals"

import {
  appendToAddressHistory,
  includesAddress,
  loadAddressHistory,
  mergeAddressHistory,
} from "@app/self-custodial/storage/onchain-address-history"

const mockRecordAppError = jest.fn()

jest.mock("@app/utils/error-reporting", () => ({
  recordAppError: (...args: unknown[]) => mockRecordAppError(...args),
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
  },
}))

const ACCOUNT_ID = "account-1"
const HISTORY_KEY = `selfCustodialOnchainAddressHistory:${ACCOUNT_ID}`
/** A synthetic taproot address (x-only key 2G), not anyone's wallet. */
const BECH32_ADDRESS = "bc1pccz8l9zpa47k6vz9gphftsrumpw80rjt3nhnefat4symjhrsnmjsj88cv0"
const BASE58_ADDRESS = "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"

const storedHistory = () => JSON.parse(store.get(HISTORY_KEY) ?? "null")

beforeEach(() => {
  store.clear()
  delete storageFailure.read
  delete storageFailure.write
  jest.clearAllMocks()
})

describe("mergeAddressHistory", () => {
  it("starts the history with the first address an account gets", () => {
    expect(mergeAddressHistory([], "bc1qfirst")).toEqual(["bc1qfirst"])
  })

  it("adds a new address as the newest", () => {
    expect(mergeAddressHistory(["bc1qfirst"], "bc1qsecond")).toEqual([
      "bc1qfirst",
      "bc1qsecond",
    ])
  })

  it("moves an address handed out again to the end instead of repeating it", () => {
    expect(mergeAddressHistory(["bc1qfirst", "bc1qsecond"], "bc1qfirst")).toEqual([
      "bc1qsecond",
      "bc1qfirst",
    ])
  })

  it("keeps the 50 most recent addresses", () => {
    const history = Array.from({ length: 50 }, (_, i) => `bc1q${i}`)

    const merged = mergeAddressHistory(history, "bc1qnext")

    expect(merged).toHaveLength(50)
    expect(merged[0]).toBe("bc1q1")
    expect(merged[49]).toBe("bc1qnext")
  })
})

describe("includesAddress", () => {
  it("finds a bech32 address written in upper case", () => {
    expect(includesAddress([BECH32_ADDRESS], BECH32_ADDRESS.toUpperCase())).toBe(true)
  })

  it("compares a base58 address as written", () => {
    expect(includesAddress([BASE58_ADDRESS], BASE58_ADDRESS)).toBe(true)
    expect(includesAddress([BASE58_ADDRESS], BASE58_ADDRESS.toLowerCase())).toBe(false)
  })

  it("does not find an address that isn't there", () => {
    expect(includesAddress([BECH32_ADDRESS], "bc1qsomeoneelse")).toBe(false)
  })
})

describe("appendToAddressHistory", () => {
  it("adds the addresses in order, the last one newest, in one write", async () => {
    await appendToAddressHistory(ACCOUNT_ID, ["bc1qfirst"])
    await appendToAddressHistory(ACCOUNT_ID, ["bc1qsecond", "bc1qthird"])

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond", "bc1qthird"])
  })

  it("keeps a bech32 address in lower case, so the same address is never kept twice", async () => {
    await appendToAddressHistory(ACCOUNT_ID, [BECH32_ADDRESS.toUpperCase()])
    await appendToAddressHistory(ACCOUNT_ID, [BECH32_ADDRESS, BASE58_ADDRESS])

    expect(storedHistory()).toEqual([BECH32_ADDRESS, BASE58_ADDRESS])
  })

  it("writes nothing when the addresses are already the newest", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst", "bc1qsecond"]))
    storageFailure.write = new Error("must not write")

    await appendToAddressHistory(ACCOUNT_ID, ["bc1qfirst", "bc1qsecond"])

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("never replaces the history after a failed read", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst", "bc1qsecond"]))
    storageFailure.read = new Error("disk unavailable")

    await appendToAddressHistory(ACCOUNT_ID, ["bc1qthird"])

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "disk unavailable" }),
    )
  })

  it.each([
    { name: "unparseable", raw: "not json" },
    { name: "not a list", raw: JSON.stringify({ address: "bc1q" }) },
  ])("replaces a history that is $name", async ({ raw }) => {
    store.set(HISTORY_KEY, raw)

    await appendToAddressHistory(ACCOUNT_ID, ["bc1qfirst"])

    expect(storedHistory()).toEqual(["bc1qfirst"])
  })

  it("drops entries that aren't addresses", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst", 7, null]))

    await appendToAddressHistory(ACCOUNT_ID, ["bc1qsecond"])

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
  })

  it("reports a failed write without throwing", async () => {
    storageFailure.write = new Error("disk full")

    await expect(
      appendToAddressHistory(ACCOUNT_ID, ["bc1qfirst"]),
    ).resolves.toBeUndefined()
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "disk full" }),
    )
  })

  it.each([
    { name: "read", failure: "read" as const },
    { name: "write", failure: "write" as const },
  ])("describes a $name failure that is not an Error", async ({ failure }) => {
    storageFailure[failure] = "offline"

    await appendToAddressHistory(ACCOUNT_ID, ["bc1qfirst"])

    expect(mockRecordAppError).toHaveBeenCalledWith(
      new Error(`Onchain address history ${failure} failed: offline`),
    )
  })
})

describe("loadAddressHistory", () => {
  it("reads the stored history", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst", "bc1qsecond"]))

    expect(await loadAddressHistory(ACCOUNT_ID)).toEqual(["bc1qfirst", "bc1qsecond"])
  })

  it("reads a history that was never written as empty", async () => {
    expect(await loadAddressHistory(ACCOUNT_ID)).toEqual([])
  })

  it("reads an unreadable history as empty", async () => {
    storageFailure.read = new Error("disk unavailable")

    expect(await loadAddressHistory(ACCOUNT_ID)).toEqual([])
  })
})
