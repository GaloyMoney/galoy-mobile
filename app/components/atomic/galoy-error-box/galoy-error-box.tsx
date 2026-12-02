import React from "react"
import { Pressable, View } from "react-native"

import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { useAccessibilityAnnouncement } from "@app/hooks/use-accessibility-announcement"

import { GaloyIcon } from "../galoy-icon"

import { radius } from "@app/rne-theme/radius"

type GaloyErrorBoxProps = {
  errorMessage: string
  noIcon?: boolean
  /** The unfilled variant is a bare left-aligned line, for an error that sits right above the
   *  field it is about (which carries the red outline) rather than in a box of its own. */
  filled?: boolean
  /** Unfilled only: the Send error row under the amount, with the warning glyph at P3's own
   *  18 line, so one line fills the 24 slot as drawn. One line sits centred; a message that
   *  wraps reads left-aligned. */
  centered?: boolean
  /** Unfilled only: draws the line in the warning colour, for an alert rather than an
   *  error, as Send's slot does for its amber advisories. */
  isWarning?: boolean
  /** Speaks the error as it appears, for an error that shows without moving focus. Off by
   *  default, since a screen that opens with an error is already read. */
  announce?: boolean
  /** Unfilled only: makes the line a button, for an error whose details are a tap away.
   *  `pressHint` tells screen readers what the tap does. */
  onPress?: () => void
  pressHint?: string
}

export const GaloyErrorBox: React.FC<GaloyErrorBoxProps> = ({
  errorMessage,
  noIcon,
  filled = true,
  centered = false,
  isWarning = false,
  announce = false,
  onPress,
  pressHint,
}) => {
  const {
    theme: { colors, mode },
  } = useTheme()
  const styles = useStyles()
  useAccessibilityAnnouncement(announce ? errorMessage : undefined)

  if (!filled) {
    const lineColor = isWarning ? colors.warning : colors.error
    const Container = onPress ? Pressable : View
    return (
      <Container
        style={[styles.unfilledContainer, centered && styles.centeredContainer]}
        {...(onPress && {
          onPress,
          accessibilityRole: "button" as const,
          accessibilityHint: pressHint,
        })}
      >
        {!noIcon && (
          <GaloyIcon
            name={centered ? "warning" : "info"}
            size={16}
            color={lineColor}
            style={styles.unfilledIcon}
          />
        )}
        <Text
          style={[styles.unfilledText, centered && styles.centeredText]}
          type="p3"
          color={lineColor}
        >
          {errorMessage}
        </Text>
      </Container>
    )
  }

  const color = mode === "light" ? colors.error : colors.textOnBackground

  return (
    <View style={styles.container}>
      {!noIcon && <GaloyIcon name="warning" size={14} color={color} />}
      <Text style={styles.textContainer} type={"p3"} color={color}>
        {errorMessage}
      </Text>
    </View>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radius.default,
    backgroundColor: colors.errorBackground,
    zIndex: 1,
  },
  textContainer: {
    overflow: "hidden",
    marginLeft: 4,
    flex: 1,
  },
  unfilledContainer: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "flex-start",
    columnGap: 8,
    paddingVertical: 3,
  },
  unfilledIcon: {
    marginTop: 2,
  },
  unfilledText: {
    flexShrink: 1,
    textAlign: "left",
    lineHeight: 20,
  },
  centeredContainer: {
    justifyContent: "center",
  },
  /** Left-aligned and hugging its text, so one line sits centred with its glyph and a
   *  wrapped message reads from a straight left edge. */
  centeredText: {
    lineHeight: 18,
  },
}))
