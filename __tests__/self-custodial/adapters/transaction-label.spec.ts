import { createSelfCustodialTransactionLabelStore } from "@app/self-custodial/adapters/transaction-label"

let mockLabels: Record<string, string> | undefined
jest.mock("@app/self-custodial/storage/transaction-labels", () => ({
  readTransactionLabels: async () => mockLabels,
  peekTransactionLabels: () => mockLabels,
  writeTransactionLabel: async () => true,
}))

describe("self-custodial transaction label store", () => {
  const store = createSelfCustodialTransactionLabelStore("account-1")

  beforeEach(() => {
    mockLabels = { "tx-1": "Rent" }
  })

  it("answers the payment's own label, or none", async () => {
    expect(await store.load("tx-1")).toBe("Rent")
    expect(await store.load("tx-2")).toBe("")
    expect(store.cached("tx-1")).toBe("Rent")
  })

  it("never reads the map's prototype as a label", async () => {
    expect(await store.load("constructor")).toBe("")
    expect(store.cached("toString")).toBe("")
  })

  it("is undefined while the labels can't be read, or aren't in memory yet", async () => {
    mockLabels = undefined
    expect(await store.load("tx-1")).toBeUndefined()
    expect(store.cached("tx-1")).toBeUndefined()
  })
})
