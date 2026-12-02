import * as React from "react"
import { Pressable, StyleSheet, TextInput, View } from "react-native"
import { MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"

import { radius } from "@app/rne-theme/radius"
import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { useI18nContext } from "@app/i18n/i18n-react"
import { haptics } from "@app/utils/haptics"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"
import { fonts } from "@app/rne-theme/fonts"

import { GaloyIcon } from "../atomic/galoy-icon/galoy-icon"
import { GaloyPrimaryButton } from "../atomic/galoy-primary-button"
import { CurrencyPill } from "../atomic/currency-pill/currency-pill"
import { CurrencyKeyboard } from "../currency-keyboard"
import { Key } from "./number-pad-reducer"

export const AMOUNT_INPUT_KEYPAD_TEST_ID = "amount-input-keypad"

export type AmountInputScreenUIProps = {
  primaryCurrencySymbol?: string
  primaryCurrencyFormattedAmount?: string
  primaryCurrencyCode: string
  secondaryCurrencySymbol?: string
  secondaryCurrencyFormattedAmount?: string
  secondaryCurrencyCode?: string
  errorMessage?: string
  /** Shown in the error slot without the error border; never disables the CTA. */
  warningMessage?: string
  setAmountDisabled?: boolean
  onKeyPress: (key: Key) => boolean
  onPaste: (keys: number) => void
  onToggleCurrency?: () => void
  onClearAmount: () => void
  onSetAmountPress?: () => void
  disabledKeys?: ReadonlySet<Key>
}

export const AmountInputScreenUI: React.FC<AmountInputScreenUIProps> = ({
  primaryCurrencySymbol,
  primaryCurrencyFormattedAmount,
  primaryCurrencyCode,
  secondaryCurrencySymbol,
  secondaryCurrencyFormattedAmount,
  secondaryCurrencyCode,
  errorMessage,
  warningMessage,
  onKeyPress,
  onPaste,
  onToggleCurrency,
  onSetAmountPress,
  setAmountDisabled,
  disabledKeys,
}) => {
  const { LL } = useI18nContext()
  const styles = useStyles({ isSmallDevice: useIsSmallDevice() })
  const { theme } = useTheme()

  const hasSecondary = Boolean(secondaryCurrencyFormattedAmount)
  const hasError = Boolean(errorMessage)
  const message = errorMessage || warningMessage
  const hasMessage = Boolean(message)
  /** With nothing to swap to, the button keeps no handler, so it neither ticks nor acts. */
  const handleToggleCurrency =
    onToggleCurrency &&
    (() => {
      haptics.select()
      onToggleCurrency()
    })

  return (
    <View style={styles.sheet}>
      <View
        style={[styles.currencyInputGroup, hasError && styles.currencyInputGroupError]}
      >
        <View
          style={[
            styles.inputRow,
            styles.primaryRowBg,
            hasSecondary ? styles.topRow : styles.singleRow,
          ]}
        >
          <CurrencyPill label={primaryCurrencyCode} variant="outlined" />
          <View style={styles.amountContainer}>
            <Text style={styles.amountText}>
              {primaryCurrencySymbol || ""}
              {primaryCurrencyFormattedAmount || "0"}
            </Text>
            <TextInput
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              value=""
              showSoftInputOnFocus={false}
              onChangeText={(e) => {
                const val = e.replace(/[^0-9.,]/g, "").replaceAll(",", "")
                if (/^\d*\.?\d*$/.test(val.trim())) {
                  const num = Number(val)
                  onPaste(num)
                }
              }}
              style={styles.hiddenInput}
              caretHidden
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          </View>
        </View>

        {hasSecondary && (
          <>
            <View style={[styles.inputRow, styles.bottomRow]}>
              <CurrencyPill label={secondaryCurrencyCode} variant="outlined" />
              <View style={styles.amountContainer}>
                <Text style={styles.amountText}>
                  {secondaryCurrencySymbol}
                  {secondaryCurrencyFormattedAmount}
                </Text>
              </View>
            </View>
            <View style={styles.toggleOverlay} pointerEvents="box-none">
              <Pressable
                onPress={handleToggleCurrency}
                hitSlop={8}
                accessibilityLabel="Switch currencies"
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.toggleButton,
                  pressed && styles.toggleButtonPressed,
                ]}
              >
                <GaloyIcon name="transfer" size={34} color={theme.colors.accent} />
              </Pressable>
            </View>
          </>
        )}
      </View>

      <View>
        <View style={styles.errorRow}>
          <GaloyIcon
            name="warning"
            size={14}
            color={hasMessage ? theme.colors.error : "transparent"}
          />
          <Text
            type="p3"
            color={hasMessage ? theme.colors.error : "transparent"}
            testID={warningMessage && !hasError ? "amount-input-warning" : undefined}
          >
            {message || " "}
          </Text>
        </View>
        <View testID={AMOUNT_INPUT_KEYPAD_TEST_ID} style={styles.keyboardContainer}>
          <CurrencyKeyboard onPress={onKeyPress} disabledKeys={disabledKeys} />
        </View>
      </View>

      <View style={styles.ctaSection}>
        <GaloyPrimaryButton
          disabled={!onSetAmountPress || setAmountDisabled}
          onPress={onSetAmountPress}
          title={LL.AmountInputScreen.setAmount()}
        />
      </View>
    </View>
  )
}

type StyleProps = { isSmallDevice: boolean }

const useStyles = makeStyles(({ colors }, { isSmallDevice }: StyleProps) => ({
  sheet: {
    paddingTop: 6,
    paddingHorizontal: 20,
    gap: 14,
  },
  currencyInputGroup: {
    backgroundColor: colors.surfaceInteractive,
    borderRadius: radius.default,
    borderWidth: 1,
    borderColor: "transparent",
  },
  currencyInputGroupError: {
    borderColor: colors.error,
  },
  inputRow: {
    minHeight: 50,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  primaryRowBg: {
    backgroundColor: colors.surfacePressed,
  },
  singleRow: {
    borderRadius: radius.default,
    paddingVertical: 15,
  },
  topRow: {
    borderTopLeftRadius: radius.default,
    borderTopRightRadius: radius.default,
    paddingTop: 15,
    paddingBottom: 27,
  },
  bottomRow: {
    borderBottomLeftRadius: radius.default,
    borderBottomRightRadius: radius.default,
    paddingTop: 27,
    paddingBottom: 15,
  },
  toggleOverlay: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: "center",
    alignItems: "center",
  },
  toggleButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.neutral,
    justifyContent: "center",
    alignItems: "center",
  },
  toggleButtonPressed: {
    opacity: 0.7,
  },
  amountContainer: {
    flex: 1,
    minWidth: 100,
  },
  amountText: {
    fontSize: 20,
    fontFamily: fonts.bold,
    lineHeight: 24,
    textAlign: "right",
    color: colors.textOnBackground,
  },
  hiddenInput: {
    ...StyleSheet.absoluteFill,
    opacity: 0,
  },
  errorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 3,
  },
  /** Tighter on a short phone, matching the send amount step. */
  keyboardContainer: {
    paddingTop: isSmallDevice ? 10 : 14,
    paddingBottom: 0,
  },
  ctaSection: {
    paddingTop: 10,
    paddingBottom: 20,
  },
}))
