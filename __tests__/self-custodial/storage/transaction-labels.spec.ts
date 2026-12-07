import {
  peekTransactionLabels,
  preloadTransactionLabels,
  readTransactionLabels,
  removeTransactionLabels,
  resetTransactionLabelsCacheForTests,
  writeTransactionLabel,
} from "@app/self-custodial/storage/transaction-labels"

const mockRecordAppError = jest.fn()
jest.mock("@app/utils/error-reporting", () => ({
  recordAppError: (...args: unknown[]) => mockRecordAppError(...args),
}))

/** Reversible stand-in for AES-GCM: the "ciphertext" carries its key, so a wrong key fails. */
jest.mock("@app/utils/crypto", () => ({
  generateRandomHexKey: () => "key-1",
  encryptAesGcm: (plainText: string, key: string) => ({
    iv: "iv",
    data: JSON.stringify({ key, plainText }),
  }),
  decryptAesGcm: ({ data, key }: { data: string; key: string }) => {
    const parsed = JSON.parse(data)
    if (parsed.key !== key) throw new Error("auth tag mismatch")
    return parsed.plainText
  },
}))

const keychain = new Map<string, string>()
let keychainFails = false
let keychainReads = 0
jest.mock("@app/utils/storage/secure-store", () => ({
  secureRead: async (slot: string) => {
    keychainReads += 1
    if (keychainFails) return { status: "failed", err: new Error("locked") }
    const value = keychain.get(slot)
    return value ? { status: "found", value } : { status: "absent" }
  },
  secureWrite: async (slot: string, value: string) => {
    keychain.set(slot, value)
    return true
  },
  secureRemove: async (slot: string) => keychain.delete(slot),
}))

const files = new Map<string, string>()
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => files.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      files.set(key, value)
    },
    removeItem: async (key: string) => {
      files.delete(key)
    },
  },
}))

const ACCOUNT = "account-1"
const FILE = `selfCustodialTransactionLabels:${ACCOUNT}`
const KEY_SLOT = `selfCustodialTransactionLabelsKey:${ACCOUNT}`

describe("self-custodial transaction labels", () => {
  beforeEach(() => {
    keychain.clear()
    files.clear()
    keychainFails = false
    keychainReads = 0
    mockRecordAppError.mockClear()
    resetTransactionLabelsCacheForTests()
  })

  /** What a fresh launch sees: only the device's storage, nothing read yet. */
  const relaunch = () => resetTransactionLabelsCacheForTests()

  it("reads back what it wrote, and never stores the text in the clear", async () => {
    expect(await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")).toBe(true)

    expect(await readTransactionLabels(ACCOUNT)).toEqual({ "tx-1": "Rent" })
    expect(keychain.get(KEY_SLOT)).toBe("key-1")
    expect(JSON.parse(files.get(FILE) ?? "{}").iv).toBe("iv")
  })

  it("keeps each account's labels apart", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
    await writeTransactionLabel("account-2", "tx-1", "Coffee")

    expect(await readTransactionLabels(ACCOUNT)).toEqual({ "tx-1": "Rent" })
    expect(await readTransactionLabels("account-2")).toEqual({ "tx-1": "Coffee" })
  })

  it("removes a label when it is emptied", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
    await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")

    await writeTransactionLabel(ACCOUNT, "tx-1", "")

    expect(await readTransactionLabels(ACCOUNT)).toEqual({ "tx-2": "Coffee" })
  })

  it("lands two quick edits in order, neither over the other", async () => {
    await Promise.all([
      writeTransactionLabel(ACCOUNT, "tx-1", "Rent"),
      writeTransactionLabel(ACCOUNT, "tx-2", "Coffee"),
    ])

    expect(await readTransactionLabels(ACCOUNT)).toEqual({
      "tx-1": "Rent",
      "tx-2": "Coffee",
    })
  })

  it("is unavailable while the keychain can't be read, and writes nothing (L6)", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
    const before = files.get(FILE)
    keychainFails = true
    relaunch()

    expect(await readTransactionLabels(ACCOUNT)).toBeUndefined()
    expect(await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")).toBe(false)
    expect(files.get(FILE)).toBe(before)
    expect(keychain.get(KEY_SLOT)).toBe("key-1")
  })

  it("drops a file whose key is gone and starts again (L7)", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
    keychain.clear()
    relaunch()

    expect(await readTransactionLabels(ACCOUNT)).toEqual({})
    expect(files.has(FILE)).toBe(false)

    expect(await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")).toBe(true)
    expect(await readTransactionLabels(ACCOUNT)).toEqual({ "tx-2": "Coffee" })
  })

  it("records a file that won't decrypt and never writes over it (L8)", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
    const before = files.get(FILE)
    keychain.set(KEY_SLOT, "another-key")
    relaunch()

    expect(await readTransactionLabels(ACCOUNT)).toBeUndefined()
    expect(mockRecordAppError).toHaveBeenCalled()
    expect(await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")).toBe(false)
    expect(files.get(FILE)).toBe(before)
  })

  it("creates no key just to remove a label that was never stored", async () => {
    expect(await writeTransactionLabel(ACCOUNT, "tx-1", "")).toBe(true)

    expect(keychain.size).toBe(0)
    expect(files.size).toBe(0)
  })

  it("erases the labels and their key with the wallet", async () => {
    await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")

    await removeTransactionLabels(ACCOUNT)

    expect(files.has(FILE)).toBe(false)
    expect(keychain.has(KEY_SLOT)).toBe(false)
    expect(peekTransactionLabels(ACCOUNT)).toBeUndefined()
  })

  describe("the session cache", () => {
    it("holds nothing until the labels are read", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      relaunch()

      expect(peekTransactionLabels(ACCOUNT)).toBeUndefined()

      await preloadTransactionLabels(ACCOUNT)

      expect(peekTransactionLabels(ACCOUNT)).toEqual({ "tx-1": "Rent" })
    })

    it("reads the keychain once a session, however many screens ask", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      relaunch()
      keychainReads = 0

      await Promise.all([
        preloadTransactionLabels(ACCOUNT),
        readTransactionLabels(ACCOUNT),
        readTransactionLabels(ACCOUNT),
      ])
      await readTransactionLabels(ACCOUNT)

      expect(keychainReads).toBe(1)
    })

    it("never keeps the key: a write reads it from the keychain again", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      keychainReads = 0

      await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")

      expect(keychainReads).toBe(1)
    })

    it("lets no read that started before a write put the old labels back", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      relaunch()

      const preload = preloadTransactionLabels(ACCOUNT)
      await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")
      await preload

      expect(peekTransactionLabels(ACCOUNT)).toEqual({ "tx-1": "Rent", "tx-2": "Coffee" })
    })

    it("keeps every write in step", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      await writeTransactionLabel(ACCOUNT, "tx-2", "Coffee")
      await writeTransactionLabel(ACCOUNT, "tx-1", "")

      expect(peekTransactionLabels(ACCOUNT)).toEqual({ "tx-2": "Coffee" })
    })

    it("keeps nothing it couldn't read, and tries again next time", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      relaunch()
      keychainFails = true

      await preloadTransactionLabels(ACCOUNT)
      expect(peekTransactionLabels(ACCOUNT)).toBeUndefined()

      keychainFails = false
      expect(await readTransactionLabels(ACCOUNT)).toEqual({ "tx-1": "Rent" })
    })

    it("erases after a save still landing, so the save can't bring the labels back", async () => {
      const save = writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      const removal = removeTransactionLabels(ACCOUNT)
      await Promise.all([save, removal])

      expect(files.has(FILE)).toBe(false)
      expect(keychain.has(KEY_SLOT)).toBe(false)
      expect(peekTransactionLabels(ACCOUNT)).toBeUndefined()
    })

    it("drops a read still in flight when the wallet is erased", async () => {
      await writeTransactionLabel(ACCOUNT, "tx-1", "Rent")
      relaunch()

      const preload = preloadTransactionLabels(ACCOUNT)
      await removeTransactionLabels(ACCOUNT)
      await preload

      expect(peekTransactionLabels(ACCOUNT)).toBeUndefined()
    })
  })
})
