import { it } from "@jest/globals"
import { renderHook } from "@testing-library/react-hooks"

import { SMALL_DEVICE_MAX_HEIGHT, useIsSmallDevice } from "@app/hooks/use-is-small-device"

const mockWindow = { width: 375, height: 667, scale: 2, fontScale: 1 }
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}))

describe("useIsSmallDevice", () => {
  it("draws the line at 700 tall", () => {
    expect(SMALL_DEVICE_MAX_HEIGHT).toBe(700)
  })

  it.each([
    [667, true], // iPhone SE 2/3
    [700, true],
    [701, false],
    [780, false],
    [914, false],
  ])("treats a window %d tall as small: %s", (height, expected) => {
    mockWindow.height = height

    const { result } = renderHook(() => useIsSmallDevice())

    expect(result.current).toBe(expected)
  })

  /** Width plays no part: the 360-wide design frame and a 375-wide SE are both short. */
  it("ignores the width", () => {
    mockWindow.height = 667
    mockWindow.width = 1024

    const { result } = renderHook(() => useIsSmallDevice())

    expect(result.current).toBe(true)
  })

  /** Read from the window on every render, so rotation and split screen flip it. */
  it("follows the window as it changes", () => {
    mockWindow.height = 900
    const { result, rerender } = renderHook(() => useIsSmallDevice())
    expect(result.current).toBe(false)

    mockWindow.height = 640
    rerender()

    expect(result.current).toBe(true)
  })
})
