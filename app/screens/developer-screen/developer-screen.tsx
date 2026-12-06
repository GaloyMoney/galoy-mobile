import * as React from "react"
import {
  Alert,
  DevSettings,
  Linking,
  View,
  Share,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native"
import DeviceInfo from "react-native-device-info"
import { ScrollView } from "react-native-gesture-handler"
import { InAppBrowser } from "react-native-inappbrowser-reborn"

import { gql, useApolloClient } from "@apollo/client"
import { GaloyInput } from "@app/components/atomic/galoy-input"
import {
  GALOY_INSTANCES,
  possibleGaloyInstanceNames,
  SPARK_EXPLORER_TX_URL,
} from "@app/config"
import {
  FLAG_OVERRIDES,
  FlagOverride,
  setFeatureFlagOverride,
  useFeatureFlagOverrides,
  type FeatureFlagOverrides,
} from "@app/config/feature-flag-overrides"
import {
  SEND_FAULT_MODES,
  SendFaultMode,
  setSendFaultMode,
  useSendFaultMode,
} from "@app/config/send-fault-injection"
import {
  OUTAGE_MODES,
  OutageMode,
  setSimulatedOutage,
  useSimulatedOutage,
  type SimulatedOutage,
} from "@app/config/simulated-outage"
import { isSendFaultInjectionAvailable } from "@app/graphql/send-fault-injection-link"
import {
  testBulletinsStore,
  useTestBulletins,
} from "@app/components/notifications/test-bulletins-store"
import { activateBeta } from "@app/graphql/client-only-query"
import { useBetaQuery, useDebugScreenQuery, useLevelQuery } from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { useAppConfig } from "@app/hooks/use-app-config"
import { cancelPendingClipboardClear } from "@app/hooks/use-clipboard"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import Clipboard from "@react-native-clipboard/clipboard"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { Button, Text, makeStyles } from "@rn-vui/themed"

import { Screen } from "@app/components/screen"
import { usePriceConversion, useSaveSessionProfile } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"
import useLogout from "../../hooks/use-logout"
import { crashForTesting } from "../../utils/error-reporting"
import { addDeviceToken } from "../../utils/notifications"
import { testProps } from "../../utils/testProps"
import useAppCheckToken from "../get-started-screen/use-device-token"

gql`
  query debugScreen {
    me {
      id
      defaultAccount {
        id
      }
    }
  }
`

const usingHermes = typeof HermesInternal === "object" && HermesInternal !== null

export const DeveloperScreen: React.FC = () => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const client = useApolloClient()
  const { usdPerSat } = usePriceConversion()
  const { logout } = useLogout()
  const { saveProfile } = useSaveSessionProfile()

  const { navigate } = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const testBulletins = useTestBulletins()

  const { appConfig, saveTokenAndInstance } = useAppConfig()
  const token = appConfig.token

  const simulatedOutage = useSimulatedOutage()
  const flagOverrides = useFeatureFlagOverrides()
  const sendFaultMode = useSendFaultMode()
  const canInjectSendFaults = isSendFaultInjectionAvailable(appConfig.galoyInstance.id)

  const { data: dataLevel } = useLevelQuery({ fetchPolicy: "cache-only" })
  const level = String(dataLevel?.me?.defaultAccount?.level)

  const { data: dataDebug } = useDebugScreenQuery()
  const accountId = dataDebug?.me?.defaultAccount?.id

  const currentGaloyInstance = appConfig.galoyInstance

  const [urlWebView, setUrlWebView] = React.useState(currentGaloyInstance.fiatUrl)
  const [urlInAppBrowser, setUrlInAppBrowser] = React.useState(
    currentGaloyInstance.kycUrl,
  )

  React.useEffect(() => {
    setUrlWebView(`${currentGaloyInstance.fiatUrl}?accountId=${accountId}`)
    setUrlInAppBrowser(`${currentGaloyInstance.kycUrl}?accountId=${accountId}`)
  }, [accountId, currentGaloyInstance.fiatUrl, currentGaloyInstance.kycUrl])

  const [newToken, setNewToken] = React.useState(token)

  const [newGraphqlUri, setNewGraphqlUri] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.graphqlUri : "",
  )
  const [newGraphqlWslUri, setNewGraphqlWslUri] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.graphqlWsUri : "",
  )
  const [newPosUrl, setNewPosUrl] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.posUrl : "",
  )

  const [newKycUrl, setNewKycUrl] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.kycUrl : "",
  )

  const [newFiatUrl, setNewFiatUrl] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.fiatUrl : "",
  )

  const [newRestUrl, setNewRestUrl] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.authUrl : "",
  )

  const [newLnAddressHostname, setNewLnAddressHostname] = React.useState(
    currentGaloyInstance.id === "Custom" ? currentGaloyInstance.lnAddressHostname : "",
  )

  const [newGaloyInstance, setNewGaloyInstance] = React.useState(currentGaloyInstance.id)

  const isAuthed = useIsAuthed()
  const dataBeta = useBetaQuery({ skip: !isAuthed })
  const beta = dataBeta.data?.beta ?? false

  const changesHaveBeenMade =
    newToken !== token ||
    (newGaloyInstance !== currentGaloyInstance.id && newGaloyInstance !== "Custom") ||
    (newGaloyInstance === "Custom" &&
      Boolean(newGraphqlUri) &&
      Boolean(newGraphqlWslUri) &&
      Boolean(newPosUrl) &&
      Boolean(newRestUrl) &&
      (newGraphqlUri !== currentGaloyInstance.graphqlUri ||
        newGraphqlWslUri !== currentGaloyInstance.graphqlWsUri ||
        newPosUrl !== currentGaloyInstance.posUrl ||
        newKycUrl !== currentGaloyInstance.kycUrl ||
        newFiatUrl !== currentGaloyInstance.fiatUrl ||
        newRestUrl !== currentGaloyInstance.authUrl ||
        newLnAddressHostname !== currentGaloyInstance.lnAddressHostname))

  React.useEffect(() => {
    if (newGaloyInstance === currentGaloyInstance.id) {
      setNewToken(token)
    } else {
      setNewToken("")
    }
  }, [newGaloyInstance, currentGaloyInstance, token])

  const appCheckToken = useAppCheckToken({})

  const openInAppBrowser = async () => {
    try {
      if (await InAppBrowser.isAvailable()) {
        const result = await InAppBrowser.open(urlInAppBrowser, {
          // iOS Properties
          dismissButtonStyle: "cancel",
          preferredBarTintColor: "#453AA4",
          preferredControlTintColor: "white",
          readerMode: false,
          animated: true,
          modalPresentationStyle: "fullScreen",
          modalTransitionStyle: "coverVertical",
          modalEnabled: true,
          enableBarCollapsing: false,
          // Android Properties
          showTitle: true,
          toolbarColor: "#6200EE",
          secondaryToolbarColor: "black",
          navigationBarColor: "black",
          navigationBarDividerColor: "white",
          enableUrlBarHiding: true,
          enableDefaultShare: true,
          forceCloseOnRedirection: false,
          // Specify full animation resource identifier(package:anim/name)
          // or only resource name(in case of animation bundled with app).
          animations: {
            startEnter: "slide_in_right",
            startExit: "slide_out_left",
            endEnter: "slide_in_left",
            endExit: "slide_out_right",
          },
          headers: {
            "my-custom-header": "my custom header value",
          },
          hasBackButton: true,
        })
        // await this.sleep(800)
        Alert.alert(JSON.stringify(result))
      } else Linking.openURL(urlInAppBrowser)
    } catch (error) {
      if (error instanceof Error) {
        Alert.alert(error.message)
      }
    }
  }

  const handleSave = async () => {
    await logout({ stateToDefault: false })

    if (newGaloyInstance === "Custom") {
      await saveTokenAndInstance({
        instance: {
          id: "Custom",
          graphqlUri: newGraphqlUri,
          graphqlWsUri: newGraphqlWslUri,
          authUrl: newRestUrl,
          posUrl: newPosUrl,
          kycUrl: newKycUrl,
          fiatUrl: newFiatUrl,
          lnAddressHostname: newLnAddressHostname,
          name: "Custom", // TODO: make configurable
          blockExplorer: "https://mempool.space/tx/", // TODO make configurable
          sparkExplorer: SPARK_EXPLORER_TX_URL,
          esignMintUrl: "", // TODO make configurable
        },
        token: newToken || "",
      })
      await saveProfile(newToken || "")
    }

    const newGaloyInstanceObject = GALOY_INSTANCES.find(
      (instance) => instance.id === newGaloyInstance,
    )

    if (newGaloyInstanceObject) {
      await saveTokenAndInstance({
        instance: newGaloyInstanceObject,
        token: newToken || "",
      })
      await saveProfile(newToken || "")
      return
    }

    await saveProfile(newToken || "")
  }

  return (
    <Screen>
      <ScrollView {...testProps("developer-screen-scroll-view")}>
        <View style={styles.screenContainer}>
          <Button
            title="Log out"
            containerStyle={styles.button}
            onPress={async () => {
              await logout()
              Alert.alert("state successfully deleted. Restart your app")
            }}
            {...testProps("logout button")}
          />
          <Button
            title="Send device token"
            containerStyle={styles.button}
            onPress={async () => {
              if (token && client) {
                addDeviceToken(client)
              }
            }}
          />
          <Button
            title={`Beta features: ${beta}`}
            containerStyle={styles.button}
            onPress={async () => activateBeta(client, !beta)}
          />
          {__DEV__ && (
            <>
              <Button
                title="Reload"
                containerStyle={styles.button}
                onPress={() => DevSettings.reload()}
              />
              <Button
                title="Crash test"
                containerStyle={styles.button}
                onPress={() => {
                  crashForTesting()
                }}
              />
            </>
          )}
          <GaloyInput
            {...testProps("Url in app browser")}
            label="Url in app browser"
            value={urlInAppBrowser}
            onChangeText={setUrlInAppBrowser}
            selectTextOnFocus
          />
          <Button
            title="Open in app browser"
            containerStyle={styles.button}
            {...testProps("Open in app browser")}
            onPress={openInAppBrowser}
          />
          <GaloyInput
            {...testProps("Url webview")}
            label="Url webview"
            value={urlWebView}
            onChangeText={setUrlWebView}
            selectTextOnFocus
          />
          <Button
            title="Navigate to webview"
            containerStyle={styles.button}
            {...testProps("Navigate to webview")}
            onPress={() =>
              navigate("webView", {
                url: urlWebView,
                allowArbitraryUrl: true,
              })
            }
          />
          {__DEV__ && (
            <FeatureFlagOverrideControls
              overrides={flagOverrides}
              buttonStyles={{
                selected: styles.selectedInstanceButton,
                notSelected: styles.notSelectedInstanceButton,
              }}
              headerStyle={styles.textHeader}
            />
          )}
          {__DEV__ && (
            <SimulatedOutageControls
              outage={simulatedOutage}
              buttonStyles={{
                selected: styles.selectedInstanceButton,
                notSelected: styles.notSelectedInstanceButton,
              }}
              headerStyle={styles.textHeader}
            />
          )}
          {canInjectSendFaults && (
            <SendFaultControls
              mode={sendFaultMode}
              buttonStyles={{
                selected: styles.selectedInstanceButton,
                notSelected: styles.notSelectedInstanceButton,
              }}
              headerStyle={styles.textHeader}
            />
          )}
          <Text style={styles.textHeader}>Trigger Bulletins</Text>
          <Button
            title="Onboarding Phase 1: KYC"
            containerStyle={styles.button}
            onPress={() =>
              testBulletinsStore.add({
                id: `test-deeplink-${Date.now()}`,
                title: "Blink Private is here!",
                body: "Sign up to get your Visa card and more.",
                type: "deep-link",
                deepLink: "card/onboarding",
              })
            }
          />
          <Button
            title="Onboarding Phase 2: Investment"
            containerStyle={styles.button}
            onPress={() =>
              testBulletinsStore.add({
                id: `test-deeplink-invest-${Date.now()}`,
                /** The title the flow's first screen shows, read from the same place so
                 *  the test card cannot drift from it. */
                title: LL.CardFlow.Onboarding.WelcomeInvest.welcomeMessage.title(),
                body: "You are invited to participate in the Blink financing round. For Blink fans only.",
                type: "deep-link",
                deepLink: "card/onboarding/investment",
              })
            }
          />
          <Button
            title="Onboarding Phase 3: Card Dashboard"
            containerStyle={styles.button}
            onPress={() =>
              testBulletinsStore.add({
                id: `test-deeplink-dashboard-${Date.now()}`,
                title: "Your Card is now live!",
                body: "You can start using it instantly.",
                type: "deep-link",
                deepLink: "card/onboarding/approved",
              })
            }
          />
          {testBulletins.length > 0 && (
            <Button
              title="Clear All Test Notifications"
              color="red"
              containerStyle={styles.button}
              onPress={() => testBulletinsStore.clear()}
            />
          )}
          <View>
            <Text style={styles.textHeader}>{DeviceInfo.getReadableVersion()}</Text>
            <Text style={styles.textHeader}>Account info</Text>
            <Text>AccountId: </Text>
            <Text selectable>{accountId}</Text>
            <Text>Level: {level}</Text>
            <Text>Token Present: {String(Boolean(token))}</Text>
            <Text style={styles.textHeader}>Environment Information</Text>
            <Text selectable>Galoy Instance: {appConfig.galoyInstance.id}</Text>
            <Text selectable>GQL_URL: {appConfig.galoyInstance.graphqlUri}</Text>
            <Text selectable>GQL_WS_URL: {appConfig.galoyInstance.graphqlWsUri}</Text>
            <Text selectable>POS URL: {appConfig.galoyInstance.posUrl}</Text>
            <Text selectable>
              LN Address Hostname: {appConfig.galoyInstance.lnAddressHostname}
            </Text>
            <Text selectable>
              USD per 1 sat: {usdPerSat ? `$${usdPerSat}` : "No price data"}
            </Text>
            <Text>Hermes: {String(Boolean(usingHermes))}</Text>
            <Button
              {...testProps("Save Changes")}
              title="Save changes"
              style={styles.button}
              onPress={handleSave}
              disabled={!changesHaveBeenMade}
            />
            <Text style={styles.textHeader}>Update Environment</Text>
            {possibleGaloyInstanceNames.map((instanceName) => (
              <Button
                key={instanceName}
                title={instanceName}
                onPress={() => {
                  setNewGaloyInstance(instanceName)
                }}
                {...testProps(`${instanceName} button`)}
                buttonStyle={
                  instanceName === newGaloyInstance
                    ? styles.selectedInstanceButton
                    : styles.notSelectedInstanceButton
                }
                titleStyle={
                  instanceName === newGaloyInstance
                    ? styles.selectedInstanceButton
                    : styles.notSelectedInstanceButton
                }
                containerStyle={
                  instanceName === newGaloyInstance
                    ? styles.selectedInstanceButton
                    : styles.notSelectedInstanceButton
                }
                {...testProps(`${instanceName} Button`)}
              />
            ))}
            <GaloyInput
              {...testProps("Input access token")}
              label="Access Token"
              placeholder={"Access token"}
              value={newToken}
              secureTextEntry={true}
              onChangeText={setNewToken}
              selectTextOnFocus
            />
            <Button
              {...testProps("Copy access token")}
              title="Copy access token"
              containerStyle={styles.button}
              onPress={async () => {
                cancelPendingClipboardClear()
                Clipboard.setString(newToken || "")
                Alert.alert("Token copied in clipboard.")
              }}
              disabled={!newToken}
            />
            <Button
              {...testProps("Share access token")}
              title="Share access token"
              containerStyle={styles.button}
              onPress={async () => {
                Share.share({ message: newToken || "" })
              }}
              disabled={!newToken}
            />
            {newGaloyInstance === "Custom" && (
              <>
                <GaloyInput
                  label="Graphql Uri"
                  placeholder={"Graphql Uri"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newGraphqlUri}
                  onChangeText={setNewGraphqlUri}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="Graphql Ws Uri"
                  placeholder={"Graphql Ws Uri"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newGraphqlWslUri}
                  onChangeText={setNewGraphqlWslUri}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="POS Url"
                  placeholder={"POS Url"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newPosUrl}
                  onChangeText={setNewPosUrl}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="Kyc Url"
                  placeholder={"Kyc Url"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newKycUrl}
                  onChangeText={setNewKycUrl}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="Fiat Url"
                  placeholder={"Fiat Url"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newFiatUrl}
                  onChangeText={setNewFiatUrl}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="Rest Url"
                  placeholder={"Rest Url"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newRestUrl}
                  onChangeText={setNewRestUrl}
                  selectTextOnFocus
                />
                <GaloyInput
                  label="LN Address Hostname"
                  placeholder={"LN Address Hostname"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={newLnAddressHostname}
                  onChangeText={setNewLnAddressHostname}
                  selectTextOnFocus
                />
              </>
            )}
            <Text selectable>{appCheckToken}</Text>
          </View>
        </View>
      </ScrollView>
    </Screen>
  )
}

type OutageButtonStyles = {
  selected: StyleProp<ViewStyle>
  notSelected: StyleProp<ViewStyle>
}

const OUTAGE_SERVICES: ReadonlyArray<{ key: keyof SimulatedOutage; label: string }> = [
  { key: "graphql", label: "GraphQL API" },
  { key: "lnurlServer", label: "LNURL server" },
]

/** The controls sit outside the screen's `makeStyles` scope and need one margin. */
const outageButtonContainer: ViewStyle = { marginVertical: 6 }

const OVERRIDABLE_FLAGS: ReadonlyArray<{
  key: keyof FeatureFlagOverrides
  label: string
}> = [
  { key: "nonCustodialEnabled", label: "nonCustodialEnabled" },
  { key: "stableBalanceEnabled", label: "stableBalanceEnabled" },
]

const FLAG_OVERRIDE_LABELS: Record<FlagOverride, string> = {
  [FlagOverride.Default]: "Remote",
  [FlagOverride.On]: "On",
  [FlagOverride.Off]: "Off",
}

/**
 * Forces the self-custodial rollout flags, which otherwise come from Remote Config and
 * default to false — so on an emulator without Play Services the fetch fails and the
 * self-custodial path is simply absent. "Remote" hands the flag back to whatever the
 * fetch resolved to. Dev builds only.
 *
 * Read when the flag context renders, so a change applies on the next render; a reload
 * is only needed for the parts of the app that read a flag once at startup.
 */
const FeatureFlagOverrideControls: React.FC<{
  overrides: FeatureFlagOverrides
  buttonStyles: OutageButtonStyles
  headerStyle: StyleProp<TextStyle>
}> = ({ overrides, buttonStyles, headerStyle }) => (
  <View>
    <Text style={headerStyle}>Override rollout flags</Text>
    {OVERRIDABLE_FLAGS.map(({ key, label }) => (
      <View key={key}>
        <Text>{label}</Text>
        {FLAG_OVERRIDES.map((override) => {
          const isSelected = overrides[key] === override
          const style = isSelected ? buttonStyles.selected : buttonStyles.notSelected
          return (
            <Button
              key={override}
              title={FLAG_OVERRIDE_LABELS[override]}
              onPress={() => setFeatureFlagOverride({ [key]: override })}
              {...testProps(`flag ${key} ${override}`)}
              buttonStyle={style}
              titleStyle={style}
              containerStyle={style}
            />
          )
        })}
      </View>
    ))}
  </View>
)

const OUTAGE_MODE_LABELS: Record<OutageMode, string> = {
  [OutageMode.Off]: "Up",
  [OutageMode.Refused]: "Refused",
  [OutageMode.Unreachable]: "Timeout",
}

/**
 * Points a service at a host that cannot answer, so the self-custodial paths that must
 * survive an outage can be exercised without stopping a backend. Dev builds only.
 *
 * The GraphQL switch takes effect on the next render — the Apollo client is rebuilt from
 * the instance's URIs. The LNURL switch reaches the SDK through its config, which is read
 * at connect, so it needs a reload to apply to an already-connected wallet.
 */
const SimulatedOutageControls: React.FC<{
  outage: SimulatedOutage
  buttonStyles: OutageButtonStyles
  headerStyle: StyleProp<TextStyle>
}> = ({ outage, buttonStyles, headerStyle }) => (
  <View>
    <Text style={headerStyle}>Simulate Blink service outage</Text>
    {OUTAGE_SERVICES.map(({ key, label }) => (
      <View key={key}>
        <Text>{label}</Text>
        {OUTAGE_MODES.map((mode) => {
          const isSelected = outage[key] === mode
          const style = isSelected ? buttonStyles.selected : buttonStyles.notSelected
          return (
            <Button
              key={mode}
              title={OUTAGE_MODE_LABELS[mode]}
              onPress={() => setSimulatedOutage({ [key]: mode })}
              {...testProps(`outage ${key} ${mode}`)}
              buttonStyle={style}
              titleStyle={style}
              containerStyle={style}
            />
          )
        })}
      </View>
    ))}
    <Button
      title="Reload (apply to the connected SDK)"
      containerStyle={outageButtonContainer}
      onPress={() => DevSettings.reload()}
    />
  </View>
)

const SEND_FAULT_MODE_LABELS: Record<SendFaultMode, string> = {
  [SendFaultMode.Off]: "Off",
  [SendFaultMode.DropAnswer]: "Drop the answer",
  [SendFaultMode.FailBeforeSend]: "Fail before sending",
  [SendFaultMode.SlowThenDrop]: "Drop the answer after 90 s",
  [SendFaultMode.HistoryDown]: "Fail the history lookups",
}

/**
 * Breaks custodial sends on purpose, to try on staging what the app does with a send
 * whose outcome was lost. Dev builds against staging only; held in memory, so a relaunch
 * turns it off.
 */
const SendFaultControls: React.FC<{
  mode: SendFaultMode
  buttonStyles: OutageButtonStyles
  headerStyle: StyleProp<TextStyle>
}> = ({ mode, buttonStyles, headerStyle }) => (
  <View>
    <Text style={headerStyle}>Break custodial sends (staging)</Text>
    {SEND_FAULT_MODES.map((option) => {
      const isSelected = mode === option
      const style = isSelected ? buttonStyles.selected : buttonStyles.notSelected
      return (
        <Button
          key={option}
          title={SEND_FAULT_MODE_LABELS[option]}
          onPress={() => setSendFaultMode(option)}
          {...testProps(`send fault ${option}`)}
          buttonStyle={style}
          titleStyle={style}
          containerStyle={style}
        />
      )
    })}
  </View>
)

const useStyles = makeStyles(({ colors }) => ({
  button: {
    marginVertical: 6,
  },
  screenContainer: {
    marginHorizontal: 12,
    marginBottom: 40,
  },
  textHeader: {
    fontSize: 18,
    marginVertical: 12,
  },
  selectedInstanceButton: {
    backgroundColor: colors.surfaceInteractive,
    color: colors.backgroundDefault,
  },
  notSelectedInstanceButton: {
    backgroundColor: colors.backgroundDefault,
    color: colors.textDisabled,
  },
}))
