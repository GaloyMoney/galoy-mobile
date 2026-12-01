import React from "react"
import { it } from "@jest/globals"
import { renderHook } from "@testing-library/react-hooks"
import { TextInput } from "react-native"
import {
  EdgeInsets,
  Rect,
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context"

import { useIsSmallDevice } from "@app/hooks/use-is-small-device"

const mockWindow = { width: 375, height: 667, scale: 2, fontScale: 1 }
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}))

const NO_INSETS: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 }

let frame: Rect = { x: 0, y: 0, width: 375, height: 667 }
let insets: EdgeInsets = NO_INSETS

/** What the app root's SafeAreaProvider hands down, read afresh on every render. */
const SafeArea = ({ children }: { children: React.ReactNode }) =>
  React.createElement(
    SafeAreaFrameContext.Provider,
    { value: frame },
    React.createElement(SafeAreaInsetsContext.Provider, { value: insets }, children),
  )

const renderFlag = () => renderHook(() => useIsSmallDevice(), { wrapper: SafeArea })

const withHeight = (height: number, edges: Partial<EdgeInsets> = {}) => {
  frame = { x: 0, y: 0, width: 375, height }
  insets = { ...NO_INSETS, ...edges }
}

describe("useIsSmallDevice", () => {
  beforeEach(() => {
    withHeight(667)
    mockWindow.height = 667
    mockWindow.width = 375
  })

  it.each([
    [680, true],
    [681, false],
  ])("treats a usable height of %d as small: %s", (height, expected) => {
    withHeight(height)

    expect(renderFlag().result.current).toBe(expected)
  })

  /** The insets come off the frame: only the room between the bars counts. */
  it.each([
    {
      device: "iPhone SE 2/3: 667 less a 20 status bar",
      height: 667,
      edges: { top: 20 },
      small: true,
    },
    {
      device: "iPhone 12 mini: 812 less 50 and 34",
      height: 812,
      edges: { top: 50, bottom: 34 },
      small: false,
    },
    {
      device: "iPhone 8 Plus: 736 less a 20 status bar",
      height: 736,
      edges: { top: 20 },
      small: false,
    },
    {
      device: "Android 740, 3-button navigation: less 24 and 48",
      height: 740,
      edges: { top: 24, bottom: 48 },
      small: true,
    },
    {
      device: "Android 740, gesture navigation: less 24 and 16",
      height: 740,
      edges: { top: 24, bottom: 16 },
      small: false,
    },
  ])("$device", ({ height, edges, small }) => {
    withHeight(height, edges)

    expect(renderFlag().result.current).toBe(small)
  })

  /** A tall frame whose bars eat into it is small; the frame alone would say it isn't. */
  it("subtracts the top and bottom insets from the frame", () => {
    withHeight(700)
    expect(renderFlag().result.current).toBe(false)

    withHeight(700, { top: 24 })
    expect(renderFlag().result.current).toBe(true)
  })

  /** The side insets of a landscape notch take no height away. */
  it("ignores the side insets and the width", () => {
    frame = { x: 0, y: 0, width: 1024, height: 681 }
    insets = { top: 0, bottom: 0, left: 47, right: 47 }

    expect(renderFlag().result.current).toBe(false)
  })

  /** Read on every render, so rotation and split screen flip it. */
  it("follows the safe area as it changes", () => {
    withHeight(900, { top: 24, bottom: 48 })
    const { result, rerender } = renderFlag()
    expect(result.current).toBe(false)

    withHeight(411, { top: 24 })
    rerender()

    expect(result.current).toBe(true)
  })

  /**
   * Android 14 and lower resize the window under the keyboard, so typing a note shrinks
   * the frame by the keyboard's height: a regular phone must stay regular (blink-wip#2421).
   */
  describe("with the keyboard open", () => {
    type FocusedInput = ReturnType<typeof TextInput.State.currentlyFocusedInput>
    const focusTextInput = () =>
      jest
        .spyOn(TextInput.State, "currentlyFocusedInput")
        .mockReturnValue({} as FocusedInput)
    /** The real State answers null in a test: nothing has focus. */
    const blurTextInput = () => jest.restoreAllMocks()

    afterEach(() => {
      jest.restoreAllMocks()
    })

    it("keeps the regular layout while a focused input's keyboard shrinks the frame", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      expect(result.current).toBe(false)

      focusTextInput()
      withHeight(500, { top: 24 })
      rerender()

      expect(result.current).toBe(false)
    })

    it("takes the shrink once nothing has focus", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      focusTextInput()
      withHeight(500, { top: 24 })
      rerender()
      expect(result.current).toBe(false)

      blurTextInput()
      rerender()

      expect(result.current).toBe(true)
    })

    /** A frame that grows is never the keyboard, even with an input still focused. */
    it("takes the frame as it grows while an input is focused", () => {
      withHeight(600, { top: 24 })
      const { result, rerender } = renderFlag()
      expect(result.current).toBe(true)

      focusTextInput()
      withHeight(900, { top: 24, bottom: 48 })
      rerender()

      expect(result.current).toBe(false)
    })

    /** The keyboard is measured from the height just before it, not the first one seen. */
    it("ignores the keyboard against the latest height", () => {
      withHeight(600, { top: 24 })
      const { result, rerender } = renderFlag()
      withHeight(900, { top: 24, bottom: 48 })
      rerender()
      expect(result.current).toBe(false)

      focusTextInput()
      withHeight(500, { top: 24 })
      rerender()

      expect(result.current).toBe(false)
    })

    /** A new width is a rotation or a resize, not the keyboard. */
    it("follows a rotation even with an input focused", () => {
      withHeight(812, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      expect(result.current).toBe(false)

      focusTextInput()
      frame = { x: 0, y: 0, width: 812, height: 375 }
      rerender()

      expect(result.current).toBe(true)
    })

    /** The width the keyboard is told apart by moves with the window. */
    it("keeps ignoring the keyboard after the width changes at the same height", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      frame = { x: 0, y: 0, width: 400, height: 900 }
      rerender()

      focusTextInput()
      frame = { x: 0, y: 0, width: 400, height: 500 }
      insets = { ...NO_INSETS, top: 24 }
      rerender()

      expect(result.current).toBe(false)
    })
  })

  /** Without a provider (a component rendered on its own) the whole window counts. */
  it("falls back to the window height outside a SafeAreaProvider", () => {
    mockWindow.height = 681
    expect(renderHook(() => useIsSmallDevice()).result.current).toBe(false)

    mockWindow.height = 680
    expect(renderHook(() => useIsSmallDevice()).result.current).toBe(true)
  })
})
