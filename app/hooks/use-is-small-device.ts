import { createContext, ReactNode, createElement, useContext, useState } from "react"
import { useWindowDimensions } from "react-native"
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context"

import { useKeyboardVisible } from "./use-keyboard-visible"

/** The tallest usable height that still counts as small: an iPhone SE 2/3 has 647 (667 less
 *  its 20 status bar). */
export const SMALL_DEVICE_MAX_USABLE_HEIGHT = 680

type UsableFrame = { width: number; height: number }

/** The frame the keyboard leaves out, and the shrunk one it left while it was open. */
type Baseline = { frame: UsableFrame; keyboardFrame: UsableFrame | null }

const isSameFrame = (a: UsableFrame | null, b: UsableFrame): boolean =>
  a?.width === b.width && a?.height === b.height

/**
 * The next baseline for a measured frame. While the keyboard is open, a frame shorter than
 * the baseline is the keyboard, whatever its width: the baseline stands. Once it closes, the
 * frame it shrank stands for the keyboard until the frame changes, since Android reports the
 * keyboard gone before the frame grows back. Anything else is the new baseline.
 */
const nextBaseline = (
  baseline: Baseline,
  measured: UsableFrame,
  isKeyboardVisible: boolean,
): Baseline => {
  const isKeyboardShrink = isKeyboardVisible && measured.height < baseline.frame.height
  if (isKeyboardShrink) {
    const isKnownShrink = isSameFrame(baseline.keyboardFrame, measured)
    return isKnownShrink ? baseline : { ...baseline, keyboardFrame: measured }
  }
  if (isSameFrame(baseline.keyboardFrame, measured)) return baseline

  const isSettled =
    baseline.keyboardFrame === null && isSameFrame(baseline.frame, measured)
  return isSettled ? baseline : { frame: measured, keyboardFrame: null }
}

/** The usable frame: the frame less the top and bottom safe-area insets. */
const useUsableFrame = (): UsableFrame => {
  const window = useWindowDimensions()
  // The app root always has a SafeAreaProvider; a component rendered without one falls
  // back to the whole window.
  const frame = useContext(SafeAreaFrameContext) ?? window
  const insets = useContext(SafeAreaInsetsContext)
  return {
    width: frame.width,
    height: frame.height - (insets?.top ?? 0) - (insets?.bottom ?? 0),
  }
}

const UsableHeightContext = createContext<number | null>(null)

/**
 * Hands every screen one usable height with the keyboard left out. On Android 14 and lower
 * the app window resizes under the keyboard (adjustResize without edge-to-edge), so typing a
 * note shrinks the frame by the keyboard's height and a regular phone would read as short
 * until it closes. One baseline for the whole app, so a component mounted while the
 * keyboard is open reads the height from before it. Goes inside the root SafeAreaProvider.
 */
export const UsableHeightProvider = ({ children }: { children: ReactNode }) => {
  const measured = useUsableFrame()
  const isKeyboardVisible = useKeyboardVisible()
  const [baseline, setBaseline] = useState<Baseline>({
    frame: measured,
    keyboardFrame: null,
  })

  const next = nextBaseline(baseline, measured, isKeyboardVisible)
  if (next !== baseline) setBaseline(next)

  return createElement(
    UsableHeightContext.Provider,
    { value: next.frame.height },
    children,
  )
}

/**
 * Whether the app's usable height is short enough that screens should use their compact
 * layout. Usable means the frame less the top and bottom safe-area insets: the status bar,
 * notch, home indicator or Android navigation bar. Both platforms measure it the same way,
 * where the raw window height leaves the Android navigation bar out and the iOS one doesn't.
 * Read live, so it follows rotation, split screen and resizing, but not the keyboard.
 * Height, not width: a short phone runs out of room vertically.
 */
export const useIsSmallDevice = (): boolean => {
  const sharedHeight = useContext(UsableHeightContext)
  // Outside the provider (a component rendered on its own) the frame counts as it is.
  const { height: measuredHeight } = useUsableFrame()
  const height = sharedHeight ?? measuredHeight
  return height <= SMALL_DEVICE_MAX_USABLE_HEIGHT
}
