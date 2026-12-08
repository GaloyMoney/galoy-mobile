import { tornEdgePath } from "@app/screens/send-bitcoin-screen/receipt-torn-edge"

/** Each bite is one arc; its end point is the bite's left foot. */
const biteLeftFeet = (path: string): number[] =>
  [...path.matchAll(/A5\.5 5\.5 0 1 0 ([\d.]+) 18/g)].map((m) => Number(m[1]))

const BITE_HALF_CHORD = Math.sqrt(5.5 ** 2 - 0.5 ** 2)

describe("tornEdgePath", () => {
  it("draws Figma's 20 bites at 320 wide, the first centred at 8", () => {
    const feet = biteLeftFeet(tornEdgePath(320))

    expect(feet).toHaveLength(20)
    expect(Math.min(...feet) + BITE_HALF_CHORD).toBeCloseTo(8)
    expect(Math.max(...feet) + BITE_HALF_CHORD).toBeCloseTo(312)
  })
  ;[300, 335, 372, 400].forEach((width) => {
    it(`keeps the bites whole and centred at ${width} wide`, () => {
      const centers = biteLeftFeet(tornEdgePath(width)).map(
        (foot) => foot + BITE_HALF_CHORD,
      )
      const leftMargin = Math.min(...centers) - 5.5
      const rightMargin = width - (Math.max(...centers) + 5.5)

      expect(leftMargin).toBeGreaterThanOrEqual(2.5)
      expect(leftMargin).toBeCloseTo(rightMargin)
    })
  })

  it("spaces the bites 16 apart", () => {
    const feet = biteLeftFeet(tornEdgePath(372)).sort((a, b) => a - b)
    const gaps = feet.slice(1).map((foot, i) => foot - feet[i])

    gaps.forEach((gap) => expect(gap).toBeCloseTo(16))
  })

  it("draws a plain strip when no bite fits", () => {
    expect(tornEdgePath(10)).toBe("M0 0H10V18H0Z")
  })
})
