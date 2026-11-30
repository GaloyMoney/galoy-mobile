import React from "react"
import { AccessibilityInfo, StyleSheet } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { WarningBanner } from "@app/components/warning-banner"
import theme from "@app/rne-theme/theme"

const wrap = (children: React.ReactNode) => (
  <ThemeProvider theme={theme}>{children}</ThemeProvider>
)

/** An error or warning appears without moving focus, so a screen reader must be told. */
describe("inline messages and the screen reader", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {})
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })
  ;[true, false].forEach((filled) => {
    it(`speaks an error as it appears (filled: ${filled})`, () => {
      render(wrap(<GaloyErrorBox errorMessage="Low funds" filled={filled} announce />))
      act(() => jest.runAllTimers())

      expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Low funds")
    })
  })

  it("speaks a changed error once, and not again on a re-render", () => {
    const { rerender } = render(wrap(<GaloyErrorBox errorMessage="Low funds" announce />))
    act(() => jest.runAllTimers())
    rerender(wrap(<GaloyErrorBox errorMessage="Low funds" announce />))
    act(() => jest.runAllTimers())
    rerender(wrap(<GaloyErrorBox errorMessage="Amount too small" announce />))
    act(() => jest.runAllTimers())

    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(2)
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenLastCalledWith(
      "Amount too small",
    )
  })

  it("speaks a warning banner's text", () => {
    render(wrap(<WarningBanner announce>Lightning would be cheaper</WarningBanner>))
    act(() => jest.runAllTimers())

    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      "Lightning would be cheaper",
    )
  })

  it("stays quiet unless the screen asks it to speak", () => {
    render(wrap(<GaloyErrorBox errorMessage="Low funds" />))
    render(wrap(<WarningBanner>Lightning would be cheaper</WarningBanner>))
    act(() => jest.runAllTimers())

    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled()
  })

  /** The last message spoken lives in the box, so a box shown again is a new appearance. */
  it("speaks the same error again when the box is shown again", () => {
    const { unmount } = render(wrap(<GaloyErrorBox errorMessage="Low funds" announce />))
    act(() => jest.runAllTimers())
    unmount()
    render(wrap(<GaloyErrorBox errorMessage="Low funds" announce />))
    act(() => jest.runAllTimers())

    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledTimes(2)
  })
})

/** The Send error row under the amount: the warning glyph, P3's own 18 line so one line
 *  fills its 24 slot; one line sits centred, a wrapped one reads left-aligned. The plain
 *  unfilled line keeps its info look. */
describe("GaloyErrorBox's centred line", () => {
  const unfilled = (centered?: boolean, isWarning?: boolean) => {
    const screen = render(
      wrap(
        <GaloyErrorBox
          errorMessage="Low funds"
          filled={false}
          centered={centered}
          isWarning={isWarning}
        />,
      ),
    )
    const text = screen.getByText("Low funds")
    let row = text.parent
    while (row && (row.type as string) !== "View") row = row.parent
    return {
      icon: screen.UNSAFE_getByType(GaloyIcon).props.name,
      iconColor: screen.UNSAFE_getByType(GaloyIcon).props.color,
      row: StyleSheet.flatten(row?.props.style),
      text: StyleSheet.flatten(text.props.style),
    }
  }

  /** The text hugs its width rather than filling the row, so the row centres one line with
   *  its glyph, and a wrapped message keeps a straight left edge. */
  it("centres the warning glyph and a hugging, left-aligned message on an 18 line", () => {
    const { icon, row, text } = unfilled(true)

    expect(icon).toBe("warning")
    expect(row.justifyContent).toBe("center")
    expect(text).toMatchObject({ textAlign: "left", lineHeight: 18, flexShrink: 1 })
    expect(text.flex).toBeUndefined()
  })

  it("draws an alert in the warning colour and an error in the error colour", () => {
    const warning = unfilled(true, true)
    const error = unfilled(true)

    expect(warning.iconColor).toBe(theme.lightColors?.warning)
    expect(warning.text.color).toBe(theme.lightColors?.warning)
    expect(error.iconColor).toBe(theme.lightColors?.error)
    expect(error.text.color).toBe(theme.lightColors?.error)
  })

  it("leaves the plain unfilled line as it was", () => {
    const { icon, row, text } = unfilled()

    expect(icon).toBe("info")
    expect(row.justifyContent).toBe("flex-start")
    expect(text).toMatchObject({ textAlign: "left", lineHeight: 20 })
  })
})

/** Send's line under the amount opens its sheet again on a tap (blink-wip#2357). */
describe("GaloyErrorBox's tappable line", () => {
  it("is a button that tells a screen reader what the tap does", () => {
    const onPress = jest.fn()
    const screen = render(
      wrap(
        <GaloyErrorBox
          errorMessage="Something went wrong"
          filled={false}
          centered
          onPress={onPress}
          pressHint="Shows the details"
        />,
      ),
    )

    const button = screen.getByRole("button")
    expect(button.props.accessibilityHint).toBe("Shows the details")
    fireEvent.press(screen.getByText("Something went wrong"))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it("is no button without an action", () => {
    const screen = render(
      wrap(<GaloyErrorBox errorMessage="Low funds" filled={false} centered />),
    )

    expect(screen.queryByRole("button")).toBeNull()
  })
})
