import { readFileSync } from "fs"
import { join } from "path"

import { ctaBottomGap, spacing } from "@app/rne-theme/tokens"

/**
 * The last button of a screen's or sheet's bottom actions ends `ctaBottomGap` (20) above
 * the bottom safe area, and the actions are pinned to the bottom rather than left under
 * the content. The gap replaced 14, 15, 24, 30, 34, 35, 36 and 48, and the "Not now"
 * links' `marginBottom: -15`, which pulled them to 15.
 * The stack is 20 from the sides (was 24 on some screens, content width on the unlock
 * screen) and its buttons are 10 apart (was 12, 15 and 20).
 * The card PIN screens are an allowed exception to the order: their button sits above
 * the keypad, so the keypad is what reaches the bottom. Their sides still follow the rule.
 * The artifact under test is the style source, so source-coupling here is intentional.
 */

const REPO_ROOT = join(__dirname, "..", "..")

// Each file draws its bottom gap once with the token. A gap put back to a literal
// drops the file to zero.
const CTA_GAP_FILES = [
  "app/components/card-screen/card-status-layout.tsx",
  "app/components/error-msg-bottom-sheet/error-msg-bottom-sheet.tsx",
  "app/components/map-component/add-place-panel.tsx",
  "app/components/map-component/place-sheet.tsx",
  "app/components/status-screen-layout/status-screen-layout.tsx",
  "app/components/step-layout/step-layout.tsx",
  "app/custodial/components/two-factor-manual-reset-sheet.tsx",
  "app/screens/accept-t-and-c/accept-t-and-c.tsx",
  "app/screens/authentication-screen/authentication-screen.tsx",
  "app/screens/authentication-screen/login-method-screen.tsx",
  "app/screens/card-screen/card-fee-schedule-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/company-valuation-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/insufficient-balance-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/select-invest-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/term-sheet-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/transfer-invest-screen.tsx",
  "app/screens/card-screen/onboarding/investment-flow/welcome-invest-screen.tsx",
  "app/screens/card-screen/stepped-card-layout.tsx",
  "app/screens/email-login-screen/email-login-initiate.tsx",
  "app/screens/email-registration-screen/email-registration-initiate.tsx",
  "app/screens/error-screen/error-screen.tsx",
  "app/screens/full-onboarding-flow/full-onboarding-flow.tsx",
  "app/screens/get-started-screen/get-started-screen.tsx",
  "app/screens/lightning-address-screen/set-lightning-address-screen.tsx",
  "app/screens/onboarding-screen/onboarding-layout.tsx",
  "app/screens/price/price-history-screen.tsx",
  "app/screens/receive-bitcoin-screen/incoming-transaction-splash/incoming-transaction-splash-overlay.tsx",
  "app/screens/redeem-lnurl-withdrawal-screen/redeem-bitcoin-detail-screen.tsx",
  "app/screens/self-custodial/onboarding/layouts/onboarding-screen-layout.tsx",
  "app/screens/settings-screen/account/multi-account/switch-account.tsx",
  "app/screens/settings-screen/transaction-limits-screen.tsx",
  "app/self-custodial/components/payment-offline-notice.tsx",
]

const TOKEN_USE =
  /^\s*(paddingBottom|marginBottom): (ctaBottomGap|(bottomInset|bottom) \+ ctaBottomGap|ctaBottomGap \+ bottomInset),$/

// The style that holds the buttons, which must add nothing under the token's gap.
const ACTION_STYLES: [string, string][] = [
  ["app/screens/accept-t-and-c/accept-t-and-c.tsx", "buttonsContainer"],
  ["app/screens/card-screen/card-fee-schedule-screen.tsx", "buttonsContainer"],
  [
    "app/screens/card-screen/onboarding/investment-flow/company-valuation-screen.tsx",
    "buttonsContainer",
  ],
  [
    "app/screens/card-screen/onboarding/investment-flow/insufficient-balance-screen.tsx",
    "buttonsContainer",
  ],
  [
    "app/screens/card-screen/onboarding/investment-flow/select-invest-screen.tsx",
    "buttonsContainer",
  ],
  [
    "app/screens/card-screen/onboarding/investment-flow/term-sheet-screen.tsx",
    "buttonsContainer",
  ],
  [
    "app/screens/card-screen/onboarding/investment-flow/transfer-invest-screen.tsx",
    "buttonsContainer",
  ],
  [
    "app/screens/card-screen/onboarding/investment-flow/welcome-invest-screen.tsx",
    "buttonsContainer",
  ],
  ["app/screens/email-login-screen/email-login-initiate.tsx", "buttonsContainer"],
  [
    "app/screens/email-registration-screen/email-registration-initiate.tsx",
    "buttonsContainer",
  ],
  ["app/screens/full-onboarding-flow/full-onboarding-flow.tsx", "buttonContainer"],
  ["app/screens/onboarding-screen/onboarding-layout.tsx", "bottom"],
  ["app/screens/authentication-screen/login-method-screen.tsx", "bottom"],
  ["app/screens/authentication-screen/authentication-screen.tsx", "bottom"],
]

// The last button's own style, which must not add space below it.
const LAST_BUTTON_STYLES: [string, string][] = [
  ["app/screens/authentication-screen/login-method-screen.tsx", "buttonContainer"],
  [
    "app/screens/email-registration-screen/email-registration-initiate.tsx",
    "secondaryButtonContainer",
  ],
  ["app/screens/get-started-screen/get-started-screen.tsx", "secondaryButtonContainer"],
  [
    "app/screens/lightning-address-screen/set-lightning-address-screen.tsx",
    "secondaryButtonContainer",
  ],
  ["app/screens/onboarding-screen/onboarding-layout.tsx", "secondaryButtonContainer"],
]

// Buttons that used to sit under the content wherever it ended.
const PINNED_STYLES: [string, string][] = [
  ["app/screens/error-screen/error-screen.tsx", "buttonsContainer"],
  ["app/screens/price/price-history-screen.tsx", "buttonsContainer"],
  [
    "app/screens/redeem-lnurl-withdrawal-screen/redeem-bitcoin-detail-screen.tsx",
    "buttonsContainer",
  ],
  ["app/screens/settings-screen/transaction-limits-screen.tsx", "buttonsContainer"],
]

// The stack's side padding, which was 24 or missing.
const SIDE_STYLES: [string, string][] = [
  ["app/components/card-screen/card-status-layout.tsx", "bottomSection"],
  ["app/screens/authentication-screen/authentication-screen.tsx", "bottom"],
  ["app/screens/card-screen/pin-screens/card-pin-layout.tsx", "buttonWrapper"],
  ["app/screens/get-started-screen/get-started-screen.tsx", "bottom"],
  ["app/screens/lightning-address-screen/set-lightning-address-screen.tsx", "bottom"],
]

// The space between stacked buttons, set on the stack or on the second button.
const BUTTON_GAPS: [string, string, string][] = [
  ["app/screens/authentication-screen/authentication-screen.tsx", "bottom", "gap"],
  [
    "app/screens/email-registration-screen/email-registration-initiate.tsx",
    "secondaryButtonContainer",
    "marginTop",
  ],
  ["app/screens/error-screen/error-screen.tsx", "buttonsContainer", "gap"],
  [
    "app/screens/get-started-screen/get-started-screen.tsx",
    "secondaryButtonContainer",
    "marginTop",
  ],
  [
    "app/screens/lightning-address-screen/set-lightning-address-screen.tsx",
    "secondaryButtonContainer",
    "marginTop",
  ],
  [
    "app/screens/onboarding-screen/onboarding-layout.tsx",
    "secondaryButtonContainer",
    "marginTop",
  ],
  [
    "app/screens/phone-auth-screen/phone-registration-input.tsx",
    "whatsAppButton",
    "marginBottom",
  ],
]

const BUTTON_FILES = [
  "app/components/atomic/galoy-primary-button/galoy-primary-button.tsx",
  "app/components/atomic/galoy-secondary-button/galoy-secondary-button.tsx",
]

const BOTTOM_SPACING =
  /^\s*(margin|padding|marginVertical|paddingVertical|marginBottom|paddingBottom):/m

const source = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8")

const styleBlock = (file: string, key: string) => {
  const match = source(file).match(
    new RegExp(`^( +)${key}: \\{\\n([\\s\\S]*?)^\\1\\},?$`, "m"),
  )
  if (!match) throw new Error(`${file} has no ${key} style`)
  return match[2]
}

const withoutToken = (block: string) =>
  block
    .split("\n")
    .filter((line) => !TOKEN_USE.test(line))
    .join("\n")

describe("CTA bottom gap", () => {
  it("is 20", () => {
    expect(ctaBottomGap).toBe(20)
    expect(ctaBottomGap).toBe(spacing.xxl)
  })

  CTA_GAP_FILES.forEach((file) => {
    it(`${file} draws its bottom gap with the token`, () => {
      const uses = source(file)
        .split("\n")
        .filter((line) => TOKEN_USE.test(line))
      expect(uses).toHaveLength(1)
    })
  })

  ACTION_STYLES.forEach(([file, key]) => {
    it(`${file} ${key} adds no space under the gap`, () => {
      expect(withoutToken(styleBlock(file, key))).not.toMatch(BOTTOM_SPACING)
    })
  })

  LAST_BUTTON_STYLES.forEach(([file, key]) => {
    it(`${file} ${key} adds no space below the last button`, () => {
      expect(styleBlock(file, key)).not.toMatch(BOTTOM_SPACING)
    })
  })

  PINNED_STYLES.forEach(([file, key]) => {
    it(`${file} ${key} pins the buttons to the bottom`, () => {
      const block = styleBlock(file, key)
      expect(block).toMatch(/^\s*flex: 1,$/m)
      expect(block).toMatch(/^\s*justifyContent: "flex-end",$/m)
    })
  })

  SIDE_STYLES.forEach(([file, key]) => {
    it(`${file} ${key} keeps the buttons 20 from the sides`, () => {
      const block = styleBlock(file, key)
      expect(block).toMatch(/^\s*paddingHorizontal: 20,$/m)
      expect(block).not.toMatch(/alignItems: "center"/)
    })
  })

  BUTTON_GAPS.forEach(([file, key, prop]) => {
    it(`${file} ${key} puts 10 between the buttons`, () => {
      expect(styleBlock(file, key)).toMatch(new RegExp(`^\\s*${prop}: 10,$`, "m"))
    })
  })

  // Figma draws both 50 tall. The secondary was 40, so a stack ending in "Not now"
  // came out 10 shorter than the design.
  BUTTON_FILES.forEach((file) => {
    it(`${file} is at least 50 tall`, () => {
      expect(styleBlock(file, "buttonStyle")).toMatch(/^\s*minHeight: 50,$/m)
    })
  })

  it("the offline notice keeps Retry out of the centred content", () => {
    const file = "app/self-custodial/components/payment-offline-notice.tsx"
    expect(styleBlock(file, "content")).toMatch(/justifyContent: "center"/)
    expect(styleBlock(file, "buttonsContainer")).toMatch(
      /^\s*paddingBottom: ctaBottomGap,$/m,
    )
  })

  it("the card PIN screens keep the keypad below the button", () => {
    const file = "app/screens/card-screen/pin-screens/card-pin-layout.tsx"
    const layout = source(file)
    expect(layout.indexOf("styles.buttonWrapper")).toBeLessThan(
      layout.indexOf("styles.keypadContainer"),
    )
    expect(layout).not.toContain("ctaBottomGap")
  })
})
