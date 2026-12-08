import {
  hasSeenTransactionLabelNotice,
  markTransactionLabelNoticeSeen,
} from "@app/self-custodial/storage/transaction-label-notice"

const files = new Map<string, string>()
let readFails = false
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => {
      if (readFails) throw new Error("storage unavailable")
      return files.get(key) ?? null
    },
    setItem: async (key: string, value: string) => {
      files.set(key, value)
    },
  },
}))

describe("transaction label notice flag", () => {
  beforeEach(() => {
    files.clear()
    readFails = false
  })

  it("is unseen on a fresh install, and seen once marked", async () => {
    expect(await hasSeenTransactionLabelNotice()).toBe(false)

    await markTransactionLabelNoticeSeen()

    expect(await hasSeenTransactionLabelNotice()).toBe(true)
  })

  it("answers seen when storage can't be read, so it never nags", async () => {
    readFails = true

    expect(await hasSeenTransactionLabelNotice()).toBe(true)
  })
})
