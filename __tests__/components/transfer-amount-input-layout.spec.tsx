import React from "react"
import { StyleSheet } from "react-native"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { Key } from "@app/components/amount-input-screen/number-pad-reducer"
import { AmountInputScreenUI } from "@app/components/transfer-amount-input/amount-input-screen-ui"
import theme from "@app/rne-theme/theme"

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({ LL: { Accessibility: { deleteKey: () => "Delete" } } }),
}))
jest.mock("@app/utils/haptics", () => ({ haptics: { tap: jest.fn() } }))

const renderConvertPad = () =>
  render(
    <ThemeProvider theme={theme}>
      <AmountInputScreenUI onKeyPress={() => true} />
    </ThemeProvider>,
  )

/** The height of the bordered key a cell draws. */
const keyHeight = (key: Key) => {
  const [drawn] = screen
    .getByTestId(`Key ${key}`)
    .findAll((node) => StyleSheet.flatten(node.props.style)?.borderWidth === 1)
  return StyleSheet.flatten(drawn.props.style).minHeight
}

/**
 * The Convert screen draws the shared keypad too, so it shortens with every other amount
 * keypad on a short phone (blink-wip#2353).
 */
describe("Convert amount keypad", () => {
  afterEach(() => {
    mockIsSmallDevice = false
  })

  it("keeps its keys 45 tall on a regular device", () => {
    renderConvertPad()

    expect(keyHeight(Key[1])).toBe(45)
    expect(keyHeight(Key.Backspace)).toBe(45)
  })

  it("makes its keys 38 tall on a small device", () => {
    mockIsSmallDevice = true
    renderConvertPad()

    for (const key of [Key[1], Key[4], Key[7], Key.Decimal, Key[0], Key.Backspace]) {
      expect(keyHeight(key)).toBe(38)
    }
  })
})
