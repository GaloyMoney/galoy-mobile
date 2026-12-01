import {
  CARD_TRANSFER_ATTEMPT_TTL_MS,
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
const NOW_MS = 1_800_000_000_000

const topUp: CardTopUpAttempt = {
  intentId: "intent-1",
  destination: "lnbcrt214200n1invoice",
  amountSats: 21420,
  expiresAt: "2026-11-30T20:00:00Z",
  recordedAtMs: NOW_MS,
}

const withdrawal: CardWithdrawalAttempt = {
  idempotencyKey: "key-1",
  amountSats: 21420,
  isReceived: false,
  recordedAtMs: NOW_MS,
}

describe("card transfer attempts", () => {
  beforeEach(() => {
    mockStorage.clear()
    mockGetItem.mockClear()
  })

  describe("a top-up", () => {
    it("is read back as it was kept", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)

      expect(await loadCardTopUpAttempt(ACCOUNT_ID, NOW_MS)).toEqual(topUp)
    })

    it("is nothing once forgotten", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)
      await forgetCardTopUpAttempt(ACCOUNT_ID)

      expect(await loadCardTopUpAttempt(ACCOUNT_ID, NOW_MS)).toBeNull()
    })

    it("is kept for its account only", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)

      expect(await loadCardTopUpAttempt("account-2", NOW_MS)).toBeNull()
      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, NOW_MS)).toBeNull()
    })

    it("lapses a day after it was kept", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, topUp)
      const lapsedAt = NOW_MS + CARD_TRANSFER_ATTEMPT_TTL_MS

      expect(await loadCardTopUpAttempt(ACCOUNT_ID, lapsedAt - 1)).toEqual(topUp)
      expect(await loadCardTopUpAttempt(ACCOUNT_ID, lapsedAt)).toBeNull()
    })

    it("reads what no longer parses as one as nothing", async () => {
      mockStorage.set(
        `cardTransferAttempt:topUp:${ACCOUNT_ID}`,
        JSON.stringify({ intentId: "intent-1" }),
      )

      expect(await loadCardTopUpAttempt(ACCOUNT_ID, NOW_MS)).toBeNull()
    })

    it("throws when it can't be read, rather than reading as nothing", async () => {
      mockGetItem.mockRejectedValueOnce(new Error("disk"))

      await expect(loadCardTopUpAttempt(ACCOUNT_ID, NOW_MS)).rejects.toThrow("disk")
    })

    it("reads as now when no time is given", async () => {
      await saveCardTopUpAttempt(ACCOUNT_ID, { ...topUp, recordedAtMs: Date.now() })

      expect(await loadCardTopUpAttempt(ACCOUNT_ID)).not.toBeNull()
    })
  })

  describe("a withdrawal", () => {
    it("is read back as it was kept", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, NOW_MS)).toEqual(withdrawal)
    })

    it("is nothing once forgotten", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)
      await forgetCardWithdrawalAttempt(ACCOUNT_ID)

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, NOW_MS)).toBeNull()
    })

    it("lapses a day after it was kept while its answer is lost", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, withdrawal)
      const lapsedAt = NOW_MS + CARD_TRANSFER_ATTEMPT_TTL_MS

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, lapsedAt)).toBeNull()
    })

    it("stays kept however old once blink-card left it in review", async () => {
      const received = { ...withdrawal, isReceived: true }
      await saveCardWithdrawalAttempt(ACCOUNT_ID, received)
      const weekLater = NOW_MS + 7 * CARD_TRANSFER_ATTEMPT_TTL_MS

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, weekLater)).toEqual(received)
    })

    it("reads what no longer parses as one as nothing", async () => {
      mockStorage.set(
        `cardTransferAttempt:withdrawal:${ACCOUNT_ID}`,
        JSON.stringify({ idempotencyKey: "key-1", amountSats: "21420" }),
      )

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID, NOW_MS)).toBeNull()
    })

    it("reads as now when no time is given", async () => {
      await saveCardWithdrawalAttempt(ACCOUNT_ID, {
        ...withdrawal,
        recordedAtMs: Date.now(),
      })

      expect(await loadCardWithdrawalAttempt(ACCOUNT_ID)).not.toBeNull()
    })
  })
})
