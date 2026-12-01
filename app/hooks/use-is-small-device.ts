import { useContext, useState } from "react"
import { TextInput, useWindowDimensions } from "react-native"
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context"

/** The tallest usable height that still counts as small: an iPhone SE 2/3 has 647 (667 less
 *  its 20 status bar). */
export const SMALL_DEVICE_MAX_USABLE_HEIGHT = 680

type MeasuredHeight = { width: number; height: number }

/**
 * The usable height with the keyboard left out. On Android 14 and lower the app window
 * resizes under the keyboard (adjustResize without edge-to-edge), so typing a note shrinks
 * the frame by the keyboard's height and a regular phone would read as short until it
 * closes. A shrink at the same width while a text input has focus is that keyboard: the
 * height from before it stands until the frame grows back. Anything else (rotation, split
 * screen, a resize with nothing focused) is taken as it comes.
 */
const useHeightBesideKeyboard = (width: number, height: number): number => {
  const [settled, setSettled] = useState<MeasuredHeight>({ width, height })

  const isSameWidth = width === settled.width
  const hasShrunk = height < settled.height
  const isTextInputFocused = Boolean(TextInput.State.currentlyFocusedInput())
  const isKeyboardShrink = isSameWidth && hasShrunk && isTextInputFocused

  const hasChanged = !isSameWidth || height !== settled.height
  if (hasChanged && !isKeyboardShrink) setSettled({ width, height })

  return isKeyboardShrink ? settled.height : height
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
  const window = useWindowDimensions()
  // The app root always has a SafeAreaProvider; a component rendered without one falls
  // back to the whole window.
  const frame = useContext(SafeAreaFrameContext) ?? window
  const insets = useContext(SafeAreaInsetsContext)
  const usableHeight = frame.height - (insets?.top ?? 0) - (insets?.bottom ?? 0)
  const height = useHeightBesideKeyboard(frame.width, usableHeight)
  return height <= SMALL_DEVICE_MAX_USABLE_HEIGHT
}
