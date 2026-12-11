import React, { useState } from "react"
import { render, act } from "@testing-library/react-native"
import ReactNativeHapticFeedback from "react-native-haptic-feedback"

import {
  SUCCESS_SHORT_HOLD_MS,
  successScreenExitMs,
} from "@app/components/success-screen"
import { PaymentSendResult, WalletCurrency } from "@app/graphql/generated"
import { useIntraLedgerConversion } from "@app/hooks/use-intra-ledger-conversion"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { ConversionSuccessScreen } from "@app/screens/conversion-flow/conversion-success-screen"

import { ContextForScreen } from "../helper"

const mockPopToTop = jest.fn()
const mockReplace = jest.fn()
const mockDispatch = jest.fn()
let mockRouteParams:
  | { returnTo?: "migration" | "modeSelection"; isOnItsWay?: boolean }
  | undefined

jest.mock("@react-navigation/native", () => {
  const actualNav = jest.requireActual("@react-navigation/native")
  return {
    ...actualNav,
    useNavigation: () => ({
      popToTop: mockPopToTop,
      replace: mockReplace,
      dispatch: mockDispatch,
    }),
    useRoute: () => ({ params: mockRouteParams }),
  }
})

jest.mock("react-native-haptic-feedback", () => ({
  __esModule: true,
  default: { trigger: jest.fn() },
}))

const mockBtcSend = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useIntraLedgerPaymentSendMutation: () => [mockBtcSend, { loading: false }],
  useIntraLedgerUsdPaymentSendMutation: () => [jest.fn(), { loading: false }],
}))

const SUCCESS_DELAY = successScreenExitMs(SUCCESS_SHORT_HOLD_MS)

/** The confirm screen's path in small: the conversion hook succeeds, then the success
 *  screen takes over, as `navigateToSuccess` does. */
const ConvertThenSucceed = ({
  onReady,
}: {
  onReady: (execute: () => Promise<void>) => void
}) => {
  const [succeeded, setSucceeded] = useState(false)
  const { execute } = useIntraLedgerConversion({ onSuccess: () => setSucceeded(true) })
  onReady(() =>
    execute({
      fromWallet: { id: "btc-wallet-id", currency: WalletCurrency.Btc },
      toWallet: { id: "usd-wallet-id", currency: WalletCurrency.Usd },
      fromAmount: 10000,
    }),
  )
  return succeeded ? <ConversionSuccessScreen /> : null
}

describe("ConversionSuccessScreen", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockRouteParams = undefined
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const renderScreen = () =>
    render(
      <ContextForScreen>
        <ConversionSuccessScreen />
      </ContextForScreen>,
    )

  it("says the transfer was successful", () => {
    const { getByText } = renderScreen()

    expect(getByText("Transfer successful")).toBeTruthy()
  })

  it("says a card move blink-card still has to finish is on its way", () => {
    mockRouteParams = { isOnItsWay: true }

    const { getByText, queryByText } = renderScreen()

    expect(getByText("Transfer on its way")).toBeTruthy()
    expect(queryByText("Transfer successful")).toBeNull()
  })

  it("returns to Home after the delay for a standalone conversion", () => {
    renderScreen()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY)
    })

    expect(mockPopToTop).toHaveBeenCalledTimes(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it("hands off to the migration entry for a migration conversion", () => {
    mockRouteParams = { returnTo: "migration" }

    renderScreen()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY)
    })

    expect(mockReplace).toHaveBeenCalledWith("accountMigrationEntry")
    expect(mockPopToTop).not.toHaveBeenCalled()
  })

  it("rebuilds the settings path with Anon preselected for an Anon-switch conversion", () => {
    mockRouteParams = { returnTo: "modeSelection" }

    renderScreen()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY)
    })

    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "RESET",
        payload: expect.objectContaining({
          index: 2,
          routes: [
            { name: "Primary" },
            { name: "settings" },
            {
              name: "selfCustodialChooseExperience",
              params: { entry: "settings", initialMode: "anon" },
            },
          ],
        }),
      }),
    )
    expect(mockReplace).not.toHaveBeenCalled()
    expect(mockPopToTop).not.toHaveBeenCalled()
  })

  it("buzzes the success haptic once for a conversion that lands here", async () => {
    mockBtcSend.mockResolvedValue({
      data: { intraLedgerPaymentSend: { status: PaymentSendResult.Success, errors: [] } },
    })
    let convert = async () => {}
    const { findByText } = render(
      <ContextForScreen>
        <ConvertThenSucceed onReady={(execute) => (convert = execute)} />
      </ContextForScreen>,
    )

    await act(async () => {
      await convert()
    })
    await findByText("Transfer successful")

    const successBuzzes = jest
      .mocked(ReactNativeHapticFeedback.trigger)
      .mock.calls.filter(([type]) => type === "notificationSuccess")
    expect(successBuzzes).toHaveLength(1)
  })

  it("does not navigate before the delay elapses", () => {
    renderScreen()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY - 1)
    })

    expect(mockPopToTop).not.toHaveBeenCalled()
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
