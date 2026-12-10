import * as React from "react"

import HomeIcon from "@app/assets/icons/home.svg"
import LearnIcon from "@app/assets/icons/learn.svg"
import MapIcon from "@app/assets/icons/map.svg"
import ScanIcon from "@app/assets/icons/scan.svg"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import {
  ConversionConfirmationScreen,
  ConversionDetailsScreen,
  ConversionSuccessScreen,
} from "@app/screens/conversion-flow"
import {
  EmailLoginInitiateScreen,
  EmailLoginValidateScreen,
} from "@app/screens/email-login-screen"
import {
  EmailRegistrationInitiateScreen,
  EmailRegistrationValidateScreen,
} from "@app/screens/email-registration-screen"
import { FullOnboardingFlowScreen } from "@app/screens/full-onboarding-flow"
import { GaloyAddressScreen } from "@app/screens/galoy-address-screen"
import { CirclesDashboardScreen } from "@app/screens/people-screen/circles/circles-dashboard-screen"
import { AllContactsScreen } from "@app/screens/people-screen/contacts/all-contacts"
import { PeopleTabIcon } from "@app/screens/people-screen/tab-icon"
import {
  PhoneLoginInitiateScreen,
  PhoneLoginInitiateType,
  PhoneLoginValidationScreen,
} from "@app/screens/phone-auth-screen"
import { TelegramLoginScreen } from "@app/screens/telegram-login-screen/telegram-login-validate"
import { PhoneRegistrationInitiateScreen } from "@app/screens/phone-auth-screen/phone-registration-input"
import { PhoneRegistrationValidateScreen } from "@app/screens/phone-auth-screen/phone-registration-validation"
import ReceiveScreen from "@app/screens/receive-bitcoin-screen/receive-screen"
import RedeemBitcoinDetailScreen from "@app/screens/redeem-lnurl-withdrawal-screen/redeem-bitcoin-detail-screen"
import RedeemBitcoinResultScreen from "@app/screens/redeem-lnurl-withdrawal-screen/redeem-bitcoin-result-screen"
import SendBitcoinCompletedScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-completed-screen"
import SendBitcoinPendingScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-pending-screen"
import { SendBitcoinConfirmationGated } from "@app/screens/send-bitcoin-screen/send-bitcoin-confirmation-gated"
import SendBitcoinDestinationScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-destination-screen"
import SendBitcoinDetailsScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-details-screen"
import MerchantSelectionScreen from "@app/screens/send-bitcoin-screen/merchant-selection-screen"
import { SetLightningAddressScreen } from "@app/screens/lightning-address-screen/set-lightning-address-screen"
import { AccountScreen, SwitchAccount } from "@app/screens/settings-screen/account"
import { DefaultWalletScreen } from "@app/screens/settings-screen/default-wallet"
import { DisplayCurrencyScreen } from "@app/screens/settings-screen/display-currency-screen"
import { NotificationSettingsScreen } from "@app/screens/settings-screen/notifications-screen"
import { ThemeScreen } from "@app/screens/settings-screen/theme-screen"
import { FeeRatesScreen } from "@app/screens/settings-screen/fee-rates-screen"
import { TransactionLimitsScreen } from "@app/screens/settings-screen/transaction-limits-screen"
import {
  AuthenticatorAppsScreen,
  AuthenticatorIntroScreen,
  AuthenticatorProtectedScreen,
  SetupKeyBackupScreen,
  LoginMethodCodeScreen,
  loginMethodCodeCopy,
  TotpDeleteValidateScreen,
  TotpLoginValidateScreen,
  TotpRegistrationInitiateScreen,
  TotpRegistrationValidateScreen,
} from "@app/screens/totp-screen"
import {
  TwoFactorNonCustodialScreen,
  TwoFactorSetupScreen,
} from "@app/screens/two-factor-enforcement"
import { WebViewScreen } from "@app/screens/webview/webview"
import { testProps } from "@app/utils/testProps"
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs"
import { HeaderTitle } from "@react-navigation/elements"
import {
  createNativeStackNavigator,
  NativeStackNavigationProp,
} from "@react-navigation/native-stack"

import { makeStyles, useTheme } from "@rn-vui/themed"

import {
  AuthenticationCheckScreen,
  AuthenticationScreen,
  LoginMethodScreen,
} from "../screens/authentication-screen"
import { PinScreen } from "../screens/authentication-screen/pin-screen"
import { unlockScreenOptions } from "../screens/authentication-screen/unlock-screen"
import { EarnMapScreen } from "../screens/earns-map-screen"
import { EarnQuiz, EarnSection, earnSectionHeaderOptions } from "../screens/earns-screen"
import { SectionCompleted } from "../screens/earns-screen/section-completed"
import { AccountTypeSelectionScreen } from "../screens/account-type-selection"
import { GetStartedScreen } from "../screens/get-started-screen"
import { UnsupportedRegionScreen } from "../screens/unsupported-region-screen"
import { HomeScreen } from "../screens/home-screen"
import { MapScreen } from "../screens/map-screen/map-screen"
import { ContactsDetailScreen, PeopleScreen } from "../screens/people-screen"
import { PriceHistoryScreen } from "../screens/price/price-history-screen"
import { ScanningQRCodeScreen } from "../screens/send-bitcoin-screen"
import { SettingsScreen } from "../screens/settings-screen"
import { LanguageScreen } from "../screens/settings-screen/language-screen"
import { SelectionScreen } from "../screens/settings-screen/selection-screen"
import { SecurityScreen } from "../screens/settings-screen/security-screen"
import { TransactionDetailScreen } from "../screens/transaction-detail-screen"
import { TemporarilyUnavailableScreen } from "../screens/feature-unavailable/temporarily-unavailable-screen"
import { StableBalanceSettingsScreen } from "../screens/stable-balance-settings-screen"
import { TransactionHistoryScreen } from "../screens/transaction-history/transaction-history-screen"
import { UnclaimedDepositsScreen } from "../screens/unclaimed-deposits/unclaimed-deposits-screen"

import { OfflineGate } from "@app/self-custodial/components"
import { useSelfCustodialUnavailable } from "@app/self-custodial/hooks/use-unavailable"
import { CardDashboardScreen } from "@app/screens/card-screen/card-dashboard-screen"
import { CardFeeScheduleScreen } from "@app/screens/card-screen/card-fee-schedule-screen"
import {
  defaultHeaderBack,
  headerBackControl,
  HeaderBackOverlay,
  suppressedHeaderBack,
} from "@app/components/header-back-control/header-back-control"
import { headerCloseControlOptions } from "@app/components/header-close-control"
import { headerIconTouchArea, headerRightNoGlass } from "@app/components/header-no-glass"
import { NotificationHistoryScreen } from "@app/screens/notification-history-screen/notification-history-screen"
import {
  CardAddToMobileWalletScreen,
  CardChangePinScreen,
  CardCreatePinScreen,
  OrderCardScreen,
  ReplaceCardScreen,
  CardDetailsScreen,
  CardLimitsScreen,
  CardPersonalDetailsScreen,
  CardSettingsScreen,
  CardShippingAddressScreen,
  CardStatementsScreen,
  CardOrderOfferScreen,
  CardStatusScreen,
  CardWalletOfferScreen,
  CardTopUpScreen,
  CardTransactionDetailsScreen,
} from "@app/screens/card-screen"
import {
  CardIntroducingScreen,
  CardDetailsScreen as OnboardingCardDetailsScreen,
  WelcomeOnboardScreen,
  CardSubscriptionScreen,
  CardVerifyIdentityScreen,
  WelcomeInvestScreen,
  SelectInvestScreen,
  TermSheetScreen,
  TransferInvestScreen,
  InsufficientBalanceScreen,
  DepositPendingScreen,
  CompanyValuationScreen,
  CardPersonalInformationScreen,
  CardAcknowledgementScreen,
  CardPreapprovedScreen,
  CardDeclinedScreen,
  CardProcessingScreen,
  CardApprovedScreen,
} from "@app/screens/card-screen/onboarding"
import {
  WelcomeLevel1Screen,
  EmailBenefitsScreen,
  LightningBenefitsScreen,
  SupportOnboardingScreen,
} from "@app/screens/onboarding-screen"
import {
  BackupMethodScreen,
  CloudBackupScreen,
  BackupSecurityChecksScreen,
  BackupPhraseScreen,
  ViewBackupSecurityChecksScreen,
  ViewBackupPhraseScreen,
  BackupPhraseConfirmScreen,
  BundleExportScreen,
  BackupSuccessScreen,
  ChooseExperienceScreen,
  WalletCreationScreen,
} from "@app/screens/self-custodial/onboarding"
import { ModeSwitchSuccessScreen } from "@app/screens/self-custodial/mode-switch-success-screen"
import {
  RestoreMethodScreen,
  RestorePhraseScreen,
  CloudRestoreScreen,
  OperatorUnreachableScreen,
} from "@app/screens/self-custodial/onboarding/restore"
import {
  MigrationBalancesOverviewScreen,
  MigrationContactSupportScreen,
  MigrationDownloadHistoryScreen,
  MigrationEntryScreen,
  MigrationExplainerScreen,
  MigrationGate,
  MigrationKeepReceivingScreen,
  MigrationMerchantToolsScreen,
  MigrationTransferringFundsScreen,
} from "@app/screens/account-migration"
import {
  canGoBackFromChooseExperience,
  OnboardingStackParamList,
  PeopleStackParamList,
  PhoneValidationStackParamList,
  PrimaryStackParamList,
  RootStackParamList,
} from "./stack-param-lists"
import { useBottomTabBarStyle } from "./bottom-tab-bar-style"
import { useResumeCompletedMigration } from "@app/screens/account-migration/hooks/use-resume-completed-migration"

import { HomeGate } from "./home-gate"
import { LAUNCH_ROUTE } from "./unlock-routes"
import { WindDownReceiveGate } from "@app/screens/account-migration/wind-down-receive-gate"
import { AcceptTermsAndConditionsScreen } from "@app/screens/accept-t-and-c"
import { StyleSheet, Text as RNText, TouchableOpacity } from "react-native"

import { MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"
import { RouteProp, useNavigation } from "@react-navigation/native"
import { ApiScreen } from "@app/screens/settings-screen/api-screen"
import { ApiKeyCreateScreen } from "@app/screens/settings-screen/api/api-key-create-screen"
import { fonts } from "@app/rne-theme/fonts"

// Required lazily (not statically imported) so the developer screen module —
// its debugScreen query, token copy/share UI and instance override controls —
// is never evaluated in release bundles: with __DEV__ inlined to false the
// require is dead code and the module body never runs.
const DeveloperScreen: React.ComponentType | null = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-var-requires
    require("../screens/developer-screen").DeveloperScreen
  : null

const tabBarLabelStyles = StyleSheet.create({
  label: {
    paddingBottom: 6,
    fontSize: 12,
    fontFamily: fonts.bold,
    width: "100%",
    textAlign: "center",
  },
})

// Heading 2/Bold, as `styles.title`. A `headerTitle` function gets no `headerTitleStyle`, and
// the library's `HeaderTitle` otherwise draws the platform font at 17 on iOS.
const headerTitleStyles = StyleSheet.create({
  title: {
    fontFamily: fonts.bold,
    fontSize: 20,
  },
})

/**
 * The tab labels are drawn by the navigator's own Text, which the theme's ceiling never
 * reaches, and they sit in a bar of fixed height: at the largest OS text sizes they grow
 * out of it and clip to "Hom..", "Peop..". Rendering the label here is what lets them carry
 * the same ceiling as the rest of the app, and it replaces `tabBarLabelStyle`, which the
 * navigator only applies to the label it renders itself.
 *
 * Built once, like the header controls above, so the option keeps one identity across
 * renders rather than remounting every label.
 */
/**
 * The header title is drawn by the navigator too, and it is the widest single line in the
 * app: at the largest OS text sizes it grows until a screen name clips mid-word
 * ("Lightning in…"). Wrapping the library's own title keeps its placement and tint, and
 * adds the Source Sans Pro face and the ceiling the rest of the app follows.
 *
 * Built once for the same reason as the controls above.
 */
const renderHeaderTitle = (props: { children: string; tintColor?: string }) => (
  <HeaderTitle
    {...props}
    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
    style={headerTitleStyles.title}
  />
)

const renderTabBarLabel = ({ color, children }: { color: string; children: string }) => (
  <RNText
    style={[tabBarLabelStyles.label, { color }]}
    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
    numberOfLines={1}
  >
    {children}
  </RNText>
)

/** `headerBackVisible: false` hides only the native button, while the navigators here
 *  also draw their own back through `headerLeft`, so a screen that offers only the close
 *  button clears both. A null element leaves no left item for iOS 26 to wrap in a glass
 *  capsule. The swipe and the hardware back are left as they are. */
const noHeaderBack = {
  headerBackVisible: false,
  headerLeft: () => null,
}

/**
 * The swipe stays blocked for every entry: leaving by gesture is undirected, so the arrow is
 * the one deliberate way out, and only creation has anywhere to take it.
 *
 * Swapping `headerLeft` rather than setting `headerBackVisible` is what keeps this to one
 * control: the navigator already supplies a custom `headerLeft`, so enabling the native
 * button on top of it renders a second arrow beside the first.
 */
const chooseExperienceOptions = ({
  route,
}: {
  route: RouteProp<RootStackParamList, "selfCustodialChooseExperience">
}) => {
  const { params } = route
  /** The settings entry carries no onward step, and it is the one entry that opened this
   *  screen over a live session, so it keeps its way back. */
  const onContinue = "onContinue" in params ? params.onContinue : null
  const canGoBack = canGoBackFromChooseExperience(onContinue)

  return {
    title: "",
    gestureEnabled: false,
    headerLeft: canGoBack ? defaultHeaderBack : suppressedHeaderBack,
  }
}

const RootNavigator = createNativeStackNavigator<RootStackParamList>()

const withOfflineGate = <P extends object>(Screen: React.ComponentType<P>) => {
  const Gated: React.FC<P> = (props) => (
    <OfflineGate>
      <Screen {...props} />
    </OfflineGate>
  )
  Gated.displayName = `OfflineGated(${Screen.displayName ?? Screen.name ?? "Screen"})`
  return Gated
}

const ScanningQRCodeGated = withOfflineGate(ScanningQRCodeScreen)
const SendBitcoinDestinationGated = withOfflineGate(SendBitcoinDestinationScreen)
const SendBitcoinDetailsOfflineGated = withOfflineGate(SendBitcoinDetailsScreen)
/** Outside the gate, so the offline notice that stands in for the screen keeps its arrow. */
const SendBitcoinDetailsGated: React.FC<
  React.ComponentProps<typeof SendBitcoinDetailsScreen>
> = (props) => (
  <HeaderBackOverlay>
    <SendBitcoinDetailsOfflineGated {...props} />
  </HeaderBackOverlay>
)
const MerchantSelectionGated = withOfflineGate(MerchantSelectionScreen)
const ReceiveOfflineGated = withOfflineGate(ReceiveScreen)
const ReceiveGated: React.FC = () => (
  <WindDownReceiveGate>
    <ReceiveOfflineGated />
  </WindDownReceiveGate>
)
const RedeemBitcoinDetailOfflineGated = withOfflineGate(RedeemBitcoinDetailScreen)
/** An incoming-funds path, so it sits behind the receive block like receiveBitcoin: a
 *  voucher scanned while receiving is disabled meets the migrate prompt, not a server error. */
const RedeemBitcoinDetailGated: React.FC<
  React.ComponentProps<typeof RedeemBitcoinDetailOfflineGated>
> = (props) => (
  <WindDownReceiveGate>
    <RedeemBitcoinDetailOfflineGated {...props} />
  </WindDownReceiveGate>
)
const ConversionDetailsGated = withOfflineGate(ConversionDetailsScreen)
const ConversionConfirmationGated = withOfflineGate(ConversionConfirmationScreen)
const UnclaimedDepositsGated = withOfflineGate(UnclaimedDepositsScreen)

/** The card investment onboarding leg, kept out of RootStack so that function stays under
 *  the max-lines-per-function limit. A fragment rather than a component: the navigator
 *  reads its Screen children directly, and only fragments and groups are flattened. */
const investmentOnboardingScreens = () => (
  <>
    <RootNavigator.Screen
      name="cardOnboardingWelcomeInvestScreen"
      component={WelcomeInvestScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingCompanyValuationScreen"
      component={CompanyValuationScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingSelectInvestScreen"
      component={SelectInvestScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingTermSheetScreen"
      component={TermSheetScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingTransferInvestScreen"
      component={TransferInvestScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingInsufficientBalanceScreen"
      component={InsufficientBalanceScreen}
      options={{ headerShown: false }}
    />
    <RootNavigator.Screen
      name="cardOnboardingDepositPendingScreen"
      component={DepositPendingScreen}
      options={{ headerShown: false }}
    />
  </>
)

/** The two-factor enforcement leg, out of RootStack for the same line limit. Leaving
 *  any of these screens is something the account is held to, so none can be swiped
 *  away: each exit goes through the screen's own control, which does the counting. */
const twoFactorEnforcementScreens = () => (
  <>
    <RootNavigator.Screen
      name="twoFactorSetup"
      component={TwoFactorSetupScreen}
      options={{ headerShown: false, gestureEnabled: false }}
    />
    <RootNavigator.Screen
      name="twoFactorNonCustodial"
      component={TwoFactorNonCustodialScreen}
      options={{ headerShown: false, gestureEnabled: false }}
    />
  </>
)

/** The authenticator registration, from the onboarding to the key's backup, out of
 *  RootStack for the same line limit. Every route shares the totpRegistration prefix,
 *  which is how the flow finds where it began and the gate tells a remedy apart. The
 *  backup takes no swipe: it is the one chance to keep the key, which an accidental
 *  swipe would close for good; its back arrow still leaves. */
const totpRegistrationScreens = (LL: TranslationFunctions) => (
  <>
    <RootNavigator.Screen
      name="totpRegistrationIntro"
      component={AuthenticatorIntroScreen}
      options={{ title: "", gestureEnabled: false }}
    />
    <RootNavigator.Screen
      name="totpRegistrationApps"
      component={AuthenticatorAppsScreen}
      options={{ title: "" }}
    />
    <RootNavigator.Screen
      name="totpRegistrationInitiate"
      component={TotpRegistrationInitiateScreen}
      options={{
        title: LL.TotpRegistrationInitiateScreen.title(),
      }}
    />
    <RootNavigator.Screen
      name="totpRegistrationValidate"
      component={TotpRegistrationValidateScreen}
      options={{
        title: LL.TotpRegistrationValidateScreen.title(),
      }}
    />
    <RootNavigator.Screen
      name="totpRegistrationBackup"
      component={SetupKeyBackupScreen}
      options={{ title: "", gestureEnabled: false }}
    />
    <RootNavigator.Screen
      name="totpRegistrationDone"
      component={AuthenticatorProtectedScreen}
      options={{ title: "" }}
    />
  </>
)

// eslint-disable-next-line max-lines-per-function -- RootStack is one flat route table; splitting it solely to meet the line cap would scatter screen registrations that are read as a single list
export const RootStack = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const shouldShowUnavailable = useSelfCustodialUnavailable()

  if (shouldShowUnavailable) {
    return <TemporarilyUnavailableScreen />
  }

  /** Every launch starts at the gate, with an account or without. Starting a device that
   *  has none on the landing screen put that screen in front of a lock that could still be
   *  set, and from there a new account can be opened with no credentials: it lists every
   *  wallet the device stores. The gate sends a launch with nothing to unlock straight on
   *  to where it used to start. */
  return (
    <RootNavigator.Navigator
      screenOptions={{
        gestureEnabled: true,
        headerBackTitle: LL.common.back(),
        headerStyle: styles.headerStyle,
        headerTitleStyle: styles.title,
        headerBackTitleStyle: styles.backTitle,
        headerTitle: renderHeaderTitle,
        headerTintColor: colors.textOnBackground,
        headerShadowVisible: false,
        headerLeft: defaultHeaderBack,
      }}
      initialRouteName={LAUNCH_ROUTE}
    >
      <RootNavigator.Screen
        name="getStarted"
        component={GetStartedScreen}
        options={{ headerShown: false, title: "" }}
      />
      <RootNavigator.Screen
        name="accountTypeSelection"
        component={AccountTypeSelectionScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="unsupportedRegion"
        component={UnsupportedRegionScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="authenticationCheck"
        component={AuthenticationCheckScreen}
        options={unlockScreenOptions}
      />
      <RootNavigator.Screen
        name="authentication"
        component={AuthenticationScreen}
        options={unlockScreenOptions}
      />
      <RootNavigator.Screen
        name="login"
        component={LoginMethodScreen}
        options={({ route: { params } }) => ({
          title:
            params.title ??
            (params.type === PhoneLoginInitiateType.Login
              ? LL.GetStartedScreen.login()
              : LL.GetStartedScreen.createAccount()),
        })}
      />

      <RootNavigator.Screen
        name="pin"
        component={PinScreen}
        options={unlockScreenOptions}
      />
      <RootNavigator.Screen
        name="Primary"
        component={PrimaryNavigator}
        options={{
          headerShown: false,
          title: LL.PrimaryScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="scanningQRCode"
        component={ScanningQRCodeGated}
        options={{
          title: LL.ScanningQRCodeScreen.title(),
          headerShown: false,
        }}
      />
      <RootNavigator.Screen
        name="sendBitcoinDestination"
        component={SendBitcoinDestinationGated}
        options={{
          title: LL.SendBitcoinScreen.destinationScreenTitle(),
          ...headerRightNoGlass(() => (
            <TouchableOpacity
              onPress={() => navigation.setParams({ scanPressed: Date.now() })}
              style={styles.SendBitcoinScreenScanIcon}
            >
              <ScanIcon fill={colors.textOnBackground} />
            </TouchableOpacity>
          )),
        }}
      />
      <RootNavigator.Screen
        name="sendBitcoinDetails"
        component={SendBitcoinDetailsGated}
        // The hero rises into the header's band, where a native header would take its
        // touches, so the route draws the back arrow itself (HeaderBackOverlay).
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="merchantSelection"
        component={MerchantSelectionGated}
        options={{ title: LL.MerchantSelectionScreen.title() }}
      />
      <RootNavigator.Screen
        name="sendBitcoinConfirmation"
        component={SendBitcoinConfirmationGated}
        // Headerless so the Sent glow can fill the screen; review draws its own back row.
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="sendBitcoinCompleted"
        component={SendBitcoinCompletedScreen}
        options={({ route }) => ({
          title: LL.SendBitcoinScreen.title(),
          headerShown: false,
          // Sent already played on review, so the receipt replaces it in one cut.
          animation: route.params.hasShownSuccess ? "none" : "default",
        })}
      />
      <RootNavigator.Screen
        name="sendBitcoinPending"
        component={SendBitcoinPendingScreen}
        options={{ headerShown: false, gestureEnabled: false }}
      />
      <RootNavigator.Screen
        name="receiveBitcoin"
        component={ReceiveGated}
        options={{
          title: LL.ReceiveScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="setLightningAddress"
        component={SetLightningAddressScreen}
        options={{
          title: LL.SetAddressModal.mainTitle(),
        }}
      />
      <RootNavigator.Screen
        name="redeemBitcoinDetail"
        component={RedeemBitcoinDetailGated}
        options={{
          title: LL.RedeemBitcoinScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="redeemBitcoinResult"
        component={RedeemBitcoinResultScreen}
        options={{
          title: LL.RedeemBitcoinScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="conversionDetails"
        component={ConversionDetailsGated}
        options={{
          title: LL.ConversionDetailsScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="conversionConfirmation"
        component={ConversionConfirmationGated}
        options={{
          title: LL.ConversionConfirmationScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="conversionSuccess"
        component={ConversionSuccessScreen}
        options={{
          headerShown: false,
          title: LL.ConversionDetailsScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="earnsSection"
        component={EarnSection}
        options={earnSectionHeaderOptions(colors)}
      />
      <RootNavigator.Screen
        name="earnsQuiz"
        component={EarnQuiz}
        options={{
          headerShown: false,
          animation: "slide_from_bottom",
        }}
      />
      <RootNavigator.Screen
        name="settings"
        component={SettingsScreen}
        options={() => ({
          title: LL.SettingsScreen.title(),
        })}
      />
      <RootNavigator.Screen
        name="addressScreen"
        component={GaloyAddressScreen}
        options={() => ({
          title: "",
        })}
      />
      <RootNavigator.Screen
        name="defaultWallet"
        component={DefaultWalletScreen}
        options={() => ({
          title: LL.DefaultWalletScreen.title(),
        })}
      />
      <RootNavigator.Screen
        name="theme"
        component={ThemeScreen}
        options={() => ({
          title: LL.ThemeScreen.title(),
        })}
      />
      <RootNavigator.Screen
        name="language"
        component={LanguageScreen}
        options={{ title: LL.common.languagePreference() }}
      />
      <RootNavigator.Screen
        name="currency"
        component={DisplayCurrencyScreen}
        options={{ title: LL.SettingsScreen.displayCurrency() }}
      />
      <RootNavigator.Screen
        name="security"
        component={SecurityScreen}
        options={{ title: LL.SecurityScreen.title() }}
      />
      {DeveloperScreen && (
        <RootNavigator.Screen
          name="developerScreen"
          component={DeveloperScreen}
          options={{
            gestureEnabled: false,
          }}
        />
      )}
      <RootNavigator.Screen
        name="sectionCompleted"
        component={SectionCompleted}
        options={{
          headerShown: false,
          animation: "slide_from_bottom",
        }}
      />
      <RootNavigator.Screen
        name="phoneFlow"
        component={PhoneLoginNavigator}
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="phoneRegistrationInitiate"
        options={{
          title: LL.common.phoneNumber(),
        }}
        component={PhoneRegistrationInitiateScreen}
      />
      <RootNavigator.Screen
        name="phoneRegistrationValidate"
        component={PhoneRegistrationValidateScreen}
        options={{
          title: LL.common.codeConfirmation(),
        }}
      />
      <RootNavigator.Screen
        name="transactionDetail"
        component={TransactionDetailScreen}
        options={{
          headerShown: false,
        }}
      />
      <RootNavigator.Screen
        name="unclaimedDepositsScreen"
        component={UnclaimedDepositsGated}
        options={{ title: LL.UnclaimedDeposit.screenTitle() }}
      />
      <RootNavigator.Screen
        name="transactionHistory"
        component={TransactionHistoryScreen}
        options={{
          title: LL.TransactionScreen.transactionHistoryTitle(),
          presentation: "modal",
          animation: "slide_from_bottom",
          gestureEnabled: false,
        }}
      />
      <RootNavigator.Screen
        name="priceHistory"
        component={PriceHistoryScreen}
        options={{
          title: LL.common.bitcoinPrice(),
        }}
      />
      <RootNavigator.Screen
        name="accountScreen"
        component={AccountScreen}
        options={{
          title: LL.common.account(),
        }}
      />
      <RootNavigator.Screen
        name="profileScreen"
        component={SwitchAccount}
        options={{
          title: LL.common.accounts(),
        }}
      />
      <RootNavigator.Screen
        name="notificationSettingsScreen"
        component={NotificationSettingsScreen}
        options={{
          title: LL.NotificationSettingsScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="apiScreen"
        component={ApiScreen}
        options={{
          title: LL.SettingsScreen.apiAcess(),
        }}
      />
      <RootNavigator.Screen
        name="apiKeyCreateScreen"
        component={ApiKeyCreateScreen}
        options={{
          title: LL.ApiScreen.createTitle(),
        }}
      />
      <RootNavigator.Screen
        name="transactionLimitsScreen"
        component={TransactionLimitsScreen}
        options={{
          title: LL.common.transactionLimits(),
        }}
      />
      <RootNavigator.Screen
        name="feeRatesScreen"
        component={FeeRatesScreen}
        options={{
          title: LL.FeeRatesScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="acceptTermsAndConditions"
        component={AcceptTermsAndConditionsScreen}
        options={{
          title: LL.AcceptTermsAndConditionsScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="emailRegistrationInitiate"
        component={EmailRegistrationInitiateScreen}
        options={({ route: { params } }) => ({
          title: params?.onboarding
            ? LL.OnboardingScreen.emailBenefits.primaryButton()
            : LL.EmailRegistrationInitiateScreen.title(),
        })}
      />
      <RootNavigator.Screen
        name="emailRegistrationValidate"
        component={EmailRegistrationValidateScreen}
        options={{
          title: LL.common.codeConfirmation(),
        }}
      />
      <RootNavigator.Screen
        name="emailLoginInitiate"
        component={EmailLoginInitiateScreen}
        options={{
          title: LL.EmailLoginInitiateScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="emailLoginValidate"
        component={EmailLoginValidateScreen}
        options={{
          title: LL.common.codeConfirmation(),
        }}
      />
      {twoFactorEnforcementScreens()}
      {totpRegistrationScreens(LL)}
      <RootNavigator.Screen
        name="totpLoginValidate"
        component={TotpLoginValidateScreen}
        options={{
          title: LL.TotpLoginValidateScreen.title(),
        }}
      />
      <RootNavigator.Screen
        name="totpDeleteValidate"
        component={TotpDeleteValidateScreen}
        options={{ title: LL.AccountScreen.totp() }}
      />
      <RootNavigator.Screen
        name="loginMethodCode"
        component={LoginMethodCodeScreen}
        options={({ route }) => ({
          title: loginMethodCodeCopy(LL, route.params.addition).title,
        })}
      />
      <RootNavigator.Screen
        name="webView"
        component={WebViewScreen}
        options={{
          title: "WebView", // should be overridden by the navigate action with an initial title
        }}
      />
      <RootNavigator.Screen
        name="fullOnboardingFlow"
        component={FullOnboardingFlowScreen}
        options={{
          title: LL.FullOnboarding.title(),
        }}
      />
      <RootNavigator.Screen
        name="notificationHistory"
        component={NotificationHistoryScreen}
        options={{ title: LL.NotificationHistory.title() }}
      />
      <RootNavigator.Screen
        name="cardDashboardScreen"
        component={CardDashboardScreen}
        options={{
          title: LL.CardFlow.CardDashboard.title(),
        }}
      />
      <RootNavigator.Screen
        name="cardFeeScheduleScreen"
        component={CardFeeScheduleScreen}
        options={{
          title: LL.CardFlow.CardFeeSchedule.title(),
        }}
      />
      <RootNavigator.Screen
        name="cardDetailsScreen"
        component={CardDetailsScreen}
        options={{ title: LL.CardFlow.CardDetails.title() }}
      />
      <RootNavigator.Screen
        name="cardLimitsScreen"
        component={CardLimitsScreen}
        options={{ title: LL.CardFlow.CardLimits.title() }}
      />
      <RootNavigator.Screen
        name="cardAddToMobileWalletScreen"
        component={CardAddToMobileWalletScreen}
        options={{ title: LL.CardFlow.AddToMobileWallet.title() }}
      />
      <RootNavigator.Screen
        name="cardPersonalDetailsScreen"
        component={CardPersonalDetailsScreen}
        options={{ title: LL.CardFlow.PersonalDetails.title() }}
      />
      <RootNavigator.Screen
        name="cardSettingsScreen"
        component={CardSettingsScreen}
        options={{ title: LL.CardFlow.CardSettings.title() }}
      />
      <RootNavigator.Screen
        name="cardStatementsScreen"
        component={CardStatementsScreen}
        options={{ title: LL.CardFlow.CardStatements.title() }}
      />
      <RootNavigator.Screen
        name="cardTransactionDetailsScreen"
        component={CardTransactionDetailsScreen}
        options={{ title: LL.CardFlow.TransactionDetails.title() }}
      />
      <RootNavigator.Screen
        name="cardStatusScreen"
        component={CardStatusScreen}
        options={{ title: LL.CardFlow.CardStatus.title() }}
      />
      <RootNavigator.Screen
        name="cardShippingAddressScreen"
        component={CardShippingAddressScreen}
        options={{ title: LL.CardFlow.ShippingAddress.title() }}
      />
      <RootNavigator.Screen
        name="cardCreatePinScreen"
        component={CardCreatePinScreen}
        options={{ title: LL.CardFlow.PinScreens.CreateFlow.title() }}
      />
      <RootNavigator.Screen
        name="cardChangePinScreen"
        component={CardChangePinScreen}
        options={{ title: LL.CardFlow.PinScreens.ChangeFlow.title() }}
      />
      <RootNavigator.Screen
        name="orderCardScreen"
        component={OrderCardScreen}
        options={{ title: LL.CardFlow.OrderPhysicalCard.title() }}
      />
      <RootNavigator.Screen
        name="replaceCardScreen"
        component={ReplaceCardScreen}
        options={{ title: LL.CardFlow.ReplaceCard.title() }}
      />
      <RootNavigator.Screen
        name="selectionScreen"
        component={SelectionScreen}
        options={({ route }) => ({ title: route.params.title })}
      />
      <RootNavigator.Screen
        name="onboarding"
        component={OnboardingNavigator}
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="cardOnboardingIntroducingScreen"
        component={CardIntroducingScreen}
        options={{
          title: LL.CardFlow.Onboarding.CardIntroducing.title(),
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingDetailsScreen"
        component={OnboardingCardDetailsScreen}
        options={{
          title: LL.CardFlow.Onboarding.CardDetails.title(),
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingWelcomeScreen"
        component={WelcomeOnboardScreen}
        options={{
          title: "",
          ...noHeaderBack,
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingSubscribeScreen"
        component={CardSubscriptionScreen}
        options={{
          /** The screen sets its own title: the free offer has none. */
          title: "",
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingVerifyIdentityScreen"
        component={CardVerifyIdentityScreen}
        options={{
          /** The design leaves this step untitled. */
          title: "",
          ...headerCloseControlOptions(),
        }}
      />
      {investmentOnboardingScreens()}
      <RootNavigator.Screen
        name="cardOnboardingPersonalInfoScreen"
        component={CardPersonalInformationScreen}
        options={{
          title: LL.CardFlow.Onboarding.PersonalInformation.title(),
          ...noHeaderBack,
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingAcknowledgementScreen"
        component={CardAcknowledgementScreen}
        options={{
          title: "",
          ...headerCloseControlOptions(),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingProcessingScreen"
        component={CardProcessingScreen}
        options={{
          headerShown: false,
          gestureEnabled: false,
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingPreapprovedScreen"
        component={CardPreapprovedScreen}
        options={{
          title: "",
          ...noHeaderBack,
          ...headerCloseControlOptions({ shouldPopTo: true }),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingDeclinedScreen"
        component={CardDeclinedScreen}
        options={{
          title: "",
          ...noHeaderBack,
          ...headerCloseControlOptions({ shouldPopTo: true }),
        }}
      />
      <RootNavigator.Screen
        name="cardOnboardingApprovedScreen"
        component={CardApprovedScreen}
        options={{
          title: LL.CardFlow.CardStatus.title(),
          ...headerCloseControlOptions({ shouldPopTo: true }),
        }}
      />
      <RootNavigator.Screen
        name="cardActivationOrderOfferScreen"
        component={CardOrderOfferScreen}
        options={{ title: LL.CardFlow.CardStatus.title() }}
      />
      <RootNavigator.Screen
        name="cardActivationWalletOfferScreen"
        component={CardWalletOfferScreen}
        options={{ title: LL.CardFlow.CardStatus.title() }}
      />
      <RootNavigator.Screen
        name="cardActivationTopUpScreen"
        component={CardTopUpScreen}
        options={{
          title: "",
          ...headerCloseControlOptions({ shouldPopTo: true }),
        }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupMethod"
        component={BackupMethodScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialCloudBackup"
        component={CloudBackupScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupSecurityChecks"
        component={BackupSecurityChecksScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupPhrase"
        component={BackupPhraseScreen}
        options={{
          title: LL.BackupScreen.ManualBackup.Phrase.headerTitle(),
        }}
      />
      <RootNavigator.Screen
        name="selfCustodialViewBackupSecurityChecks"
        component={ViewBackupSecurityChecksScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialViewBackupPhrase"
        component={ViewBackupPhraseScreen}
        options={{
          title: LL.BackupScreen.ManualBackup.Phrase.headerTitle(),
        }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupPhraseConfirm"
        component={BackupPhraseConfirmScreen}
        options={{
          title: LL.BackupScreen.ManualBackup.Confirm.headerTitle(),
        }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupBundleExport"
        component={BundleExportScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialBackupSuccess"
        component={BackupSuccessScreen}
        options={{ headerShown: false, gestureEnabled: false }}
      />
      <RootNavigator.Screen
        name="selfCustodialChooseExperience"
        component={ChooseExperienceScreen}
        options={chooseExperienceOptions}
      />
      <RootNavigator.Screen
        name="selfCustodialModeSwitchSuccess"
        component={ModeSwitchSuccessScreen}
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="selfCustodialWalletCreation"
        component={WalletCreationScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="stableBalanceSettings"
        component={StableBalanceSettingsScreen}
        options={{ title: LL.StableBalance.settingsTitle() }}
      />
      <RootNavigator.Screen
        name="accountMigrationStart"
        component={MigrationGate}
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="accountMigrationEntry"
        component={MigrationEntryScreen}
        options={{ headerShown: false }}
      />
      <RootNavigator.Screen
        name="accountMigrationExplainer"
        component={MigrationExplainerScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="accountMigrationKeepReceiving"
        component={MigrationKeepReceivingScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="accountMigrationMerchantTools"
        component={MigrationMerchantToolsScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="accountMigrationDownloadHistory"
        component={MigrationDownloadHistoryScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="accountMigrationBalancesOverview"
        component={MigrationBalancesOverviewScreen}
        options={{ headerShown: false, gestureEnabled: false }}
      />
      <RootNavigator.Screen
        name="accountMigrationTransferringFunds"
        component={MigrationTransferringFundsScreen}
        options={{ headerShown: false, gestureEnabled: false }}
      />
      <RootNavigator.Screen
        name="accountMigrationContactSupport"
        component={MigrationContactSupportScreen}
        options={{ title: "", gestureEnabled: false }}
      />
      <RootNavigator.Screen
        name="selfCustodialRestoreMethod"
        component={RestoreMethodScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialRestorePhrase"
        component={RestorePhraseScreen}
        options={{ title: LL.RestoreScreen.phraseTitle(), headerRight: () => null }}
      />
      <RootNavigator.Screen
        name="selfCustodialCloudRestore"
        component={CloudRestoreScreen}
        options={{ title: "" }}
      />
      <RootNavigator.Screen
        name="selfCustodialOperatorUnreachable"
        component={OperatorUnreachableScreen}
        options={{ title: "" }}
      />
    </RootNavigator.Navigator>
  )
}

const Onboarding = createNativeStackNavigator<OnboardingStackParamList>()

export const OnboardingNavigator = () => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  return (
    <Onboarding.Navigator
      screenOptions={{
        gestureEnabled: true,
        headerBackTitle: LL.common.back(),
        headerStyle: styles.headerStyle,
        headerTitleStyle: styles.title,
        headerBackTitleStyle: styles.backTitle,
        headerTitle: renderHeaderTitle,
        headerTintColor: colors.textOnBackground,
        headerShadowVisible: false,
      }}
    >
      <Onboarding.Screen
        name="welcomeLevel1"
        component={WelcomeLevel1Screen}
        options={{
          title: LL.OnboardingScreen.welcomeLevel1.mainTitle(),
          headerLeft: headerBackControl({ canGoBack: false }),
        }}
      />
      <Onboarding.Screen
        name="emailBenefits"
        component={EmailBenefitsScreen}
        options={{
          title: LL.OnboardingScreen.emailBenefits.mainTitle(),
        }}
      />
      <Onboarding.Screen
        name="lightningBenefits"
        component={LightningBenefitsScreen}
        options={({ route }) => ({
          title: LL.OnboardingScreen.lightningBenefits.mainTitle(),
          headerLeft: headerBackControl({ canGoBack: route.params?.canGoBack }),
        })}
      />
      <Onboarding.Screen
        name="supportScreen"
        component={SupportOnboardingScreen}
        options={({ route }) => ({
          title: LL.OnboardingScreen.supportScreen.mainTitle(),
          headerLeft: headerBackControl({ canGoBack: route.params?.canGoBack }),
        })}
      />
    </Onboarding.Navigator>
  )
}

const StackContacts = createNativeStackNavigator<PeopleStackParamList>()

export const ContactNavigator = () => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  return (
    <StackContacts.Navigator
      screenOptions={{
        gestureEnabled: true,
        headerBackTitle: LL.common.back(),
        headerStyle: styles.headerStyle,
        headerTitleStyle: styles.title,
        headerBackTitleStyle: styles.backTitle,
        headerTitle: renderHeaderTitle,
        headerTintColor: colors.textOnBackground,
        headerShadowVisible: false,
        headerLeft: defaultHeaderBack,
      }}
      initialRouteName="peopleHome"
    >
      <StackContacts.Screen
        name="peopleHome"
        component={PeopleScreen}
        options={{
          title: LL.PeopleScreen.title(),
          headerShown: false,
        }}
      />
      <StackContacts.Screen
        name="contactDetail"
        component={ContactsDetailScreen}
        options={{ title: "" }}
      />
      <StackContacts.Screen
        name="allContacts"
        component={AllContactsScreen}
        options={{
          title: LL.PeopleScreen.allContacts(),
        }}
      />
      <StackContacts.Screen
        name="circlesDashboard"
        component={CirclesDashboardScreen}
        options={{
          title: LL.Circles.title(),
        }}
      />
    </StackContacts.Navigator>
  )
}
const StackPhoneValidation = createNativeStackNavigator<PhoneValidationStackParamList>()

export const PhoneLoginNavigator = () => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()

  function getTitle(type: PhoneLoginInitiateType) {
    return type === PhoneLoginInitiateType.CreateAccount
      ? LL.PhoneLoginInitiateScreen.title()
      : LL.common.phoneNumber()
  }

  return (
    <StackPhoneValidation.Navigator
      screenOptions={{
        gestureEnabled: true,
        headerBackTitle: LL.common.back(),
        headerStyle: styles.headerStyle,
        headerTitleStyle: styles.title,
        headerBackTitleStyle: styles.backTitle,
        headerTitle: renderHeaderTitle,
        headerTintColor: colors.textOnBackground,
        headerShadowVisible: false,
        headerLeft: defaultHeaderBack,
      }}
    >
      <StackPhoneValidation.Screen
        name="phoneLoginInitiate"
        options={(props) => ({
          title: props.route.params.title,
        })}
        component={PhoneLoginInitiateScreen}
      />
      <StackPhoneValidation.Screen
        name="phoneLoginValidate"
        component={PhoneLoginValidationScreen}
        options={(props) => ({
          title: getTitle(props.route.params.type),
        })}
      />
      <StackPhoneValidation.Screen
        name="telegramLoginValidate"
        component={TelegramLoginScreen}
        options={() => ({
          title: LL.PhoneLoginInitiateScreen.telegram(),
        })}
      />
    </StackPhoneValidation.Navigator>
  )
}

const Tab = createBottomTabNavigator<PrimaryStackParamList>()

export const PrimaryNavigator = () => {
  const {
    theme: { colors },
  } = useTheme()
  const tabBarStyle = useBottomTabBarStyle()

  const { LL } = useI18nContext()

  /** A migration the server finished but this device never swapped away from is completed
   *  here, before any screen renders, since no screen in the flow is mounted to do it. */
  useResumeCompletedMigration()

  return (
    <HomeGate>
      <Tab.Navigator
        initialRouteName="Home"
        screenOptions={{
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.textMuted,
          tabBarStyle,
          tabBarLabel: renderTabBarLabel,
          tabBarHideOnKeyboard: true,
        }}
      >
        <Tab.Screen
          name="Home"
          component={HomeScreen}
          options={{
            title: LL.HomeScreen.title(),
            tabBarAccessibilityLabel: LL.HomeScreen.title(),
            tabBarButtonTestID: LL.HomeScreen.title(),
            tabBarIcon: ({ color }: { color: string }) => (
              <HomeIcon {...testProps("Home")} fill={color} color={color} />
            ),
            headerShown: false,
          }}
        />
        <Tab.Screen
          name="People"
          component={ContactNavigator}
          options={{
            headerShown: false,
            title: LL.PeopleScreen.title(),
            tabBarAccessibilityLabel: LL.PeopleScreen.title(),
            tabBarButtonTestID: LL.PeopleScreen.title(),
            tabBarIcon: ({ color, focused }: { color: string; focused: boolean }) => (
              <PeopleTabIcon color={color} focused={focused} />
            ),
          }}
        />
        <Tab.Screen
          name="Map"
          component={MapScreen}
          options={{
            title: LL.MapScreen.title(),
            headerShown: false,
            tabBarAccessibilityLabel: LL.MapScreen.title(),
            tabBarButtonTestID: LL.MapScreen.title(),
            tabBarIcon: ({ color }: { color: string }) => <MapIcon color={color} />,
          }}
        />
        <Tab.Screen
          name="Earn"
          component={EarnMapScreen}
          options={{
            title: LL.EarnScreen.title(),
            headerShown: false,
            tabBarAccessibilityLabel: LL.EarnScreen.title(),
            tabBarButtonTestID: LL.EarnScreen.title(),
            tabBarIcon: ({ color }: { color: string }) => (
              <LearnIcon {...testProps("Earn")} color={color} />
            ),
          }}
        />
      </Tab.Navigator>
    </HomeGate>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  headerStyle: {
    backgroundColor: colors.backgroundDefault,
  },
  // Heading 2/Bold. The native header draws the platform font unless it names a face.
  title: {
    color: colors.textOnBackground,
    fontFamily: fonts.bold,
    fontSize: 20,
  },
  // The iOS back button label, which is native text too.
  backTitle: {
    fontFamily: fonts.regular,
  },
  // 48dp box around the 18dp icon: the margin gives back the 15dp it grew by.
  SendBitcoinScreenScanIcon: {
    ...headerIconTouchArea,
    marginRight: 5,
  },
}))
