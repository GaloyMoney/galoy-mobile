import React from "react"
import { Keyboard, StyleSheet, TextInput } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { NoteInput } from "@app/components/note-input"
import TypesafeI18n from "@app/i18n/i18n-react"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import theme from "@app/rne-theme/theme"

loadLocale("en")

let mockIsIos = false
jest.mock("@app/utils/helper", () => ({
  ...jest.requireActual("@app/utils/helper"),
  get isIos() {
    return mockIsIos
  },
}))

describe("NoteInput and the screen reader", () => {
  beforeEach(() => {
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" onChangeText={jest.fn()} />
        </ThemeProvider>
      </TypesafeI18n>,
    )
  })

  /** Named for what it is, not its test ID, and reached directly, not inside a group. */
  it("reads the input as Add note", () => {
    const input = screen.getByTestId("add-note")

    expect(input.props.accessibilityLabel).toBe("Add note")
    expect(screen.queryByLabelText("add-note")).toBeNull()
  })

  it("leaves the field's wrapper and its pencil out, so the input is the one element", () => {
    const hosts = screen.UNSAFE_root.findAll((node) => typeof node.type === "string")
    // The field's Pressable would otherwise group the input under itself.
    expect(hosts.some((node) => node.props.accessible === false)).toBe(true)
    expect(
      hosts.some(
        (node) => node.props.importantForAccessibility === "no-hide-descendants",
      ),
    ).toBe(true)
  })
})

describe("NoteInput focus", () => {
  const keyboardListeners: Record<string, () => void> = {}

  beforeEach(() => {
    jest.spyOn(Keyboard, "addListener").mockImplementation((event, listener) => {
      keyboardListeners[event] = listener as () => void
      return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>
    })
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" onChangeText={jest.fn()} />
        </ThemeProvider>
      </TypesafeI18n>,
    )
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const fieldColor = () =>
    StyleSheet.flatten(screen.UNSAFE_getByProps({ accessible: false }).props.style)
      .backgroundColor
  const { grey5, grey6 } = theme.lightColors ?? {}

  it("lifts the field from grey5 to grey6 while it is typed in", () => {
    const input = screen.getByTestId("add-note")
    expect(fieldColor()).toBe(grey5)

    fireEvent(input, "focus")
    expect(fieldColor()).toBe(grey6)

    fireEvent(input, "blur")
    expect(fieldColor()).toBe(grey5)
  })

  /** Android's back gesture closes the keyboard but keeps the field focused. */
  it("lets go of focus when the keyboard closes", () => {
    const input = screen.UNSAFE_getByType(TextInput).instance
    input.blur.mockClear()

    act(() => keyboardListeners.keyboardDidHide())

    expect(input.blur).toHaveBeenCalledTimes(1)
  })
})

describe("NoteInput with its own placeholder", () => {
  /** A field that is not a note (the transaction's custom label) must not read as one. */
  it("shows and reads the placeholder instead of Add note", () => {
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" placeholder="Custom label" maxLength={140} />
        </ThemeProvider>
      </TypesafeI18n>,
    )
    const input = screen.getByTestId("add-note")

    expect(input.props.placeholder).toBe("Custom label")
    expect(input.props.accessibilityLabel).toBe("Custom label")
    expect(input.props.maxLength).toBe(140)
  })

  it("keeps Add note and the 500 cap when the caller sets neither", () => {
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" />
        </ThemeProvider>
      </TypesafeI18n>,
    )
    const input = screen.getByTestId("add-note")

    expect(input.props.placeholder).toBe("Add note")
    expect(input.props.maxLength).toBe(500)
  })
})

/** iOS lays a single-line input out from its baseline, so a fixed line height pushes the
 *  text below the field's centre; there the font's own metrics set the line. */
describe("NoteInput text line", () => {
  const renderNote = () =>
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" onChangeText={jest.fn()} />
        </ThemeProvider>
      </TypesafeI18n>,
    )
  const inputStyle = () => StyleSheet.flatten(screen.getByTestId("add-note").props.style)

  afterEach(() => {
    mockIsIos = false
  })

  it("keeps a 20 line on Android", () => {
    renderNote()

    expect(inputStyle()).toEqual(
      expect.objectContaining({ lineHeight: 20, paddingVertical: 0 }),
    )
  })

  it("sets no line height on iOS", () => {
    mockIsIos = true
    renderNote()

    expect(inputStyle().lineHeight).toBeUndefined()
    expect(inputStyle().paddingVertical).toBe(0)
  })
})

describe("NoteInput clear button", () => {
  const renderNote = (props: { value: string; clearable?: boolean }) => {
    const onChangeText = jest.fn()
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable onChangeText={onChangeText} {...props} />
        </ThemeProvider>
      </TypesafeI18n>,
    )
    return onChangeText
  }

  it("empties the field from the close icon while it holds text", () => {
    const onChangeText = renderNote({ value: "Exchange withdrawal", clearable: true })

    const clear = screen.getByTestId("clear-note")
    expect(clear.props.accessibilityLabel).toBe("Clear note")
    fireEvent.press(clear)

    expect(onChangeText).toHaveBeenCalledWith("")
  })

  it("keeps the pencil while the field is empty", () => {
    renderNote({ value: "", clearable: true })

    expect(screen.queryByTestId("clear-note")).toBeNull()
  })

  it("never shows it unless asked to", () => {
    renderNote({ value: "Exchange withdrawal" })

    expect(screen.queryByTestId("clear-note")).toBeNull()
  })
})

describe("NoteInput limit border", () => {
  const { error } = theme.lightColors ?? {}

  const renderNote = (props: { value: string; limitBorder?: boolean }) =>
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable maxLength={5} onChangeText={jest.fn()} {...props} />
        </ThemeProvider>
      </TypesafeI18n>,
    )

  const field = () =>
    StyleSheet.flatten(screen.UNSAFE_getByProps({ accessible: false }).props.style)

  it("turns the border red at the limit, with no message", () => {
    renderNote({ value: "12345", limitBorder: true })

    expect(field().borderColor).toBe(error)
    expect(field().borderWidth).toBe(1)
    expect(screen.queryByText(/characters limit/)).toBeNull()
  })

  it("keeps the same border width, transparent, under the limit", () => {
    renderNote({ value: "1234", limitBorder: true })

    expect(field().borderColor).toBe("transparent")
    expect(field().borderWidth).toBe(1)
  })

  it("draws no border unless asked to", () => {
    renderNote({ value: "12345" })

    expect(field().borderWidth).toBeUndefined()
  })
})

describe("NoteInput focus callback", () => {
  it("tells the caller when the field is focused", () => {
    const onFocus = jest.fn()
    render(
      <TypesafeI18n locale="en">
        <ThemeProvider theme={theme}>
          <NoteInput editable value="" onChangeText={jest.fn()} onFocus={onFocus} />
        </ThemeProvider>
      </TypesafeI18n>,
    )

    fireEvent(screen.getByTestId("add-note"), "focus")

    expect(onFocus).toHaveBeenCalledTimes(1)
  })
})
