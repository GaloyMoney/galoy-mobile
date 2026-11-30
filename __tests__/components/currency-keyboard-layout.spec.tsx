import React from "react"
import { StyleSheet } from "react-native"
import { ReactTestInstance } from "react-test-renderer"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { Key } from "@app/components/amount-input-screen/number-pad-reducer"
import { CurrencyKeyboard } from "@app/components/currency-keyboard/currency-keyboard"
import theme from "@app/rne-theme/theme"

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({ LL: { Accessibility: { deleteKey: () => "Delete" } } }),
}))
jest.mock("@app/utils/haptics", () => ({ haptics: { tap: jest.fn() } }))

const style = (node: ReactTestInstance | null | undefined) =>
  StyleSheet.flatten(node?.props.style) ?? {}

/** The tappable cell a key's test id sits on. */
const cell = (key: Key) => screen.getByTestId(`Key ${key}`)
/** The bordered key drawn inside it: the first child that carries a border. */
const visibleKey = (key: Key) => {
  const [found] = cell(key).findAll((node) => style(node).borderWidth === 1)
  return found
}

/** The nearest view above a node whose style passes the test. */
const ancestor = (
  node: ReactTestInstance,
  test: (nodeStyle: ReturnType<typeof style>) => boolean,
) => {
  for (let at = node.parent; at; at = at.parent) if (test(style(at))) return at
  return undefined
}
const rowOf = (key: Key) =>
  ancestor(cell(key), (nodeStyle) => nodeStyle.flexDirection === "row")

const renderKeyboard = () =>
  render(
    <ThemeProvider theme={theme}>
      <CurrencyKeyboard onPress={() => true} />
    </ThemeProvider>,
  )

/**
 * The keys stand 5 apart, but a tap anywhere in a cell lands on its key: each cell is the
 * tap area and draws its key 2.5 in, so neighbouring tap areas meet (blink-wip#2353).
 */
describe("CurrencyKeyboard layout", () => {
  afterEach(() => {
    mockIsSmallDevice = false
  })

  it("makes the whole cell the tap area, with the key drawn 2.5 inside it", () => {
    renderKeyboard()

    expect(style(cell(Key[5]))).toEqual(
      expect.objectContaining({ flex: 1, padding: 2.5 }),
    )
    expect(cell(Key[5]).props.hitSlop).toBeUndefined()
  })

  it("leaves no gap between cells or rows, so no tap falls between keys", () => {
    renderKeyboard()

    const row = rowOf(Key[1])
    expect(row).toBeDefined()
    expect(style(row).gap).toBeUndefined()
    for (let at = row?.parent; at; at = at.parent) {
      expect(style(at).gap).toBeUndefined()
      expect(style(at).rowGap).toBeUndefined()
    }
  })

  it("takes the outer keys' inset back, so the keys still meet the screen's edges", () => {
    renderKeyboard()

    const cells = ancestor(rowOf(Key[1]) as ReactTestInstance, (nodeStyle) =>
      Boolean(nodeStyle.margin),
    )
    expect(style(cells).margin).toBe(-2.5)
  })

  it("draws the border on the visible key, not the tap area", () => {
    renderKeyboard()

    expect(style(cell(Key[5])).borderWidth).toBeUndefined()
    expect(visibleKey(Key[5])).toBeDefined()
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
