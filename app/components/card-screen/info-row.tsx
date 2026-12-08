import React from "react"
import { ActivityIndicator, View } from "react-native"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"
import { fonts } from "@app/rne-theme/fonts"

type InfoRowProps = {
  label: string
  value: string
  secondaryValue?: string
  valueColor?: string
  isValueMuted?: boolean
  isLabelRegular?: boolean
  /** The label's colour, where a screen reads it as a quieter caption than the default
   *  muted one (send review's textSecondary). */
  labelColor?: string
  /** Swaps the value for a spinner that keeps the row's height, so it doesn't jump when the
   *  value lands. */
  loading?: boolean
  valueTestId?: string
}

export const InfoRow: React.FC<InfoRowProps> = ({
  label,
  value,
  secondaryValue,
  valueColor,
  isValueMuted,
  isLabelRegular,
  labelColor,
  loading = false,
  valueTestId,
}) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  const labelStyle = [
    styles.label,
    isLabelRegular && styles.regularLabel,
    labelColor ? { color: labelColor } : null,
  ]
  const valueStyle = isValueMuted
    ? [styles.value, styles.mutedValue]
    : [styles.value, { color: valueColor ?? colors.textOnBackground }]

  return (
    // One element for a screen reader, label and value together, as a row of a list reads.
    <View
      style={styles.container}
      accessible
      accessibilityLabel={
        loading ? label : [label, value, secondaryValue].filter(Boolean).join(", ")
      }
      accessibilityState={{ busy: loading }}
    >
      <Text style={labelStyle}>{label}</Text>
      {loading ? (
        <View style={styles.loadingSlot}>
          {/* An invisible line holds the height the value will take, at any text size. */}
          <Text style={[styles.value, styles.hidden]}> </Text>
          <ActivityIndicator
            size="small"
            color={colors.textMuted}
            style={styles.spinner}
            testID={`${label} loading`}
          />
        </View>
      ) : (
        <Text style={valueStyle} testID={valueTestId}>
          {value}
          {secondaryValue ? (
            <Text style={styles.secondaryValue}>{secondaryValue}</Text>
          ) : null}
        </Text>
      )}
    </View>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    columnGap: 12,
  },
  /** The label keeps its own width (up to half the row) and the value takes the rest, so a
   *  short label like "Note" doesn't squeeze an address in the value until it breaks. */
  label: {
    flexShrink: 0,
    maxWidth: "50%",
    color: colors.textMuted,
    fontSize: 14,
    fontFamily: fonts.bold,
    lineHeight: 20,
  },
  regularLabel: {
    fontFamily: fonts.regular,
  },
  value: {
    flex: 1,
    color: colors.textOnBackground,
    fontSize: 14,
    fontFamily: fonts.bold,
    lineHeight: 20,
    textAlign: "right",
  },
  mutedValue: {
    color: colors.textMuted,
    fontFamily: fonts.regular,
  },
  secondaryValue: {
    fontFamily: fonts.regular,
  },
  loadingSlot: {
    flex: 1,
    justifyContent: "center",
  },
  hidden: {
    opacity: 0,
  },
  spinner: {
    position: "absolute",
    right: 0,
    transform: [{ scale: 0.8 }],
  },
}))
