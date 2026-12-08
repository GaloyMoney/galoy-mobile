import * as React from "react"
import { ScrollView, TouchableOpacity, View } from "react-native"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { radius } from "@app/rne-theme/radius"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { IconHero } from "@app/components/icon-hero"
import { CloseHeader } from "@app/components/close-header"
import { Screen } from "@app/components/screen"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { ctaBottomGap } from "@app/rne-theme/tokens"

import { MOCK_CREDIT_LIMIT_VALUES } from "../onboarding-mock-data"
import {
  formatUsdAmount,
  resolveEquityPercent,
  resolveInvestmentTerms,
} from "./investment-terms"

export const SelectInvestScreen: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  /** Each amount beside the share it buys, derived the way the term sheet derives it. */
  const CREDIT_LIMITS = React.useMemo(
    () =>
      MOCK_CREDIT_LIMIT_VALUES.map((value) => ({
        value,
        amount: formatUsdAmount(value),
        percent: LL.CardFlow.Onboarding.SelectInvest.percent({
          percent: resolveEquityPercent(resolveInvestmentTerms(value)),
        }),
      })),
    [LL],
  )

  const [selectedLimit, setSelectedLimit] = React.useState<number | null>(null)

  const handleNext = () => {
    if (selectedLimit !== null) {
      navigation.navigate("cardOnboardingTermSheetScreen", {
        selectedAmountUsd: selectedLimit,
      })
    }
  }

  const isContinueDisabled = selectedLimit === null

  return (
    <Screen headerShown={false}>
      <CloseHeader testID="select-invest-close" />
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
        <IconHero
          icon="btc-outline"
          iconColor={colors.accent}
          title={LL.CardFlow.Onboarding.SelectInvest.desiredCreditLimit()}
        />

        <View style={styles.limitsContainer}>
          {CREDIT_LIMITS.map((item, index) => {
            const isSelected = selectedLimit === item.value
            const isNotLastItem = index < CREDIT_LIMITS.length - 1
            return (
              <TouchableOpacity
                key={item.value}
                style={[styles.limitOption, isSelected && styles.limitOptionSelected]}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected }}
                onPress={() => setSelectedLimit(item.value)}
              >
                <Text type="p2" style={styles.limitText}>
                  {item.amount} {item.percent}
                </Text>
                {isNotLastItem && <View style={styles.limitSeparator} />}
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>
      <View style={styles.buttonsContainer}>
        <GaloyPrimaryButton
          title={LL.common.next()}
          onPress={handleNext}
          disabled={isContinueDisabled}
        />
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    paddingTop: 40,
  },
  limitsContainer: {
    width: "100%",
    marginTop: 20,
  },
  limitOption: {
    position: "relative",
    width: "100%",
    /** Grows rather than clips: a fixed height cuts the longer labels off at large
     *  OS font scales, the same way the titles on the other screens did. */
    minHeight: 50,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.transparent,
    overflow: "hidden",
    justifyContent: "center",
  },
  limitOptionSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.surfacePressed,
    borderRadius: radius.default,
  },
  limitSeparator: {
    width: "97%",
    height: 1,
    backgroundColor: colors.neutral,
    position: "absolute",
    bottom: 0,
    alignSelf: "center",
  },
  limitText: {
    color: colors.textPrimary,
    paddingLeft: 10,
  },
  buttonsContainer: {
    justifyContent: "flex-end",
    paddingHorizontal: 20,
    paddingBottom: ctaBottomGap,
  },
}))
