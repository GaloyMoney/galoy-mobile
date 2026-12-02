import React from "react"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { WalletCurrency } from "@app/graphql/generated"
import theme from "@app/rne-theme/theme"
import { SendBitcoinDetailsExtraInfo } from "@app/screens/send-bitcoin-screen/send-bitcoin-details-extra-info"
import {
  AmountInvalidReason,
  AmountStatus,
  LimitType,
} from "@app/screens/send-bitcoin-screen/payment-details"

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      SendBitcoinScreen: {
        exceedsDailyLimit: () => "Exceeds your daily limit",
        amountExceed: () => "Exceeds available balance",
        errorLineHint: () => "Shows the details",
      },
    },
  }),
}))

const overLimit: AmountStatus = {
  validAmount: false,
  invalidReason: AmountInvalidReason.InsufficientLimit,
  remainingLimit: { amount: 41890, currency: WalletCurrency.Usd, currencyCode: "USD" },
  limitType: LimitType.Withdrawal,
}

const overBalance: AmountStatus = {
  validAmount: false,
  invalidReason: AmountInvalidReason.InsufficientBalance,
  balance: { amount: 41890, currency: WalletCurrency.Usd, currencyCode: "USD" },
}

const renderInfo = (props: React.ComponentProps<typeof SendBitcoinDetailsExtraInfo>) =>
  render(
    <ThemeProvider theme={theme}>
      <SendBitcoinDetailsExtraInfo {...props} />
    </ThemeProvider>,
  )

/** The amount step's error is one centred line in the slot under the amount
 *  (blink-wip#2354); the daily limit's upgrade action lives in its sheet (blink-wip#2357). */
describe("SendBitcoinDetailsExtraInfo", () => {
  it("shows only the message over the daily limit, with no upgrade action", () => {
    renderInfo({ amountStatus: overLimit })

    expect(screen.UNSAFE_getAllByType(GaloyErrorBox)).toHaveLength(1)
    expect(screen.getByText("Exceeds your daily limit")).toBeTruthy()
    expect(screen.queryByText("Upgrade your account")).toBeNull()
    expect(screen.queryByText("Increase your limits")).toBeNull()
  })

  it("draws the error as the centred, unfilled, announced line", () => {
    renderInfo({ amountStatus: overBalance })

    expect(screen.UNSAFE_getByType(GaloyErrorBox).props).toMatchObject({
      errorMessage: "Exceeds available balance",
      filled: false,
      centered: true,
      announce: true,
    })
  })

  it("shows a passed error ahead of the amount's own", () => {
    renderInfo({ errorMessage: "Network error", amountStatus: overBalance })

    expect(screen.UNSAFE_getByType(GaloyErrorBox).props.errorMessage).toBe(
      "Network error",
    )
  })

  it("leaves the slot empty for a valid amount", () => {
    renderInfo({ amountStatus: { validAmount: true } })

    expect(screen.UNSAFE_queryByType(GaloyErrorBox)).toBeNull()
  })

  /** blink-wip#2357: a line whose details are in the error sheet opens it again. */
  it("makes the line a button that shows its details when it has some", () => {
    const onPress = jest.fn()
    renderInfo({ amountStatus: overLimit, onPress })

    expect(screen.UNSAFE_getByType(GaloyErrorBox).props).toMatchObject({
      onPress,
      pressHint: "Shows the details",
    })
  })

  it("leaves a line with nothing more to show as text", () => {
    renderInfo({ amountStatus: overBalance })

    expect(screen.UNSAFE_getByType(GaloyErrorBox).props.onPress).toBeUndefined()
  })
})
