import React from "react"
import { Text } from "react-native"
import { act, render } from "@testing-library/react-native"
import {
  CommonActions,
  createNavigationContainerRef,
  NavigationContainer,
} from "@react-navigation/native"
import { createNativeStackNavigator } from "@react-navigation/native-stack"

import { usePaidDismiss } from "@app/screens/receive-bitcoin-screen/hooks/use-paid-dismiss"
import {
  PaymentRequestState,
  PaymentRequestStateType,
} from "@app/screens/receive-bitcoin-screen/payment/index.types"

/**
 * A second spec for the hook, on a real stack. The sibling spec hands the hook a stand-in
 * navigation, so it can say what the hook dispatched but not what the stack holds after:
 * `navigate("Primary")` read right there, yet pushed a second Home over the paid receive,
 * and Back brought that receive back. It also shows that Details, opened from the splash
 * over the receive, stays open when the receive leaves.
 */

type RootParamList = {
  Primary: undefined
  receiveBitcoin: { state: PaymentRequestStateType }
  transactionDetail: undefined
}

const Root = createNativeStackNavigator<RootParamList>()
const navigationRef = createNavigationContainerRef<RootParamList>()

const HomeStub = () => <Text>home</Text>
const DetailStub = () => <Text>detail</Text>

const ReceiveStub = ({
  route,
}: {
  route: { params: { state: PaymentRequestStateType } }
}) => {
  usePaidDismiss(route.params.state)
  return <Text>receive</Text>
}

/** Sets the receive's state by its route key, so it works with Details on top too. */
const setState = async (state: PaymentRequestStateType) => {
  const receive = navigationRef
    .getRootState()
    .routes.find((route) => route.name === "receiveBitcoin")
  await act(async () => {
    navigationRef.dispatch({
      ...CommonActions.setParams({ state }),
      source: receive?.key,
    })
  })
}

const openDetails = async () => {
  await act(async () => {
    navigationRef.navigate("transactionDetail")
  })
}

const routes = () => navigationRef.getRootState().routes.map((route) => route.name)

describe("usePaidDismiss on a real stack", () => {
  beforeEach(async () => {
    render(
      <NavigationContainer ref={navigationRef}>
        <Root.Navigator initialRouteName="Primary">
          <Root.Screen name="Primary" component={HomeStub} />
          <Root.Screen name="receiveBitcoin" component={ReceiveStub} />
          <Root.Screen name="transactionDetail" component={DetailStub} />
        </Root.Navigator>
      </NavigationContainer>,
    )
    await act(async () => {
      navigationRef.navigate("receiveBitcoin", { state: PaymentRequestState.Created })
    })
  })

  it("returns to the existing Home once a Dollar receive settles", async () => {
    await setState(PaymentRequestState.Converting)
    await setState(PaymentRequestState.Paid)

    expect(routes()).toEqual(["Primary"])
    expect(navigationRef.canGoBack()).toBe(false)
  })

  it("keeps Details open, over Home, when a Dollar receive settles under it", async () => {
    await setState(PaymentRequestState.Converting)
    await openDetails()
    await setState(PaymentRequestState.Paid)

    expect(routes()).toEqual(["Primary", "transactionDetail"])
  })

  it("leaves a plain receive for Home after 5 s", async () => {
    jest.useFakeTimers()
    try {
      await setState(PaymentRequestState.Paid)
      await act(async () => {
        jest.advanceTimersByTime(5000)
      })

      expect(routes()).toEqual(["Primary"])
    } finally {
      jest.useRealTimers()
    }
  })

  it("keeps Details open, over Home, when a plain receive leaves under it", async () => {
    jest.useFakeTimers()
    try {
      await setState(PaymentRequestState.Paid)
      await openDetails()
      await act(async () => {
        jest.advanceTimersByTime(5000)
      })

      expect(routes()).toEqual(["Primary", "transactionDetail"])
    } finally {
      jest.useRealTimers()
    }
  })
})
