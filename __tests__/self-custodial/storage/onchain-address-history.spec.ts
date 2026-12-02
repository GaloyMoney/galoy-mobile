import { it } from "@jest/globals"

import { saveIssuedOnchainAddress } from "@app/self-custodial/storage/onchain-address"
import {
  isIssuedOnchainAddressOf,
  mergeAddressHistory,
  recordIssuedOnchainAddress,
} from "@app/self-custodial/storage/onchain-address-history"

const mockRecordAppError = jest.fn()

jest.mock("@app/utils/error-reporting", () => ({
  recordAppError: (...args: unknown[]) => mockRecordAppError(...args),
}))

const store = new Map<string, string>()
/** `onlyKey` limits a failure to one key, so the record and the history can fail apart. */
const storageFailure: { read?: unknown; write?: unknown; onlyKey?: string } = {}
const failureFor = (kind: "read" | "write", key: string): unknown => {
  const isKeyCovered = !storageFailure.onlyKey || storageFailure.onlyKey === key
  return isKeyCovered ? storageFailure[kind] : undefined
}

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => {
      const failure = failureFor("read", key)
      if (failure) throw failure
      return store.get(key) ?? null
    },
    setItem: async (key: string, value: string) => {
      const failure = failureFor("write", key)
      if (failure) throw failure
      store.set(key, value)
    },
  },
}))

const ACCOUNT_ID = "account-1"
const STORAGE_KEY = `selfCustodialOnchainAddress:${ACCOUNT_ID}`
const HISTORY_KEY = `selfCustodialOnchainAddressHistory:${ACCOUNT_ID}`
/** Synthetic taproot addresses (x-only keys G and 2G), not anyone's wallet. */
const CURRENT_ADDRESS = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"
const OLD_ADDRESS = "bc1pccz8l9zpa47k6vz9gphftsrumpw80rjt3nhnefat4symjhrsnmjsj88cv0"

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

const resetStorage = () => {
  store.clear()
  delete storageFailure.read
  delete storageFailure.write
  delete storageFailure.onlyKey
  jest.clearAllMocks()
}

const storedHistory = () => JSON.parse(store.get(HISTORY_KEY) ?? "null")

describe("recordIssuedOnchainAddress", () => {
  beforeEach(resetStorage)

  it("keeps every address handed out, newest last", async () => {
    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qfirst")
    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qsecond")

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
  })

  it("keeps a bech32 address in lower case, so the same address is never kept twice", async () => {
    await recordIssuedOnchainAddress(ACCOUNT_ID, OLD_ADDRESS.toUpperCase())
    await recordIssuedOnchainAddress(ACCOUNT_ID, OLD_ADDRESS)
    await recordIssuedOnchainAddress(ACCOUNT_ID, "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")

    expect(storedHistory()).toEqual([OLD_ADDRESS, "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"])
  })

  it("writes nothing for the address already newest", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst"]))
    storageFailure.write = new Error("must not write")

    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qfirst")

    expect(storedHistory()).toEqual(["bc1qfirst"])
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("never replaces the history after a failed read", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst", "bc1qsecond"]))
    storageFailure.read = new Error("disk unavailable")

    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qthird")

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "disk unavailable" }),
    )
  })

  it("keeps the history when only the address record cannot be read", async () => {
    store.set(HISTORY_KEY, JSON.stringify(["bc1qfirst"]))
    storageFailure.read = new Error("record unavailable")
    storageFailure.onlyKey = STORAGE_KEY

    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qsecond")

    expect(storedHistory()).toEqual(["bc1qfirst", "bc1qsecond"])
  })

  it.each([
    { name: "unparseable", raw: "not json" },
    { name: "not a list", raw: JSON.stringify({ address: "bc1q" }) },
  ])("replaces a history that is $name", async ({ raw }) => {
    store.set(HISTORY_KEY, raw)

    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qfirst")

    expect(storedHistory()).toEqual(["bc1qfirst"])
  })

  it("reports a failed write without throwing", async () => {
    storageFailure.write = new Error("disk full")

    await expect(
      recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qfirst"),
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

    await recordIssuedOnchainAddress(ACCOUNT_ID, "bc1qfirst")

    expect(mockRecordAppError).toHaveBeenCalledWith(
      new Error(`Onchain address history ${failure} failed: offline`),
    )
  })
})

describe("isIssuedOnchainAddressOf", () => {
  beforeEach(async () => {
    resetStorage()
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: CURRENT_ADDRESS,
      depositMarker: null,
    })
    await recordIssuedOnchainAddress(ACCOUNT_ID, OLD_ADDRESS)
    await recordIssuedOnchainAddress(ACCOUNT_ID, "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")
    await recordIssuedOnchainAddress(ACCOUNT_ID, CURRENT_ADDRESS)
  })

  it("recognises the address on the receive screen", async () => {
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, CURRENT_ADDRESS)).toBe(true)
  })

  it("recognises an address handed out before", async () => {
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, OLD_ADDRESS)).toBe(true)
  })

  it("recognises a bech32 address scanned in upper case", async () => {
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, OLD_ADDRESS.toUpperCase())).toBe(
      true,
    )
  })

  it("compares a base58 address as written", async () => {
    expect(
      await isIssuedOnchainAddressOf(ACCOUNT_ID, "3j98t1wpez73cnmqviecrnyiwrnqrhwnly"),
    ).toBe(false)
  })

  it("does not claim an address it never handed out", async () => {
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, "bc1qsomeoneelse")).toBe(false)
  })

  it("does not claim another account's address", async () => {
    expect(await isIssuedOnchainAddressOf("account-2", CURRENT_ADDRESS)).toBe(false)
  })

  it("still knows the earlier addresses when the address record cannot be read", async () => {
    storageFailure.read = new Error("record unavailable")
    storageFailure.onlyKey = STORAGE_KEY

    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, OLD_ADDRESS)).toBe(true)
  })

  it("still knows the current address when the history cannot be read", async () => {
    storageFailure.read = new Error("history unavailable")
    storageFailure.onlyKey = HISTORY_KEY

    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, CURRENT_ADDRESS)).toBe(true)
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, OLD_ADDRESS)).toBe(false)
  })

  it("lets the send through when nothing can be read", async () => {
    storageFailure.read = new Error("disk unavailable")

    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, CURRENT_ADDRESS)).toBe(false)
  })

  it("knows the current address of a wallet that had one before the history was kept", async () => {
    resetStorage()
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: CURRENT_ADDRESS,
      depositMarker: null,
    })

    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, CURRENT_ADDRESS)).toBe(true)
    expect(await isIssuedOnchainAddressOf(ACCOUNT_ID, OLD_ADDRESS)).toBe(false)
  })
})
