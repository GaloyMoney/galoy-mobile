import React from "react"
import { it } from "@jest/globals"
import { PressableStateCallbackType, StyleSheet, ViewStyle } from "react-native"
import { ReactTestInstance } from "react-test-renderer"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { Key } from "@app/components/amount-input-screen/number-pad-reducer"
import {
  CURRENCY_KEYBOARD_TEST_ID,
  CurrencyKeyboard,
} from "@app/components/currency-keyboard/currency-keyboard"
import theme from "@app/rne-theme/theme"
import { light } from "@app/rne-theme/colors"

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({ LL: { Accessibility: { deleteKey: () => "Delete" } } }),
}))
jest.mock("@app/utils/haptics", () => ({ haptics: { tap: jest.fn() } }))

type Style = ViewStyle

const style = (node: ReactTestInstance | null | undefined): Style =>
  (StyleSheet.flatten(node?.props.style) as Style | undefined) ?? {}

/** The tappable cell a key's test id sits on. */
const cell = (key: Key) => screen.getByTestId(`Key ${key}`)
/** The bordered key drawn inside it: the first child that carries a border. */
const visibleKey = (key: Key) => {
  const [found] = cell(key).findAll((node) => style(node).borderWidth === 1)
  return found
}
/** The key a cell draws in the given press state, from the Pressable's own render prop. */
const drawnKey = (key: Key, pressed: boolean): Style => {
  let pressable: ReactTestInstance | null = cell(key)
  while (pressable && typeof pressable.props.children !== "function") {
    pressable = pressable.parent
  }
  const draw = pressable?.props.children as (
    state: PressableStateCallbackType,
  ) => React.ReactElement<{ style: unknown }>
  return (StyleSheet.flatten(draw({ pressed }).props.style) as Style) ?? {}
}
/** A cell's inset on each side: the side's own padding, else the shared one. */
const insets = (key: Key) => {
  const { padding, paddingTop, paddingBottom, paddingLeft, paddingRight } = style(
    cell(key),
  )
  return {
    top: paddingTop ?? padding,
    bottom: paddingBottom ?? padding,
    left: paddingLeft ?? padding,
    right: paddingRight ?? padding,
  }
}

const renderKeyboard = () =>
  render(
    <ThemeProvider theme={theme}>
      <CurrencyKeyboard onPress={() => true} />
    </ThemeProvider>,
  )

/**
 * The keys stand 5 apart, but a tap anywhere in a cell lands on its key: each cell is the
 * tap area and draws its key 2.5 in on every side facing another key, so neighbouring tap
 * areas meet (blink-wip#2353).
 */
describe("CurrencyKeyboard layout", () => {
  afterEach(() => {
    mockIsSmallDevice = false
  })

  it("makes the whole cell the tap area, with a middle key drawn 2.5 inside it", () => {
    renderKeyboard()

    expect(style(cell(Key[5]))).toEqual(expect.objectContaining({ flex: 1 }))
    expect(insets(Key[5])).toEqual({ top: 2.5, bottom: 2.5, left: 2.5, right: 2.5 })
    expect(cell(Key[5]).props.hitSlop).toBeUndefined()
  })

  it("leaves no gap between cells or rows, so no tap falls between keys", () => {
    renderKeyboard()

    const keyboard = screen.getByTestId(CURRENCY_KEYBOARD_TEST_ID)
    expect(style(keyboard).gap).toBeUndefined()
    expect(style(keyboard).rowGap).toBeUndefined()
    for (const row of [0, 1, 2, 3].map(
      (index) => `${CURRENCY_KEYBOARD_TEST_ID}-row-${index}`,
    )) {
      expect(style(screen.getByTestId(row)).gap).toBeUndefined()
      expect(style(screen.getByTestId(row)).columnGap).toBeUndefined()
    }
  })

  /** The outer edge gets no inset, so the keys meet the keypad's edges without any
   *  negative margin pulling them out. */
  it("insets the edge keys only on the sides that face another key", () => {
    renderKeyboard()

    expect(insets(Key[1])).toEqual({ top: 0, bottom: 2.5, left: 0, right: 2.5 })
    expect(insets(Key[2])).toEqual({ top: 0, bottom: 2.5, left: 2.5, right: 2.5 })
    expect(insets(Key[3])).toEqual({ top: 0, bottom: 2.5, left: 2.5, right: 0 })
    expect(insets(Key[4])).toEqual({ top: 2.5, bottom: 2.5, left: 0, right: 2.5 })
    expect(insets(Key[6])).toEqual({ top: 2.5, bottom: 2.5, left: 2.5, right: 0 })
    expect(insets(Key.Decimal)).toEqual({ top: 2.5, bottom: 0, left: 0, right: 2.5 })
    expect(insets(Key[0])).toEqual({ top: 2.5, bottom: 0, left: 2.5, right: 2.5 })
    expect(insets(Key.Backspace)).toEqual({ top: 2.5, bottom: 0, left: 2.5, right: 0 })
  })

  it("pulls nothing outside the keypad with a negative margin", () => {
    renderKeyboard()

    const negative = screen
      .getByTestId(CURRENCY_KEYBOARD_TEST_ID)
      .findAll((node) =>
        ["margin", "marginTop", "marginBottom", "marginLeft", "marginRight"].some(
          (side) => Number(style(node)[side as keyof Style] ?? 0) < 0,
        ),
      )
    expect(negative).toHaveLength(0)
  })

  it("draws the border on the visible key, not the tap area", () => {
    renderKeyboard()

    expect(style(cell(Key[5])).borderWidth).toBeUndefined()
    expect(visibleKey(Key[5])).toBeDefined()
  })

  /** The fill shows on the drawn key only, not in the 2.5 margin around it. */
  it("fills the visible key while it is pressed, and never the cell", () => {
    renderKeyboard()

    expect(drawnKey(Key[5], true).backgroundColor).toBe(light.surfaceInteractive)
    expect(drawnKey(Key[5], false).backgroundColor).toBeUndefined()
    expect(style(cell(Key[5])).backgroundColor).toBeUndefined()
  })

  it("keeps the keys 45 tall on a regular device", () => {
    renderKeyboard()

    expect(style(visibleKey(Key[1])).minHeight).toBe(45)
    expect(style(visibleKey(Key.Backspace)).minHeight).toBe(45)
  })

  it("makes every row's keys 38 tall on a small device", () => {
    mockIsSmallDevice = true
    renderKeyboard()

    for (const key of [Key[1], Key[4], Key[7], Key.Decimal, Key[0], Key.Backspace]) {
      expect(style(visibleKey(key)).minHeight).toBe(38)
    }
  })

  /**
   * A row grows with its tallest key, and at a large font size the text keys outgrow their
   * minimum height. Every key fills its cell's height, so the icon-only backspace grows
   * with them instead of sitting short at the top of its cell (blink-wip#2421).
   */
  it.each([
    { size: "regular", isSmall: false },
    { size: "small", isSmall: true },
  ])("draws every key to its cell's full height on a $size device", ({ isSmall }) => {
    mockIsSmallDevice = isSmall
    renderKeyboard()

    const keys = [
      Key[1],
      Key[2],
      Key[3],
      Key[4],
      Key[5],
      Key[6],
      Key[7],
      Key[8],
      Key[9],
      Key.Decimal,
      Key[0],
      Key.Backspace,
    ]
    for (const key of keys) {
      expect(style(visibleKey(key)).flexGrow).toBe(1)
    }
  })

  it("dims a disabled key where it is drawn", () => {
    render(
      <ThemeProvider theme={theme}>
        <CurrencyKeyboard onPress={() => true} disabledKeys={new Set([Key.Decimal])} />
      </ThemeProvider>,
    )

    expect(style(visibleKey(Key.Decimal)).opacity).toBe(0.4)
    expect(style(visibleKey(Key[1])).opacity).toBeUndefined()
  })
})
