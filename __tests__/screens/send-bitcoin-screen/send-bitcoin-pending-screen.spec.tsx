import React from "react"
import { act, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@rn-vui/themed"

import TypesafeI18n from "@app/i18n/i18n-react"
import { i18nObject } from "@app/i18n/i18n-util"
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

const mockPopToTop = jest.fn()
let mockRouteParams: { paymentType?: string } | undefined

// No navigator here: focus is mount. The covered case runs on a real stack, in
// send-bitcoin-pending-screen.stack.spec.tsx.
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    popToTop: mockPopToTop,
    isFocused: () => true,
    addListener: () => () => {},
  }),
  useRoute: () => ({ params: mockRouteParams }),
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual<typeof import("react")>("react").useEffect(callback, [callback]),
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

loadLocale("en")
const LL = i18nObject("en")

const renderPending = () =>
  render(
    <ThemeProvider theme={theme}>
      <TypesafeI18n locale="en">
        <SendBitcoinPendingScreen />
      </TypesafeI18n>
    </ThemeProvider>,
  )

describe("SendBitcoinPendingScreen", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    mockPopToTop.mockClear()
    mockRouteParams = undefined
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("shows the Lightning pending copy, with no receipt", () => {
    renderPending()

    expect(screen.getByText(LL.SendBitcoinScreen.pendingTitle())).toBeTruthy()
    expect(screen.getByText(LL.SendBitcoinScreen.pendingBody())).toBeTruthy()
    expect(screen.queryByText(LL.SendBitcoinScreen.amount())).toBeNull()
  })

  /** The pictogram is hidden from screen readers, so the chips are only found with
   *  hidden elements included. */
  it("joins the Lightning and QR chips", () => {
    renderPending()

    expect(
      screen.getByTestId("icon-lightning", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(
      screen.getByTestId("icon-qr-code", { includeHiddenElements: true }),
    ).toBeTruthy()
  })

  it("joins the chain and QR chips for an on-chain send", () => {
    mockRouteParams = { paymentType: "onchain" }
    renderPending()

    expect(screen.getByTestId("icon-chain", { includeHiddenElements: true })).toBeTruthy()
    expect(
      screen.queryByTestId("icon-lightning", { includeHiddenElements: true }),
    ).toBeNull()
    expect(
      screen.getByTestId("icon-qr-code", { includeHiddenElements: true }),
    ).toBeTruthy()
  })

  it("goes Home once the standard hold has passed, and not before", () => {
    renderPending()

    act(() => {
      jest.advanceTimersByTime(SIGNAL_MS - 1)
    })
    expect(mockPopToTop).not.toHaveBeenCalled()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(mockPopToTop).toHaveBeenCalledTimes(1)
  })
})
