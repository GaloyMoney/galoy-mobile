import React from "react"
import { LayoutChangeEvent, StyleProp, View, ViewStyle } from "react-native"
import { useTheme, Text, makeStyles } from "@rn-vui/themed"

import { WalletCurrency } from "@app/graphql/generated"
import { CARD, CardCurrency } from "@app/types/amounts"
import { useI18nContext } from "@app/i18n/i18n-react"
import { fonts } from "@app/rne-theme/fonts"

export const CURRENCY_PILL_PADDING_HORIZONTAL = 8
export const CURRENCY_PILL_BORDER_WIDTH = 1

export const CURRENCY_PILL_TEXT_STYLE = {
  fontSize: 14,
  fontFamily: fonts.bold,
} as const

/**
 * A pill is one line. On Android a label can break at a space even though its box was
 * measured to fit it, at some font sizes and not others, and the clipped second line
 * vanishes ("All accounts" draws as "All" at 14). Without a break point it stays whole.
 */
const NO_BREAK_SPACE = String.fromCharCode(0xa0)
const toPillLabel = (text: string) => text.replace(/ /g, NO_BREAK_SPACE)

export const CurrencyPill = ({
  currency,
  label,
  highlighted = true,
  variant = "filled",
  containerSize = "small",
  containerStyle,
  onLayout,
}: {
  currency?: CardCurrency | WalletCurrency | "ALL"
  label?: string
  containerSize?: "small" | "medium" | "large"
  highlighted?: boolean
  variant?: "filled" | "outlined"
  containerStyle?: StyleProp<ViewStyle>
  onLayout?: (event: LayoutChangeEvent) => void
}) => {
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()

  const getCurrencyProps = () => {
    if (variant === "outlined") {
      return {
        defaultText: "",
        color: colors.textSecondary,
        backgroundColor: colors.transparent,
        borderColor: colors.textSecondary,
      }
    }

    switch (currency) {
      case WalletCurrency.Btc:
        return {
          defaultText: LL.common.bitcoin(),
          color: highlighted ? colors.textOnAccent : colors.staticWhite,
          backgroundColor: highlighted ? colors.accent : colors.surfaceInactive,
        }
      case WalletCurrency.Usd:
        return {
          defaultText: LL.common.dollar(),
          color: highlighted ? colors.staticWhite : colors.staticWhite,
          backgroundColor: highlighted ? colors.staticSuccess : colors.surfaceInactive,
        }
      case CARD:
        return {
          defaultText: LL.common.card(),
          color: colors.staticWhite,
          backgroundColor: colors.staticCardPill,
        }
      default:
        return {
          defaultText: currency === "ALL" ? LL.common.all() : "ALL",
          color: colors.accent,
          backgroundColor: colors.transparent,
          borderColor: colors.accent,
        }
    }
  }

  const currencyProps = getCurrencyProps()
  const text = label ?? currencyProps.defaultText

  return (
    <ContainerBubble
      text={text}
      color={currencyProps.color}
      backgroundColor={currencyProps.backgroundColor}
      borderColor={currencyProps.borderColor}
      containerSize={containerSize}
      variant={variant}
      containerStyle={containerStyle}
      onLayout={onLayout}
    />
  )
}

const ContainerBubble = ({
  text,
  color,
  backgroundColor,
  containerSize = "small",
  borderColor,
  variant = "filled",
  containerStyle,
  onLayout,
}: {
  text: string
  color?: string
  backgroundColor?: string
  containerSize?: "small" | "medium" | "large"
  borderColor?: string
  variant?: "filled" | "outlined"
  containerStyle?: StyleProp<ViewStyle>
  onLayout?: (event: LayoutChangeEvent) => void
}) => {
  const styles = useStyles({ backgroundColor, containerSize, color, borderColor })
  const isOutlined = variant === "outlined"

  return (
    <View
      style={[styles.container, isOutlined && styles.outlinedContainer, containerStyle]}
      onLayout={onLayout}
    >
      <Text type="p3" style={[styles.text, isOutlined && styles.outlinedText]}>
        {toPillLabel(text)}
      </Text>
    </View>
  )
}

const useStyles = makeStyles(
  (
    _theme,
    {
      backgroundColor,
      containerSize,
      color,
      borderColor,
    }: {
      backgroundColor?: string
      containerSize: "small" | "medium" | "large"
      color?: string
      borderColor?: string
    },
  ) => ({
    container: {
      backgroundColor,
      paddingHorizontal: CURRENCY_PILL_PADDING_HORIZONTAL,
      paddingVertical: 7,
      minWidth: containerSize === "small" ? 40 : containerSize === "medium" ? 60 : 80,
      minHeight: containerSize === "small" ? 20 : containerSize === "medium" ? 30 : 40,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      borderColor: borderColor ?? "transparent",
      borderWidth: CURRENCY_PILL_BORDER_WIDTH,
      flexShrink: 0,
    },
    outlinedContainer: {
      minWidth: 52,
      paddingVertical: 4,
      paddingHorizontal: 11,
    },
    text: {
      color,
      ...CURRENCY_PILL_TEXT_STYLE,
    },
    outlinedText: {
      fontSize: 16,
      fontFamily: fonts.bold,
      lineHeight: 22,
    },
  }),
)
