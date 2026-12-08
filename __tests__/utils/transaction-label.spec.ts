import { sanitizeTransactionLabel } from "@app/utils/transaction-label"

describe("sanitizeTransactionLabel", () => {
  it("trims the ends", () => {
    expect(sanitizeTransactionLabel("  Rent  ")).toBe("Rent")
  })

  it("keeps a pasted label on one line", () => {
    expect(sanitizeTransactionLabel("Rent\nfor\r\nMarch\tflat")).toBe(
      "Rent for March flat",
    )
  })

  it("drops invisible and direction-changing characters", () => {
    expect(sanitizeTransactionLabel("Re\u200bnt \u202eexe.txt")).toBe("Rent exe.txt")
  })

  it("normalises accents to one form", () => {
    expect(sanitizeTransactionLabel("Cafe\u0301")).toBe("Caf\u00e9")
  })

  it("keeps at most 140 characters, counting an emoji as one", () => {
    expect(Array.from(sanitizeTransactionLabel("🍕".repeat(150)))).toHaveLength(140)
  })

  it("stores what the user wrote, unescaped", () => {
    expect(sanitizeTransactionLabel("=SUM(A1)")).toBe("=SUM(A1)")
  })
})
