import React from "react"
import { View } from "react-native"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { GaloyIcon, IconNamesType } from "@app/components/atomic/galoy-icon"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloySecondaryButton } from "@app/components/atomic/galoy-secondary-button"
import { BlinkCard } from "@app/components/blink-card/blink-card"
import { Screen } from "@app/components/screen"
import { fonts } from "@app/rne-theme/fonts"

import { AddToWalletButton } from "./add-to-wallet-button"

type CardStatusLayoutProps = {
  title: string
  subtitle: string
  buttonLabel?: string
  onPrimaryButtonPress?: () => void
  secondaryButtonLabel?: string
  onSecondaryButtonPress?: () => void
  iconName: IconNamesType
  iconColor?: string
  showCard?: boolean
  cardId?: string
  cardNumber?: string
  validThruDate?: string | Date
  isFrozen?: boolean
  showAddToWallet?: boolean
  onAddToWallet?: () => void
  isAddingToWallet?: boolean
}

export const CardStatusLayout: React.FC<CardStatusLayoutProps> = ({
  title,
  subtitle,
  buttonLabel,
  onPrimaryButtonPress,
  secondaryButtonLabel,
  onSecondaryButtonPress,
  iconName,
  iconColor,
  showCard = true,
  cardId,
  cardNumber = "",
  validThruDate = "",
  isFrozen = false,
  showAddToWallet = true,
  onAddToWallet,
  isAddingToWallet = false,
}) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  const resolvedIconColor = iconColor ?? colors.success
  const isAddToWalletShown = showAddToWallet && onAddToWallet !== undefined

  return (
    <Screen style={styles.screen}>
      <View style={styles.content}>
        <View style={styles.heroSection}>
          <View style={styles.iconContainer}>
            <GaloyIcon name={iconName} size={34} color={resolvedIconColor} />
          </View>
          <View style={styles.textContainer}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>
        </View>

        <View style={styles.cardSection}>
          {showCard && (
            <BlinkCard
              cardId={cardId}
              cardNumber={cardNumber}
              validThruDate={validThruDate}
              isFrozen={isFrozen}
            />
          )}
        </View>
      </View>

      {/* The wallet button sits right above the screen's action, as the designs do. */}
      <View style={styles.bottomSection} testID="card-status-actions">
        {isAddToWalletShown ? (
          <AddToWalletButton onPress={onAddToWallet} disabled={isAddingToWallet} />
        ) : null}
        {/* Held while the wallet add runs, so the member cannot leave for another step
            before its sheet shows. */}
        {buttonLabel ? (
          <GaloyPrimaryButton
            title={buttonLabel}
            onPress={onPrimaryButtonPress}
            disabled={isAddingToWallet}
          />
        ) : null}
        {secondaryButtonLabel ? (
          <GaloySecondaryButton
            title={secondaryButtonLabel}
            onPress={onSecondaryButtonPress}
            disabled={isAddingToWallet}
          />
        ) : null}
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  screen: {
    flex: 1,
  },
  content: {
    flex: 1,
    alignItems: "center",
  },
  heroSection: {
    alignItems: "center",
    gap: 14,
    paddingVertical: 20,
    paddingHorizontal: 24,
  },
  cardSection: {
    width: "100%",
    alignItems: "center",
    paddingVertical: 20,
    paddingHorizontal: 24,
    gap: 20,
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceInteractive,
    alignItems: "center",
    justifyContent: "center",
  },
  textContainer: {
    alignItems: "center",
    gap: 8,
  },
  title: {
    color: colors.textOnBackground,
    fontSize: 20,
    fontFamily: fonts.bold,
    lineHeight: 24,
    textAlign: "center",
    maxWidth: 264,
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 14,
    fontFamily: fonts.regular,
    lineHeight: 20,
    textAlign: "center",
    maxWidth: 264,
  },
  bottomSection: {
    paddingHorizontal: 24,
    paddingBottom: 20,
    gap: 10,
  },
}))
