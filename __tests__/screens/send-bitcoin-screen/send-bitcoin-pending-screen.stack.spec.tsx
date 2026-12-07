import React from "react"
import { Text } from "react-native"
import { act, render } from "@testing-library/react-native"
import {
  createNavigationContainerRef,
  NavigationContainer,
} from "@react-navigation/native"
import { createNativeStackNavigator } from "@react-navigation/native-stack"
import { ThemeProvider } from "@rn-vui/themed"

import TypesafeI18n from "@app/i18n/i18n-react"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import theme from "@app/rne-theme/theme"

// Only the worklet hooks are replaced, as in the busy-state spec: the real module's
// `default` has to survive for gesture-handler, which `Screen` imports.
jest.mock("react-native-reanimated", () => ({
  ...jest.requireActual<object>("react-native-reanimated"),
  __esModule: true,
  useSharedValue: (initial: number) => ({ value: initial }),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => true,
  withTiming: (value: number) => value,
  withRepeat: (value: number) => value,
  cancelAnimation: jest.fn(),
}))

// The screen follows a send only when it is given one to watch; these specs give it none,
// so nothing is looked up and the hold ends unanswered.
jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useApolloClient: () => ({}),
}))
jest.mock("@app/hooks/use-is-self-custodial-account", () => ({
  useIsSelfCustodialAccount: () => false,
}))

// eslint-disable-next-line import/first
import { SIGNAL_MS } from "@app/components/busy-state"
// eslint-disable-next-line import/first
import SendBitcoinPendingScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-pending-screen"

/**
 * A second spec for the screen, on a real stack. The sibling spec treats mount as focus,
 * so it cannot see the hold run out under a route that covers the screen: `popToTop`
 * there took the covering route with it, and when that route was the app lock, it
 * exposed Home while the app was still locked.
 */

type RootParamList = {
  Primary: undefined
  sendBitcoinPending: undefined
  authenticationCheck: undefined
}

const Root = createNativeStackNavigator<RootParamList>()
const navigationRef = createNavigationContainerRef<RootParamList>()

const HomeStub = () => <Text>home</Text>
const LockStub = () => <Text>lock</Text>

const routes = () => navigationRef.getRootState().routes.map((route) => route.name)

const elapse = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms)
  })
}

loadLocale("en")

describe("SendBitcoinPendingScreen on a real stack", () => {
  beforeEach(async () => {
    jest.useFakeTimers()
    render(
      <ThemeProvider theme={theme}>
        <TypesafeI18n locale="en">
          <NavigationContainer ref={navigationRef}>
            <Root.Navigator initialRouteName="Primary">
              <Root.Screen name="Primary" component={HomeStub} />
              <Root.Screen
                name="sendBitcoinPending"
                component={SendBitcoinPendingScreen}
              />
              <Root.Screen name="authenticationCheck" component={LockStub} />
            </Root.Navigator>
          </NavigationContainer>
        </TypesafeI18n>
      </ThemeProvider>,
    )
    await act(async () => {
      navigationRef.navigate("sendBitcoinPending")
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("goes Home once the hold has passed", async () => {
    await elapse(SIGNAL_MS)

    expect(routes()).toEqual(["Primary"])
  })

  it("leaves the app lock in place when the hold runs out under it", async () => {
    await act(async () => {
      navigationRef.navigate("authenticationCheck")
    })
    await elapse(SIGNAL_MS)

    expect(routes()).toEqual(["Primary", "sendBitcoinPending", "authenticationCheck"])
  })

  it("goes Home once the route that covered it is gone", async () => {
    await act(async () => {
      navigationRef.navigate("authenticationCheck")
    })
    await elapse(SIGNAL_MS)
    await act(async () => {
      navigationRef.goBack()
    })

    expect(routes()).toEqual(["Primary"])
  })
})
