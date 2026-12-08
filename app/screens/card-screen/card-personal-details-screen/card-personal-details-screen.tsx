import React from "react"
import { ActivityIndicator, View } from "react-native"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import {
  AvatarInitial,
  ContactSupportRow,
  InfoCard,
  InputField,
  MultiLineField,
  SettingItemRow,
} from "@app/components/card-screen"
import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { IconTextButton } from "@app/components/icon-text-button"
import { Screen } from "@app/components/screen"
import { SettingsGroup } from "@app/screens/settings-screen/group"
import { OnboardingStatus } from "@app/graphql/generated"
import { useI18nContext } from "@app/i18n/i18n-react"
import { addressToLines } from "../utils/address"
import { getKycBannerConfig } from "./get-kyc-banner-config"
import { useCardHolderKyc, usePersonalDetailsData } from "./hooks"
import { groupTitleGap } from "@app/rne-theme/tokens"
import { fonts } from "@app/rne-theme/fonts"

export const CardPersonalDetailsScreen: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const LLPersonalDetails = LL.CardFlow.PersonalDetails

  const {
    firstName,
    lastName,
    fullName,
    onboardingStatus,
    email,
    phone,
    // TODO: uncomment when shipping address section is enabled
    // shippingAddress,
    cardId,
    loading,
  } = usePersonalDetailsData()
  const {
    dateOfBirth,
    address: kycAddress,
    loading: isKycLoading,
    hasFailed: hasKycFailed,
    retry: retryKyc,
  } = useCardHolderKyc(cardId)

  const kycBanner = getKycBannerConfig({
    status: onboardingStatus,
    translations: LLPersonalDetails,
    colors: {
      success: colors.success,
      warning: colors.warning,
      error: colors.error,
      info: colors.accent,
    },
  })

  const handleChangeKycInformation = () => {
    // TODO: replace with real KYC action when is available
    console.log("Change KYC information pressed")
  }

  /*
   * TODO: uncomment when shipping address section is enabled
   * const handleEditShippingAddress = () => {
   *   navigation.navigate("cardShippingAddressScreen")
   * }
   */

  if (loading) {
    return (
      <Screen preset="scroll">
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      </Screen>
    )
  }

  return (
    <Screen preset="scroll">
      <View style={styles.content}>
        <View style={styles.headerSection}>
          <AvatarInitial name={fullName} />
          <View style={styles.nameContainer}>
            <Text style={styles.fullName}>{fullName}</Text>
            <Text style={styles.cardholderLabel}>
              {LLPersonalDetails.blinkCardholder()}
            </Text>
          </View>
        </View>

        <InfoCard
          icon={kycBanner.icon}
          title={kycBanner.title}
          description={kycBanner.description}
          titleColor={kycBanner.color}
          iconColor={kycBanner.color}
        />

        {onboardingStatus === OnboardingStatus.Approved && (
          <IconTextButton
            icon="refresh"
            label={LLPersonalDetails.changeKycInformation()}
            onPress={handleChangeKycInformation}
          />
        )}

        <InputField label={LLPersonalDetails.firstName()} value={firstName} />

        <InputField label={LLPersonalDetails.lastName()} value={lastName} />

        {/* The KYC details are left out only once the issuer answers that it keeps none. */}
        {isKycLoading && (
          <ActivityIndicator testID="kyc-details-loading" color={colors.accent} />
        )}
        {hasKycFailed && (
          <View style={styles.kycFailure}>
            <GaloyErrorBox errorMessage={LL.errors.unexpectedError()} />
            <GaloyPrimaryButton title={LL.common.tryAgain()} onPress={retryKyc} />
          </View>
        )}

        {dateOfBirth && (
          <InputField label={LLPersonalDetails.dateOfBirth()} value={dateOfBirth} />
        )}

        <SettingsGroup
          name={LLPersonalDetails.contactInformation()}
          titleStyle={styles.sectionTitle}
          dividerStyle={styles.dividerStyle}
          items={[
            () => <SettingItemRow title={email} rightIcon={null} />,
            () => <SettingItemRow title={phone} rightIcon={null} />,
          ]}
        />

        {kycAddress && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {LLPersonalDetails.registeredAddress()}
            </Text>
            <MultiLineField
              lines={addressToLines(kycAddress, false)}
              leftIcon="map-pin"
            />
          </View>
        )}

        {/*
         * TODO: uncomment when shipping address section is enabled
         * {shippingAddress && (
         *   <View style={styles.section}>
         *     <Text style={styles.sectionTitle}>{LLPersonalDetails.shippingAddress()}</Text>
         *     <MultiLineField
         *       lines={addressToLines(shippingAddress)}
         *       leftIcon="map-pin"
         *       rightIcon="pencil"
         *       onPress={handleEditShippingAddress}
         *     />
         *   </View>
         * )}
         */}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{LL.common.support()}</Text>
          <ContactSupportRow rightIconColor={colors.accent} />
        </View>
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  content: {
    paddingHorizontal: 24,
    paddingTop: 20,
    paddingBottom: 40,
    gap: 20,
  },
  headerSection: {
    alignItems: "center",
    gap: 8,
  },
  nameContainer: {
    alignItems: "center",
  },
  fullName: {
    color: colors.textOnBackground,
    fontSize: 14,
    fontFamily: fonts.bold,
    lineHeight: 20,
  },
  cardholderLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontFamily: fonts.regular,
    lineHeight: 18,
  },
  section: {
    gap: groupTitleGap,
  },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 14,
    fontFamily: fonts.regular,
    lineHeight: 20,
  },
  dividerStyle: {
    marginHorizontal: 18,
  },
  kycFailure: {
    gap: 10,
  },
}))
