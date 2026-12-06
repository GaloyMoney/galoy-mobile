import React from "react"
import { Modal, Platform } from "react-native"
import ReactNativeModal from "react-native-modal"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { loadLocale } from "@app/i18n/i18n-util.sync"
import { AmountEntryErrorSheet } from "@app/screens/send-bitcoin-screen/amount-entry/amount-entry-error-sheet"

import { ContextForScreen } from "../helper"

jest.mock("@app/screens/send-bitcoin-screen/hooks/use-review-exits", () => ({
  useReviewExits: () => ({ startOver: jest.fn() }),
}))

const mockNavigate = jest.fn()
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate }),
}))

/**
 * The real error sheet handing over to the real contact options (blink-wip#2357): React
 * Native can't present one modal while another is still leaving, so Contact support waits
 * for the error sheet's window to go.
 */
const renderSheet = () =>
  render(
    <ContextForScreen>
      <AmountEntryErrorSheet
        lnurlError={undefined}
        limitMessage="Over by $100.00. To increase your limit, <link>Contact support</link>"
        limitLink="support"
        selfPaymentMessage={undefined}
        feeError={undefined}
        canSetAmount
        reopenRequest={0}
        onRetryLimits={undefined}
        onRetry={undefined}
        onChangeAmount={jest.fn()}
      />
    </ContextForScreen>,
  )

const isContactVisible = () => screen.UNSAFE_getByType(ReactNativeModal).props.isVisible

/** The error sheet's own window: `BottomSheet` draws it under the system bars. */
const errorSheetWindow = () =>
  screen.UNSAFE_getAllByType(Modal).find((modal) => modal.props.navigationBarTranslucent)

const pressContactSupport = async () => {
  const link = await waitFor(() => screen.getByRole("link", { name: "Contact support" }))
  fireEvent.press(link)
}

beforeEach(() => {
  loadLocale("en")
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe("AmountEntryErrorSheet, Contact support", () => {
  it("opens the contact options on iOS only once the error sheet's window is dismissed", async () => {
    renderSheet()
    await pressContactSupport()

    expect(errorSheetWindow()?.props.visible).toBe(false)
    expect(isContactVisible()).toBe(false)

    act(() => errorSheetWindow()?.props.onDismiss())

    expect(isContactVisible()).toBe(true)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("opens the contact options on Android once the close is committed", async () => {
    jest.replaceProperty(Platform, "OS", "android")
    renderSheet()
    await pressContactSupport()

    expect(errorSheetWindow()?.props.visible).toBe(false)
    expect(isContactVisible()).toBe(true)
  })
})
