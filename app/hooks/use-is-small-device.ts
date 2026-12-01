import { useContext } from "react"
import { useWindowDimensions } from "react-native"
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
} from "react-native-safe-area-context"

/** The tallest usable height that still counts as small: an iPhone SE 2/3 has 647 (667 less
 *  its 20 status bar). */
export const SMALL_DEVICE_MAX_USABLE_HEIGHT = 680

/**
 * Whether the app's usable height is short enough that screens should use their compact
 * layout. Usable means the frame less the top and bottom safe-area insets: the status bar,
 * notch, home indicator or Android navigation bar. Both platforms measure it the same way,
 * where the raw window height leaves the Android navigation bar out and the iOS one doesn't.
 * Read live, so it follows rotation, split screen and resizing. Height, not width: a short
 * phone runs out of room vertically.
 */
export const useIsSmallDevice = (): boolean => {
  const window = useWindowDimensions()
  // The app root always has a SafeAreaProvider; a component rendered without one falls
  // back to the whole window.
  const frame = useContext(SafeAreaFrameContext) ?? window
  const insets = useContext(SafeAreaInsetsContext)
  const usableHeight = frame.height - (insets?.top ?? 0) - (insets?.bottom ?? 0)
  return usableHeight <= SMALL_DEVICE_MAX_USABLE_HEIGHT
}
