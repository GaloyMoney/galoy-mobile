// Welcome to the main entry point of the app.
//
// In this file, we'll be kicking off the app.
// language related import
import "intl-pluralrules"
import "node-libs-react-native/globals"
// needed for Buffer?
import * as React from "react"
import ErrorBoundary from "react-native-error-boundary"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import "react-native-reanimated"
import { RootSiblingParent } from "react-native-root-siblings"
import { SafeAreaProvider, initialWindowMetrics } from "react-native-safe-area-context"
// for URL; need a polyfill on react native
import "react-native-url-polyfill/auto"

import "@react-native-firebase/app"
import "@react-native-firebase/crashlytics"

import { GaloyThemeProvider } from "./components/galoy-theme-provider"
import { GaloyToast } from "./components/galoy-toast"
import { NotificationsProvider } from "./components/notifications/index"
import { PushNotificationComponent } from "./components/push-notification"
import { FeatureFlagContextProvider } from "./config/feature-flags-context"
import { hydrateFeatureFlagOverrides } from "./config/feature-flag-overrides"
import { hydrateSimulatedOutage } from "./config/simulated-outage"
import { CustodialRestrictionsProvider } from "./custodial/providers/restrictions"
import { TwoFactorEnforcementProvider } from "./custodial/providers/two-factor-enforcement"
import { WindDownStatusProvider } from "./screens/account-migration/hooks/use-wind-down-status"
import { CustodialWalletProvider } from "./custodial/providers/wallet"
import {
  AccountModeSyncMount,
  AutoConvertListenerMount,
  DisplayCurrencyFromRegionMount,
  RecoveryBundleListenerMount,
  RegionCheckTelemetryMount,
  TelemetryContextMount,
  LaunchCleanupMount,
} from "./self-custodial/components"
import { AutoConvertStatusProvider } from "./self-custodial/providers/auto-convert-status"
import { BackupStateProvider } from "./self-custodial/providers/backup-state"
import { SelfCustodialFiatRatesProvider } from "./self-custodial/providers/fiat-rates"
import { SelfCustodialWalletProvider } from "./self-custodial/providers/wallet"
import { GaloyClient } from "./graphql/client"
import { UsableHeightProvider } from "./hooks/use-is-small-device"
import { NetworkErrorComponent } from "./graphql/network-error-component"
import TypesafeI18n from "./i18n/i18n-react"
import { loadLocale } from "./i18n/i18n-util.sync"
import "./i18n/mapping"
import { AppStateWrapper } from "./navigation/app-state"
import { NavigationContainerWrapper } from "./navigation/navigation-container-wrapper"
import { RootStack } from "./navigation/root-navigator"
import { MigrationBlockerProvider } from "./screens/account-migration/hooks/use-migration-blocker"
import { ErrorScreen } from "./screens/error-screen"
import {
  IncomingTransactionSplashProvider,
  SelfCustodialSplashMount,
} from "./screens/receive-bitcoin-screen/incoming-transaction-splash"
import { MyLnUpdateSub } from "./screens/receive-bitcoin-screen/my-ln-updates-sub"
import { PersistentStateProvider } from "./store/persistent-state"
import { detectDefaultLocale } from "./utils/locale-detector"
import "./utils/logs"
import { ActionModals, ActionsProvider } from "./components/actions"
import { EnhancedModePromptProvider } from "./components/enhanced-mode-prompt"
import { RestrictedRegionProvider } from "./components/restricted-region"

// Lazy load only the default locale instead of all 27 locales
// This reduces startup time by 3-5 seconds on Android
// Other locales are loaded on-demand when user switches language
const defaultLocale = detectDefaultLocale()
loadLocale(defaultLocale)
if (__DEV__) console.log(`Loaded default locale: ${defaultLocale}`)

// Developer-only, and a no-op in a release build. Started here rather than in an effect
// so a simulated outage is already in memory by the time the Apollo client is built,
// which is what makes a reload reproduce a cold start with the backend already down.
hydrateSimulatedOutage()
hydrateFeatureFlagOverrides()

/**
 * This is the root component of our app.
 */
export const App = () => (
  /* eslint-disable-next-line react-native/no-inline-styles */
  <GestureHandlerRootView style={{ flex: 1 }}>
    {/* Every screen reads its window insets from here. React Navigation supplies a
        provider of its own inside each navigator, but only there and only after the
        first frame, so anything rendered outside or before it measured zero insets
        and drew under the system bars. */}
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <PersistentStateProvider>
        <TypesafeI18n locale={detectDefaultLocale()}>
          <GaloyClient>
            <GaloyThemeProvider>
              <FeatureFlagContextProvider>
                <CustodialWalletProvider>
                  <CustodialRestrictionsProvider>
                    <WindDownStatusProvider>
                      <TwoFactorEnforcementProvider>
                        <SelfCustodialWalletProvider>
                          {/* Inside the wallet provider, which supplies the SDK it reads the
                              fiat feed from, and above everything that prices an amount. */}
                          <SelfCustodialFiatRatesProvider>
                            <BackupStateProvider>
                              <AutoConvertStatusProvider>
                                <ActionsProvider>
                                  <MigrationBlockerProvider>
                                    <NavigationContainerWrapper>
                                      <ErrorBoundary FallbackComponent={ErrorScreen}>
                                        <RootSiblingParent>
                                          <EnhancedModePromptProvider>
                                            <RestrictedRegionProvider>
                                              <NotificationsProvider>
                                                <IncomingTransactionSplashProvider>
                                                  <MyLnUpdateSub>
                                                    <AppStateWrapper />
                                                    <PushNotificationComponent />
                                                    <AutoConvertListenerMount />
                                                    <AccountModeSyncMount />
                                                    <TelemetryContextMount />
                                                    <RegionCheckTelemetryMount />
                                                    <DisplayCurrencyFromRegionMount />
                                                    <RecoveryBundleListenerMount />
                                                    <LaunchCleanupMount />
                                                    {/* Every screen that sizes itself to the
                                                        device reads its usable height from here. */}
                                                    <UsableHeightProvider>
                                                      <RootStack />
                                                    </UsableHeightProvider>
                                                    <NetworkErrorComponent />
                                                    <ActionModals />
                                                    <SelfCustodialSplashMount />
                                                  </MyLnUpdateSub>
                                                </IncomingTransactionSplashProvider>
                                              </NotificationsProvider>
                                            </RestrictedRegionProvider>
                                          </EnhancedModePromptProvider>
                                          <GaloyToast />
                                        </RootSiblingParent>
                                      </ErrorBoundary>
                                    </NavigationContainerWrapper>
                                  </MigrationBlockerProvider>
                                </ActionsProvider>
                              </AutoConvertStatusProvider>
                            </BackupStateProvider>
                          </SelfCustodialFiatRatesProvider>
                        </SelfCustodialWalletProvider>
                      </TwoFactorEnforcementProvider>
                    </WindDownStatusProvider>
                  </CustodialRestrictionsProvider>
                </CustodialWalletProvider>
              </FeatureFlagContextProvider>
            </GaloyThemeProvider>
          </GaloyClient>
        </TypesafeI18n>
      </PersistentStateProvider>
    </SafeAreaProvider>
  </GestureHandlerRootView>
)
