jest.mock("react-native-bootsplash", () => ({
  __esModule: true,
  default: { hide: jest.fn() },
}))

jest.mock("@react-native-firebase/analytics", () => () => ({
  logScreenView: jest.fn(),
}))

jest.mock("@react-native-firebase/app-check", () => ({
  __esModule: true,
  default: () => ({
    newReactNativeFirebaseAppCheckProvider: () => ({ configure: jest.fn() }),
    initializeAppCheck: jest.fn(),
  }),
}))

jest.mock("@app/components/upgrade-account-modal", () => ({
  __esModule: true,
  UpgradeAccountModal: () => null,
}))

jest.mock("@app/navigation/boot-splash-gate", () => ({
  bootSplashGate: {
    hold: jest.fn(),
    release: jest.fn(),
    whenReleased: () => Promise.resolve(),
  },
}))

jest.mock("@app/screens/account-migration/hooks/use-migration-blocker", () => ({
  useMigrationBlocker: () => ({ isVisible: false }),
}))

jest.mock("@app/custodial/providers/two-factor-enforcement", () => {
  const { TwoFactorSessionPrompt } = jest.requireActual(
    "@app/types/two-factor-enforcement",
  )
  return {
    useTwoFactorEnforcement: () => ({
      isProtectionGateActive: false,
      isPreparingSessionStart: false,
      isSessionStartPending: false,
      sessionPrompt: TwoFactorSessionPrompt.None,
    }),
  }
})

jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => true,
}))

let mockIsSelfCustodial = false
jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => ({ isSelfCustodial: mockIsSelfCustodial }),
}))

/** The registry the real custodial check reads: loading, then settled on an account. */
let mockRegistry: { loading: boolean; activeAccount?: { type: string } } = {
  loading: true,
}
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => mockRegistry,
}))

jest.mock("@app/components/actions", () => ({
  ...jest.requireActual("@app/components/actions"),
  useActionsContext: () => ({ setActiveAction: jest.fn() }),
}))

jest.mock("@rn-vui/themed", () => ({
  ...jest.requireActual("@rn-vui/themed"),
  useTheme: () => ({ theme: { mode: "light" } }),
}))

import * as React from "react"
import { Linking, Text } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"
import {
  createNativeStackNavigator,
  NativeStackScreenProps,
} from "@react-navigation/native-stack"

import {
  navigationRef,
  NavigationContainerWrapper,
  useAuthenticationContext,
} from "@app/navigation/navigation-container-wrapper"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { AccountType } from "@app/types/wallet"

/**
 * blink-wip#2271: a card/add-funds link through the whole way it travels: the wrapper's
 * holds and queue, the custodial check on the account registry, React Navigation's
 * prefixes and the route with the Card Balance fixed as the destination.
 */

const Stack = createNativeStackNavigator<RootStackParamList>()

type ProbeProps = NativeStackScreenProps<RootStackParamList, keyof RootStackParamList>

const RouteProbe = ({ route }: ProbeProps) => (
  <Text>{`${route.name} ${JSON.stringify(route.params ?? {})}`}</Text>
)

/** The home, which unlocks the app through the real context when pressed. */
const HomeProbe = (props: ProbeProps) => {
  const { setAppUnlocked } = useAuthenticationContext()
  return (
    <Text testID="unlock" onPress={setAppUnlocked}>
      <RouteProbe {...props} />
    </Text>
  )
}

/** A fresh element each time, so a rerender reaches the wrapper and it reads the
 *  registry again. */
const app = () => (
  <NavigationContainerWrapper>
    <Stack.Navigator initialRouteName="Primary">
      <Stack.Screen name="Primary" component={HomeProbe} />
      <Stack.Screen name="conversionDetails" component={RouteProbe} />
    </Stack.Navigator>
  </NavigationContainerWrapper>
)

const TRANSFER_INTO_CARD = 'conversionDetails {"destination":"CARD"}'

/** The url the OS hands the app's own listener, as it does for Linking.openURL. */
const deliver = (url: string) => {
  const handler = jest.mocked(Linking.addEventListener).mock.calls.at(-1)?.[1]
  if (!handler) throw new Error("the wrapper registered no url handler")
  return act(() => handler({ url }))
}

const transfersIntoCard = () =>
  (navigationRef.getRootState()?.routes ?? []).filter(
    (route) => route.name === "conversionDetails",
  )

const renderApp = async () => {
  const rendered = render(app())
  await screen.findByText("Primary {}")
  return rendered
}

const unlock = () => fireEvent.press(screen.getByTestId("unlock"))

const nextTurn = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

/** Lets a url the OS is handing back arrive. */
const flushDelivery = () => act(nextTurn)

/** The registry settles on an account of this type, and the wallet follows it. */
const settleAccounts = (rendered: ReturnType<typeof render>, type: AccountType) => {
  mockRegistry = { loading: false, activeAccount: { type } }
  mockIsSelfCustodial = type === AccountType.SelfCustodial
  rendered.rerender(app())
}

describe("a card link while the accounts load", () => {
  let consoleLogSpy: jest.SpyInstance
  beforeAll(() => {
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {})
  })
  afterAll(() => consoleLogSpy.mockRestore())

  beforeEach(() => {
    jest.clearAllMocks()
    mockRegistry = { loading: true }
    mockIsSelfCustodial = false
    jest.mocked(Linking.getInitialURL).mockResolvedValue(null)
    /** The OS hands the url back on a later turn, after the queue has been cleared. */
    jest.mocked(Linking.openURL).mockImplementation(async (url: string) => {
      await nextTurn()
      deliver(url)
    })
  })

  it("opens a cold start's link once, on the Transfer into the Card Balance, after the account is known to be custodial", async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue("blink://card/add-funds")
    const rendered = await renderApp()
    unlock()
    await act(async () => {})

    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(transfersIntoCard()).toHaveLength(0)

    settleAccounts(rendered, AccountType.Custodial)

    expect(await screen.findByText(TRANSFER_INTO_CARD)).toBeTruthy()
    expect(transfersIntoCard()).toEqual([
      expect.objectContaining({ params: { destination: "CARD" } }),
    ])
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  it("opens a push's link that arrives with the app open once, after the account is known to be custodial", async () => {
    const rendered = await renderApp()
    unlock()
    await act(async () => {})

    deliver("blink:/card/add-funds")
    expect(transfersIntoCard()).toHaveLength(0)

    settleAccounts(rendered, AccountType.Custodial)

    expect(await screen.findByText(TRANSFER_INTO_CARD)).toBeTruthy()
    expect(transfersIntoCard()).toHaveLength(1)
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  it("drops the link once the account turns out not to be custodial", async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue("blink://card/add-funds")
    const rendered = await renderApp()
    unlock()
    await act(async () => {})
    expect(Linking.openURL).not.toHaveBeenCalled()

    settleAccounts(rendered, AccountType.SelfCustodial)
    await flushDelivery()

    expect(Linking.openURL).toHaveBeenCalledTimes(1)
    expect(transfersIntoCard()).toHaveLength(0)
    expect(screen.getByText("Primary {}")).toBeTruthy()
  })
})
