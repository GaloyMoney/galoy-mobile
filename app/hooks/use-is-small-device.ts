import { useWindowDimensions } from "react-native"

/** The tallest window that still counts as small: the iPhone SE 2/3 is 667 tall. */
export const SMALL_DEVICE_MAX_HEIGHT = 700

/**
 * Whether the window is short enough that screens should use their compact layout. Read
 * from the window rather than the screen, so it follows rotation, split screen and
 * resizing. Height, not width: a short phone runs out of room vertically.
 */
export const useIsSmallDevice = (): boolean => {
  const { height } = useWindowDimensions()
  return height <= SMALL_DEVICE_MAX_HEIGHT
}
