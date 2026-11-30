import React from "react"
import { View } from "react-native"
import { makeStyles, Text } from "@rn-vui/themed"

import { InfoRow } from "./info-row"
import { radius } from "@app/rne-theme/radius"
import { staticSurface } from "@app/rne-theme/surfaces"
import { groupTitleGap } from "@app/rne-theme/tokens"
import { fonts } from "@app/rne-theme/fonts"

export const INFO_SECTION_OUTLINE_TEST_ID = "info-section-outline"

type InfoItem = {
  label: string
  value: string
  valueColor?: string
  loading?: boolean
  valueTestId?: string
}

type InfoSectionProps = {
  /** The caption above the card; leave it out for a card that stands on its own. */
  title?: string
  items: InfoItem[]
  /** Outlines the card. The outline is drawn over the card rather than as its border, so
   *  it appearing or changing colour never moves the rows. */
  outlineColor?: string
  /** Every row's label in the regular weight, and in this colour where given. Rows keep
   *  their bold, muted labels otherwise. */
  isLabelRegular?: boolean
  labelColor?: string
}

export const InfoSection: React.FC<InfoSectionProps> = ({
  title,
  items,
  outlineColor,
  isLabelRegular,
  labelColor,
}) => {
  const styles = useStyles()

  return (
    <View style={styles.container}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <View style={styles.card}>
        {items.map((item) => (
          <InfoRow
            key={item.label}
            label={item.label}
            value={item.value}
            valueColor={item.valueColor}
            loading={item.loading}
            valueTestId={item.valueTestId}
            isLabelRegular={isLabelRegular}
            labelColor={labelColor}
          />
        ))}
        {outlineColor ? (
          <View
            testID={INFO_SECTION_OUTLINE_TEST_ID}
            pointerEvents="none"
            style={[styles.outline, { borderColor: outlineColor }]}
          />
        ) : null}
      </View>
    </View>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    gap: groupTitleGap,
  },
  title: {
    color: colors.textSecondary,
    fontSize: 14,
    fontFamily: fonts.regular,
    lineHeight: 20,
  },
  card: {
    ...staticSurface(colors),
    borderRadius: radius.default,
    paddingHorizontal: 10,
    paddingVertical: 14,
    gap: 14,
  },
  outline: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.default,
    borderWidth: 1,
  },
}))
