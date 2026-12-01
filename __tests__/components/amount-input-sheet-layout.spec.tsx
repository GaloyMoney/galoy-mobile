import React from "react"
import { StyleSheet, View } from "react-native"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import {
  AMOUNT_INPUT_KEYPAD_TEST_ID,
  AmountInputScreenUI,
} from "@app/components/amount-input-screen/amount-input-screen-ui"
import theme from "@app/rne-theme/theme"

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: { AmountInputScreen: { setAmount: () => "Set Amount" } },
  }),
}))
jest.mock("@app/utils/haptics", () => ({ haptics: { select: jest.fn() } }))
jest.mock("@app/components/currency-keyboard", () => ({ CurrencyKeyboard: () => null }))
jest.mock("@app/components/atomic/galoy-primary-button", () => ({
  GaloyPrimaryButton: () => null,
}))
jest.mock("@app/components/atomic/currency-pill/currency-pill", () => ({
  CurrencyPill: () => null,
}))
jest.mock("@app/components/atomic/galoy-icon/galoy-icon", () => ({
  GaloyIcon: () => <View />,
}))

const renderSheet = () =>
  render(
    <ThemeProvider theme={theme}>
      <AmountInputScreenUI
        primaryCurrencyCode="USD"
        onKeyPress={() => true}
        onPaste={jest.fn()}
        onClearAmount={jest.fn()}
      />
    </ThemeProvider>,
  )

const keypadTop = () =>
  StyleSheet.flatten(screen.getByTestId(AMOUNT_INPUT_KEYPAD_TEST_ID).props.style)
    .paddingTop

/** The sheet's real style sheet: its keypad sits 10 under the fields on a short phone, as
 *  on the send amount step (blink-wip#2351). */
describe("AmountInputScreenUI layout", () => {
  afterEach(() => {
    mockIsSmallDevice = false
  })

  it("keeps the keypad 14 under the fields on a regular device", () => {
    renderSheet()

    expect(keypadTop()).toBe(14)
  })

  it("brings the keypad up to 10 under the fields on a small device", () => {
    mockIsSmallDevice = true
    renderSheet()

    expect(keypadTop()).toBe(10)
  })
})
