import React from "react"
import { ScrollView, View } from "react-native"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { Screen } from "@app/components/screen"
import { GaloyIcon, IconNamesType } from "@app/components/atomic/galoy-icon"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { StepsProgressBar } from "@app/components/steps-progress-bar"
import { fonts } from "@app/rne-theme/fonts"
import { ctaBottomGap } from "@app/rne-theme/tokens"

type SteppedCardLayoutProps = {
  steps: string[]
  currentStep: number
  icon: IconNamesType
  iconColor?: string
  title: string
  subtitle?: string
  buttonLabel: string
  onButtonPress: () => void
  isButtonDisabled?: boolean
  loading?: boolean
  children: React.ReactNode
}

export const SteppedCardLayout: React.FC<SteppedCardLayoutProps> = ({
  steps,
  currentStep,
  icon,
  iconColor,
  title,
  subtitle,
  buttonLabel,
  onButtonPress,
  isButtonDisabled = false,
  loading = false,
  children,
}) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  const resolvedIconColor = iconColor ?? colors.accent

  return (
    <Screen preset="fixed" style={styles.screen}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.progressBarContainer}>
          <StepsProgressBar steps={steps} currentStep={currentStep} />
        </View>

        <View style={styles.headerSection}>
          <GaloyIcon
            name={icon}
            size={34}
            color={resolvedIconColor}
            backgroundColor={colors.surfaceInteractive}
            containerSize={44}
          />

          <View style={styles.textContainer}>
            {title ? <Text style={styles.title}>{title}</Text> : null}
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
        </View>

        <View style={styles.content}>{children}</View>
      </ScrollView>

      <View style={styles.buttonContainer}>
        <GaloyPrimaryButton
          title={buttonLabel}
          onPress={onButtonPress}
          disabled={isButtonDisabled || loading}
          loading={loading}
        />
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  screen: {
    flex: 1,
  },
  container: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 20,
  },
  progressBarContainer: {
    alignSelf: "center",
    width: "100%",
  },
  headerSection: {
    alignItems: "center",
    paddingVertical: 20,
    gap: 14,
  },
  textContainer: {
    alignItems: "center",
    gap: 8,
    maxWidth: 264,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: 20,
    lineHeight: 24,
    color: colors.textOnBackground,
    textAlign: "center",
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
    textAlign: "center",
  },
  content: {
    gap: 20,
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: ctaBottomGap,
    paddingTop: 10,
  },
}))
