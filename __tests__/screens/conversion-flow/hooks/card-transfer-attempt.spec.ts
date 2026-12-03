import {
  CardTopUpAttempt,
  CardWithdrawalAttempt,
  forgetCardTopUpAttempt,
  forgetCardWithdrawalAttempt,
  loadCardTopUpAttempt,
  loadCardWithdrawalAttempt,
  saveCardTopUpAttempt,
  saveCardWithdrawalAttempt,
} from "@app/screens/conversion-flow/hooks/card-transfer-attempt"

/** The phone's storage, kept in memory across the test like the real one across launches. */
const mockStorage = new Map<string, string>()
const mockGetItem = jest.fn((key: string) =>
  Promise.resolve(mockStorage.get(key) ?? null),
)
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: (key: string) => mockGetItem(key),
    setItem: async (key: string, value: string) => {
      mockStorage.set(key, value)
    },
    removeItem: async (key: string) => {
      mockStorage.delete(key)
    },
  },
}))

const ACCOUNT_ID = "account-1"
const DAY_MS = 24 * 60 * 60 * 1000

const topUp: CardTopUpAttempt = {
  intentId: "intent-1",
  destination: "lnbcrt214200n1invoice",
  amountSats: 21420,
  expiresAt: "2026-11-30T20:00:00Z",
  walletId: "btc-wallet-id",
}

const withdrawal: CardWithdrawalAttempt = {
  idempotencyKey: "key-1",
  amountSats: 21420,
  isReceived: false,
}

describe("card transfer attempts", () => {
  beforeEach(() => {
    mockStorage.clear()
    mockGetItem.mockClear()
  })

  /** Reads what's kept as it would be read days from now. */
  const daysLater = async <T>(read: () => Promise<T>): Promise<T> => {
    const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 7 * DAY_MS)
    try {
      return await read()
    } finally {
      now.mockRestore()
    }
  }

  describe("a top-up", () => {
    it("is read back as it was kept", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)

      expect(await loadCardTopUpAttempt(ACCOUNT_ID)).toEqual(topUp)
    })

    it("is nothing once forgotten", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)
      await forgetCardTopUpAttempt(ACCOUNT_ID)

      expect(await loadCardTopUpAttempt(ACCOUNT_ID)).toBeNull()
    })

    it("is kept for its account only", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)

      expect(await loadCardTopUpAttempt("account-2")).toBeNull()
      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID)).toBeNull()
    })

    it("stays kept however old until its outcome forgets it", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)

      expect(await daysLater(() => loadCardTopUpAttempt(ACCOUNT_ID))).toEqual(topUp)
    })

    it("reads what no longer parses as one as nothing", async () => {
      mockStorage.set(
        `cardTransferAttempt:topUp:${ACCOUNT_ID}`,
        JSON.stringify({ intentId: "intent-1" }),
      )

      expect(await loadCardTopUpAttempt(ACCOUNT_ID)).toBeNull()
    })

    it("throws when it can't be read, rather than reading as nothing", async () => {
      mockGetItem.mockRejectedValueOnce(new Error("disk"))

      await expect(loadCardTopUpAttempt(ACCOUNT_ID)).rejects.toThrow("disk")
    })
  })

  describe("a withdrawal", () => {
    it("is read back as it was kept", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID)).toEqual(withdrawal)
    })

    it("is nothing once forgotten", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)
      await forgetCardWithdrawalAttempt(ACCOUNT_ID)

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID)).toBeNull()
    })

    it("stays kept however old while its answer is lost", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)

      expect(await daysLater(() => loadCardWithdrawalAttempt(ACCOUNT_ID))).toEqual(
        withdrawal,
      )
    })

    it("stays kept however old once blink-card left it in review", async () => {
      const received = { ...withdrawal, isReceived: true }
      await saveCardWithdrawalAttempt(ACCOUNT_ID, received)

      expect(await daysLater(() => loadCardWithdrawalAttempt(ACCOUNT_ID))).toEqual(
        received,
      )
    })

    it("reads what no longer parses as one as nothing", async () => {
      mockStorage.set(
        `cardTransferAttempt:withdrawal:${ACCOUNT_ID}`,
        JSON.stringify({ idempotencyKey: "key-1", amountSats: "21420" }),
      )

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID)).toBeNull()
    })
  })
})
