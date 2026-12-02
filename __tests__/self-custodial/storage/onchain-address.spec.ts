import { it } from "@jest/globals"
import { WalletCurrency } from "@app/graphql/generated"
import {
  isIssuedOnchainAddressOf,
  latestOnchainReceiptId,
  loadIssuedOnchainAddress,
  mergeAddressHistory,
  mergeSeenPendingDepositIds,
  readIssuedOnchainAddress,
  recordIssuedOnchainAddress,
  saveIssuedOnchainAddress,
} from "@app/self-custodial/storage/onchain-address"
import {
  NormalizedTransaction,
  PaymentType,
  TransactionDirection,
  TransactionStatus,
} from "@app/types/transaction"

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

const tx = (
  id: string,
  paymentType: PaymentType,
  direction: TransactionDirection,
): NormalizedTransaction => ({
  id,
  amount: { amount: 1000, currency: WalletCurrency.Btc, currencyCode: "BTC" },
  direction,
  status: TransactionStatus.Completed,
  timestamp: 1_700_000_000,
  paymentType,
})

describe("latestOnchainReceiptId", () => {
  it("returns null when there are no transactions", () => {
    expect(latestOnchainReceiptId([])).toBeNull()
  })

  it("returns the newest incoming on-chain transaction id", () => {
    const transactions = [
      tx("onchain-new", PaymentType.Onchain, TransactionDirection.Receive),
      tx("onchain-old", PaymentType.Onchain, TransactionDirection.Receive),
    ]

    expect(latestOnchainReceiptId(transactions)).toBe("onchain-new")
  })

  it("ignores on-chain sends and lightning receipts", () => {
    const transactions = [
      tx("onchain-send", PaymentType.Onchain, TransactionDirection.Send),
      tx("ln-receive", PaymentType.Lightning, TransactionDirection.Receive),
      tx("onchain-receive", PaymentType.Onchain, TransactionDirection.Receive),
    ]

    expect(latestOnchainReceiptId(transactions)).toBe("onchain-receive")
  })

  it("returns null when the wallet has only sent on-chain", () => {
    expect(
      latestOnchainReceiptId([
        tx("onchain-send", PaymentType.Onchain, TransactionDirection.Send),
      ]),
    ).toBeNull()
  })
})

describe("mergeSeenPendingDepositIds", () => {
  it("starts from nothing when no ids were stored", () => {
    expect(mergeSeenPendingDepositIds(undefined, ["a", "b"])).toEqual(["a", "b"])
  })

  it("adds only ids that are new", () => {
    expect(mergeSeenPendingDepositIds(["a"], ["a", "b"])).toEqual(["a", "b"])
  })

  it("never forgets an id just because the listing came back empty", () => {
    // The listing resolves empty on failure too, so shrinking to match it would let
    // the same deposits trigger a rotation all over again.
    expect(mergeSeenPendingDepositIds(["a", "b"], [])).toEqual(["a", "b"])
  })

  it("keeps the 50 most recent ids", () => {
    const stored = Array.from({ length: 50 }, (_, i) => `stored-${i}`)

    const merged = mergeSeenPendingDepositIds(stored, ["fresh"])

    expect(merged).toHaveLength(50)
    expect(merged[0]).toBe("stored-1")
    expect(merged[49]).toBe("fresh")
  })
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

describe("issued onchain address record", () => {
  beforeEach(() => {
    store.clear()
    delete storageFailure.read
    delete storageFailure.write
    jest.clearAllMocks()
  })

  it("round-trips an address and its deposit marker", async () => {
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: "bc1qaddress",
      depositMarker: "onchain-1",
    })

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toEqual({
      address: "bc1qaddress",
      depositMarker: "onchain-1",
    })
  })

  it("keeps a null marker for a wallet that has never received", async () => {
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: "bc1qaddress",
      depositMarker: null,
    })

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toEqual({
      address: "bc1qaddress",
      depositMarker: null,
    })
  })

  it("returns null when no record was ever written", async () => {
    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toBeNull()
  })

  it("keys records per account", async () => {
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: "bc1qaccount1",
      depositMarker: null,
    })
    await saveIssuedOnchainAddress("account-2", {
      address: "bc1qaccount2",
      depositMarker: null,
    })

    expect((await loadIssuedOnchainAddress(ACCOUNT_ID))?.address).toBe("bc1qaccount1")
    expect((await loadIssuedOnchainAddress("account-2"))?.address).toBe("bc1qaccount2")
  })

  it("treats unparseable stored data as no record", async () => {
    store.set(STORAGE_KEY, "{not json")

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toBeNull()
  })

  it("treats a record of the wrong shape as no record", async () => {
    store.set(STORAGE_KEY, JSON.stringify({ address: 42 }))

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toBeNull()
  })

  const malformed: [string, unknown][] = [
    ["a missing marker key", { address: "bc1q" }],
    ["a non-string marker", { address: "bc1q", depositMarker: 7 }],
    ["a non-object payload", "just a string"],
    ["null", null],
  ]

  malformed.forEach(([label, payload]) => {
    it(`treats ${label} as no record`, async () => {
      store.set(STORAGE_KEY, JSON.stringify(payload))

      expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toBeNull()
    })
  })

  it("round-trips the unclaimed deposits it has rotated for", async () => {
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: "bc1qaddress",
      depositMarker: null,
      seenPendingDepositIds: ["txid-1:0", "txid-2:1"],
    })

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toEqual({
      address: "bc1qaddress",
      depositMarker: null,
      seenPendingDepositIds: ["txid-1:0", "txid-2:1"],
    })
  })

  it("still reads a record written before deposits were tracked", async () => {
    store.set(STORAGE_KEY, JSON.stringify({ address: "bc1qold", depositMarker: "tx-1" }))

    expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toEqual({
      address: "bc1qold",
      depositMarker: "tx-1",
      seenPendingDepositIds: undefined,
    })
  })

  const malformedIds: [string, unknown][] = [
    ["not an array", "txid-1:0"],
    ["an array of the wrong type", [7, { id: "txid-1:0" }]],
  ]

  malformedIds.forEach(([label, seenPendingDepositIds]) => {
    // Rejecting the whole record here would read as "no address issued yet", which
    // turns the reuse detection off entirely — a far worse outcome than losing a list.
    it(`keeps the record when the deposit ids are ${label}`, async () => {
      store.set(
        STORAGE_KEY,
        JSON.stringify({ address: "bc1q", depositMarker: "tx-1", seenPendingDepositIds }),
      )

      expect(await loadIssuedOnchainAddress(ACCOUNT_ID)).toEqual({
        address: "bc1q",
        depositMarker: "tx-1",
        seenPendingDepositIds: undefined,
      })
    })
  })

  it("reports an unreadable store instead of throwing", async () => {
    storageFailure.read = new Error("storage read exploded")

    await expect(loadIssuedOnchainAddress(ACCOUNT_ID)).resolves.toBeNull()
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "storage read exploded" }),
    )
  })

  it("describes a non-Error read failure", async () => {
    storageFailure.read = "read blew up"

    await expect(loadIssuedOnchainAddress(ACCOUNT_ID)).resolves.toBeNull()
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Issued onchain address read failed: read blew up",
      }),
    )
  })

  it("describes a non-Error write failure", async () => {
    storageFailure.write = "write blew up"

    await saveIssuedOnchainAddress(ACCOUNT_ID, { address: "bc1q", depositMarker: null })

    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Issued onchain address write failed: write blew up",
      }),
    )
  })

  it("swallows a write failure so the address on screen still stands", async () => {
    storageFailure.write = new Error("storage write exploded")

    await expect(
      saveIssuedOnchainAddress(ACCOUNT_ID, { address: "bc1q", depositMarker: null }),
    ).resolves.toBe(false)
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "storage write exploded" }),
    )
  })

  it("says the record was written when the write lands", async () => {
    await expect(
      saveIssuedOnchainAddress(ACCOUNT_ID, { address: "bc1q", depositMarker: null }),
    ).resolves.toBe(true)
  })

  /** A failed read must not pass for "no record": the address it hides may be the one
   *  the SDK hands back, and telling them apart is what keeps a visit from counting. */
  describe("telling a missing record from an unreadable one", () => {
    it("reads a missing record as none issued", async () => {
      await expect(readIssuedOnchainAddress(ACCOUNT_ID)).resolves.toEqual({
        ok: true,
        issued: null,
      })
    })

    it("reads a stored record", async () => {
      await saveIssuedOnchainAddress(ACCOUNT_ID, { address: "bc1q", depositMarker: "m" })

      await expect(readIssuedOnchainAddress(ACCOUNT_ID)).resolves.toEqual({
        ok: true,
        issued: { address: "bc1q", depositMarker: "m", seenPendingDepositIds: undefined },
      })
    })

    it("reads a record of the wrong shape as none issued, for the next save to replace", async () => {
      store.set(STORAGE_KEY, JSON.stringify({ address: 42 }))

      await expect(readIssuedOnchainAddress(ACCOUNT_ID)).resolves.toEqual({
        ok: true,
        issued: null,
      })
    })

    /** Bytes that do not parse may be a record cut short mid-write: nothing can be said
     *  about the address it held. */
    it("says so when the stored bytes do not parse", async () => {
      store.set(STORAGE_KEY, "{not json")

      await expect(readIssuedOnchainAddress(ACCOUNT_ID)).resolves.toEqual({ ok: false })
    })

    it("says so when the store cannot be read", async () => {
      storageFailure.read = new Error("storage read exploded")

      await expect(readIssuedOnchainAddress(ACCOUNT_ID)).resolves.toEqual({ ok: false })
      expect(mockRecordAppError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "storage read exploded" }),
      )
    })
  })
})
