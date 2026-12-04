import { it } from "@jest/globals"
import { destinationKeyOf } from "@app/utils/send-destination-key"

describe("destinationKeyOf", () => {
  it.each([
    [
      "a bech32 destination scanned upper case",
      "LNBC1QQQSYQCYQ5RQWZQF",
      "lnbc1qqqsyqcyq5rqwzqf",
    ],
    ["a bech32 address with spaces around it", "  bc1qxyz  ", "bc1qxyz"],
    ["a Lightning address's domain", "Alice@Blink.SV", "Alice@blink.sv"],
  ])("takes %s for one destination", (_, given, expected) => {
    expect(destinationKeyOf(given)).toBe(expected)
  })

  it.each([
    ["a base58 address", "1BoatSLRHtKNngkdXEeobR76b53LETtpyT"],
    ["a mixed-case bech32 look-alike", "Bc1Qxyz"],
    ["a URL path", "https://example.com/Pay/Alice"],
  ])("keeps the case of %s, which can name another recipient", (_, given) => {
    expect(destinationKeyOf(given)).toBe(given)
  })
})
