import React from "react"
import { it } from "@jest/globals"
import { renderHook } from "@testing-library/react-hooks"
import { render, screen } from "@testing-library/react-native"
import { Text, TextInput } from "react-native"
import {
  EdgeInsets,
  Rect,
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context"

import { UsableHeightProvider, useIsSmallDevice } from "@app/hooks/use-is-small-device"

const mockWindow = { width: 375, height: 667, scale: 2, fontScale: 1 }
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}))

let mockIsKeyboardVisible = false
jest.mock("@app/hooks/use-keyboard-visible", () => ({
  useKeyboardVisible: () => mockIsKeyboardVisible,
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

/** The app root: the safe area, and the UsableHeightProvider under it. */
const AppRoot = ({ children }: { children: React.ReactNode }) =>
  React.createElement(
    SafeArea,
    null,
    React.createElement(UsableHeightProvider, null, children),
  )

const renderFlag = () => renderHook(() => useIsSmallDevice(), { wrapper: AppRoot })

const withHeight = (height: number, edges: Partial<EdgeInsets> = {}) => {
  frame = { x: 0, y: 0, width: 375, height }
  insets = { ...NO_INSETS, ...edges }
}

const withFrame = (width: number, height: number) => {
  frame = { x: 0, y: 0, width, height }
}

describe("useIsSmallDevice", () => {
  beforeEach(() => {
    withHeight(667)
    mockWindow.height = 667
    mockWindow.width = 375
    mockIsKeyboardVisible = false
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

  /** A new width with the keyboard closed is a rotation or a resize, taken as it comes. */
  it("follows a rotation", () => {
    withHeight(812, { top: 24, bottom: 48 })
    const { result, rerender } = renderFlag()
    expect(result.current).toBe(false)

    withFrame(812, 375)
    rerender()

    expect(result.current).toBe(true)
  })

  /**
   * Android 14 and lower resize the window under the keyboard, so typing a note shrinks
   * the frame by the keyboard's height: a regular phone must stay regular (blink-wip#2421).
   */
  describe("with the keyboard", () => {
    const openKeyboard = (height: number, edges: Partial<EdgeInsets> = {}) => {
      mockIsKeyboardVisible = true
      withHeight(height, edges)
    }
    const closeKeyboard = () => {
      mockIsKeyboardVisible = false
    }

    afterEach(() => {
      jest.restoreAllMocks()
    })

    it("keeps the regular layout while the keyboard shrinks the frame", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      expect(result.current).toBe(false)

      openKeyboard(500, { top: 24 })
      rerender()
      rerender()

      expect(result.current).toBe(false)
    })

    /** Android reports the keyboard gone before the frame grows back, so for a render the
     *  frame is still the shrunk one. */
    it("stays regular after the keyboard closes until the frame grows back", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      openKeyboard(500, { top: 24 })
      rerender()

      closeKeyboard()
      rerender()
      expect(result.current).toBe(false)

      withHeight(900, { top: 24, bottom: 48 })
      rerender()
      expect(result.current).toBe(false)
    })

    /** Switching to a taller keyboard, emoji say, shrinks the frame again. */
    it("holds through the keyboard's own resizes and the last one after it closes", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      openKeyboard(500, { top: 24 })
      rerender()
      openKeyboard(450, { top: 24 })
      rerender()

      closeKeyboard()
      rerender()

      expect(result.current).toBe(false)
    })

    /** Once the frame has grown back, a shrink with the keyboard closed is the window's. */
    it("takes a shrink as it comes once the frame has grown back", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      openKeyboard(500, { top: 24 })
      rerender()
      closeKeyboard()
      withHeight(900, { top: 24, bottom: 48 })
      rerender()

      withHeight(600, { top: 24 })
      rerender()

      expect(result.current).toBe(true)
    })

    /** A focused input with no keyboard up, `showSoftInputOnFocus={false}` say, or a split
     *  screen resize while one is focused: the window changed, not the keyboard. */
    it("takes a shrink as it comes with an input focused but no keyboard up", () => {
      type FocusedInput = ReturnType<typeof TextInput.State.currentlyFocusedInput>
      jest
        .spyOn(TextInput.State, "currentlyFocusedInput")
        .mockReturnValue({} as FocusedInput)
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()

      withHeight(600, { top: 24 })
      rerender()

      expect(result.current).toBe(true)
    })

    /** The height from before the keyboard stands across a new width, so the shrunk frame
     *  never becomes the baseline; the frame the keyboard leaves is taken as it comes. */
    it("keeps the height from before the keyboard when the width changes under it", () => {
      withFrame(375, 900)
      const { result, rerender } = renderFlag()

      mockIsKeyboardVisible = true
      withFrame(500, 450)
      rerender()
      expect(result.current).toBe(false)

      closeKeyboard()
      rerender()
      expect(result.current).toBe(false)

      withFrame(500, 600)
      rerender()
      expect(result.current).toBe(true)
    })

    /** After the keyboard closes, only the very frame it shrank stands for it: a new width
     *  is the window. */
    it("takes a new width as it comes once the keyboard has closed", () => {
      withHeight(900, { top: 24, bottom: 48 })
      const { result, rerender } = renderFlag()
      openKeyboard(500, { top: 24 })
      rerender()
      closeKeyboard()
      rerender()

      withFrame(400, 500)
      rerender()

      expect(result.current).toBe(true)
    })

    /** A frame that grows with the keyboard open is the window, and the new baseline. */
    it("takes a taller frame as it comes with the keyboard open", () => {
      withHeight(600, { top: 24 })
      const { result, rerender } = renderFlag()
      expect(result.current).toBe(true)

      openKeyboard(900, { top: 24, bottom: 48 })
      rerender()

      expect(result.current).toBe(false)
    })

    /** A component mounted while the keyboard is open, like the keypad the send screen
     *  remounts, reads the height from before it rather than the shrunk frame. */
    it("gives a component mounted while the keyboard is open the height from before it", () => {
      const Probe = ({ testID }: { testID: string }) =>
        React.createElement(Text, { testID }, String(useIsSmallDevice()))
      const tree = (ids: string[]) =>
        React.createElement(
          AppRoot,
          null,
          ids.map((id) => React.createElement(Probe, { key: id, testID: id })),
        )
      withHeight(900, { top: 24, bottom: 48 })
      const { rerender } = render(tree(["mounted-before"]))

      openKeyboard(500, { top: 24 })
      rerender(tree(["mounted-before", "mounted-during"]))

      expect(screen.getByTestId("mounted-before").props.children).toBe("false")
      expect(screen.getByTestId("mounted-during").props.children).toBe("false")
    })
  })

  /** Without a provider (a component rendered on its own) the whole window counts. */
  it("falls back to the window height outside a SafeAreaProvider", () => {
    mockWindow.height = 681
    expect(renderHook(() => useIsSmallDevice()).result.current).toBe(false)

    mockWindow.height = 680
    expect(renderHook(() => useIsSmallDevice()).result.current).toBe(true)
  })

  /** Outside the UsableHeightProvider the frame counts as it is, keyboard and all. */
  it("takes the frame as it is outside a UsableHeightProvider", () => {
    withHeight(900, { top: 24, bottom: 48 })
    const { result, rerender } = renderHook(() => useIsSmallDevice(), {
      wrapper: SafeArea,
    })
    expect(result.current).toBe(false)

    mockIsKeyboardVisible = true
    withHeight(500, { top: 24 })
    rerender()

    expect(result.current).toBe(true)
  })
})
