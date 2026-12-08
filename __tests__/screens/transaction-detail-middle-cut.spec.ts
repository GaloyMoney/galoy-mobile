import { middleCutToFit } from "@app/screens/transaction-detail-screen/middle-cut"

const INVOICE =
  "lnbcrt10u1p4305uqpp5cmtacgt7vwgcjdq7mpw6xadkm9tvu369ckkw68spsq2whgp9f8pssp52eyvc48"

describe("middleCutToFit", () => {
  it("keeps a value that fits", () => {
    expect(middleCutToFit({ value: "abc123", width: 200, fontSize: 12 })).toBe("abc123")
  })

  it("cuts the middle of a long value, keeping both ends", () => {
    // 210 / (12 × 0.6) = 29 glyphs: 14 + "…" + 14
    const cut = middleCutToFit({ value: INVOICE, width: 210, fontSize: 12 })

    expect(cut).toBe(`lnbcrt10u1p430…${INVOICE.slice(-14)}`)
    expect(cut).toHaveLength(29)
  })

  it("leaves room to spare rather than filling the width exactly", () => {
    const cut = middleCutToFit({ value: INVOICE, width: 210, fontSize: 12 })

    // Source Sans Bold averages 0.55 em; the cut must stay under the box at that width
    expect(cut.length * 12 * 0.55).toBeLessThan(210)
  })

  it("fits fewer glyphs as the text scales up", () => {
    const normal = middleCutToFit({ value: INVOICE, width: 210, fontSize: 12 })
    const large = middleCutToFit({ value: INVOICE, width: 210, fontSize: 12 * 1.4 })

    expect(large.length).toBeLessThan(normal.length)
  })

  it("shows the whole value until its box has been measured", () => {
    expect(middleCutToFit({ value: INVOICE, width: 0, fontSize: 12 })).toBe(INVOICE)
  })
})
