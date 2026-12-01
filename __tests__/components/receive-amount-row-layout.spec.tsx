import React from "react"
import { StyleSheet, View } from "react-native"
import { render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { WalletCurrency } from "@app/graphql/generated"
import {
  RECEIVE_AMOUNT_ROW_TEST_ID,
  ReceiveAmountRow,
} from "@app/components/receive-amount-row/receive-amount-row"
import theme from "@app/rne-theme/theme"
import { ConvertMoneyAmount } from "@app/screens/send-bitcoin-screen/payment-details"

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatMoneyAmount: () => "",
    getSecondaryAmountIfCurrencyIsDifferent: () => null,
  }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      AmountInputButton: { tapToSetAmount: () => "Tap to set amount" },
      common: { bitcoin: () => "Bitcoin", dollar: () => "Dollar" },
    },
  }),
}))

jest.mock("@app/utils/haptics", () => ({ haptics: { select: jest.fn() } }))
jest.mock("@app/components/amount-input/amount-input-modal", () => ({
  AmountInputModal: () => null,
}))
jest.mock("@app/components/wallet-switch", () => ({ WalletSwitch: () => null }))
jest.mock("react-native-reanimated", () => ({ __esModule: true, default: { View } }))

const convertMoneyAmount = jest.fn() as jest.Mock & ConvertMoneyAmount

const renderRow = () =>
  render(
    <ThemeProvider theme={theme}>
      <ReceiveAmountRow
        walletCurrency={WalletCurrency.Btc}
        convertMoneyAmount={convertMoneyAmount}
        setAmount={jest.fn()}
        canSetAmount
        onToggleWallet={jest.fn()}
        canToggleWallet
      />
    </ThemeProvider>,
  )

const style = (testID: string) =>
  StyleSheet.flatten(screen.getByTestId(testID).props.style)
const sectionStyle = (label: string) =>
  StyleSheet.flatten(screen.getByLabelText(label).props.style)

/**
 * The row's real style sheet, not a stand-in: a short phone slims it to the send wallet
 * card's 60, 10 + 40 + 10 with no border (blink-wip#2351).
 */
describe("ReceiveAmountRow layout", () => {
  afterEach(() => {
    mockIsSmallDevice = false
  })

  it("keeps the row 67 tall with 14 padding on a regular device", () => {
    renderRow()

    expect(style(RECEIVE_AMOUNT_ROW_TEST_ID).minHeight).toBe(67)
    expect(sectionStyle("Tap to set amount").paddingVertical).toBe(14)
    expect(sectionStyle("Toggle wallet").paddingVertical).toBe(14)
  })

  it("pads both sections 10 and lets the row go down to 60 on a small device", () => {
    mockIsSmallDevice = true
    renderRow()

    expect(style(RECEIVE_AMOUNT_ROW_TEST_ID).minHeight).toBe(60)
    expect(style(RECEIVE_AMOUNT_ROW_TEST_ID).borderWidth).toBeUndefined()
    expect(sectionStyle("Tap to set amount").paddingVertical).toBe(10)
    expect(sectionStyle("Toggle wallet").paddingVertical).toBe(10)
  })
})
