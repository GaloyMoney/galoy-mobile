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

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({ formatMoneyAmount: () => "$418.90" }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      SendBitcoinScreen: {
        amountExceedsLimit: ({ limit }: { limit: string }) =>
          `Amount exceeds your remaining daily limit of ${limit}`,
        amountExceed: ({ balance }: { balance: string }) =>
          `Amount exceeds your balance of ${balance}`,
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
 *  (blink-wip#2354); the daily limit's upgrade actions were dropped with the move. */
describe("SendBitcoinDetailsExtraInfo", () => {
  it("shows only the message over the daily limit, with no upgrade action", () => {
    renderInfo({ amountStatus: overLimit })

    expect(screen.UNSAFE_getAllByType(GaloyErrorBox)).toHaveLength(1)
    expect(
      screen.getByText("Amount exceeds your remaining daily limit of $418.90"),
    ).toBeTruthy()
    expect(screen.queryByText("Upgrade your account")).toBeNull()
    expect(screen.queryByText("Increase your limits")).toBeNull()
  })

  it("draws the error as the centred, unfilled, announced line", () => {
    renderInfo({ amountStatus: overBalance })

    expect(screen.UNSAFE_getByType(GaloyErrorBox).props).toMatchObject({
      errorMessage: "Amount exceeds your balance of $418.90",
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
})
