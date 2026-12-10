import React from "react"
import { Text as ReactNativeText, View } from "react-native"
import { render, fireEvent } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { ReceiveAmountRow } from "@app/components/receive-amount-row"
import { ConvertMoneyAmount } from "@app/screens/send-bitcoin-screen/payment-details"
import { CARD, MoneyAmount, WalletOrDisplayCurrency } from "@app/types/amounts"
import { haptics } from "@app/utils/haptics"

jest.mock("@app/utils/haptics", () => ({ haptics: { select: jest.fn() } }))

const mockFormatMoneyAmount = jest.fn(
  ({ moneyAmount }: { moneyAmount: MoneyAmount<WalletOrDisplayCurrency> }) =>
    `$${moneyAmount.amount}`,
)

const mockGetSecondary = jest.fn(() => null)

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatMoneyAmount: mockFormatMoneyAmount,
    getSecondaryAmountIfCurrencyIsDifferent: mockGetSecondary,
  }),
}))

jest.mock("@rn-vui/themed", () => ({
  Text: (props: React.ComponentProps<typeof ReactNativeText>) => (
    <ReactNativeText {...props} />
  ),
  useTheme: () => ({
    theme: {
      colors: {
        textOnBackground: "textOnBackground",
        textSecondary: "textSecondary",
        surfaceInteractive: "surfaceInteractive",
        background: "background",
      },
    },
  }),
  makeStyles: () => () => ({
    container: {},
    disabledOverlay: {},
    textDisabled: { opacity: 0.5 },
    iconHidden: { opacity: 0 },
    amountSection: {},
    amountText: {},
    placeholderText: {},
    secondaryText: {},
    walletSection: {},
  }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      AmountInputButton: {
        tapToSetAmount: () => "Tap to set amount",
      },
      common: {
        bitcoin: () => "Bitcoin",
        dollar: () => "Dollar",
      },
    },
  }),
}))

jest.mock("@app/components/animations", () => ({
  useAlternatingSpin: () => ({
    triggerSpin: jest.fn(),
    spinStyle: {},
  }),
}))

const mockPillProps = jest.fn()
const mockEqualWidthStyle = { width: 72 }
jest.mock("@app/components/atomic/currency-pill", () => ({
  CurrencyPill: (props: { currency: string }) => {
    mockPillProps(props)
    return <View testID={`currency-pill-${props.currency}`} />
  },
  useEqualPillWidth: () => ({
    widthStyle: mockEqualWidthStyle,
    onPillLayout: () => jest.fn(),
  }),
}))

jest.mock("@app/components/atomic/galoy-icon", () => ({
  GaloyIcon: ({ name }: { name: string }) => <View testID={`galoy-icon-${name}`} />,
}))

jest.mock("@app/components/amount-input/amount-input-modal", () => ({
  AmountInputModal: () => null,
}))

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View },
}))

const mockConvertMoneyAmount = jest.fn(() => ({
  amount: 100,
  currency: "DisplayCurrency",
  currencyCode: "USD",
})) as jest.Mock & ConvertMoneyAmount

describe("ReceiveAmountRow", () => {
  const mockSetAmount = jest.fn()
  const mockOnToggleWallet = jest.fn()

  const defaultProps = {
    walletCurrency: WalletCurrency.Btc,
    convertMoneyAmount: mockConvertMoneyAmount,
    setAmount: mockSetAmount,
    canSetAmount: true,
    onToggleWallet: mockOnToggleWallet,
    canToggleWallet: true,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe("rendering", () => {
    it("renders without crashing", () => {
      const { toJSON } = render(<ReceiveAmountRow {...defaultProps} />)

      expect(toJSON()).toBeTruthy()
    })

    it("shows placeholder when no amount is set", () => {
      const { getByText } = render(<ReceiveAmountRow {...defaultProps} />)

      expect(getByText("Tap to set amount")).toBeTruthy()
    })

    it("renders currency pill with correct currency", () => {
      const { getByTestId } = render(<ReceiveAmountRow {...defaultProps} />)

      expect(getByTestId("currency-pill-BTC")).toBeTruthy()
    })

    it("renders USD currency pill when walletCurrency is USD", () => {
      const { getByTestId } = render(
        <ReceiveAmountRow {...defaultProps} walletCurrency={WalletCurrency.Usd} />,
      )

      expect(getByTestId("currency-pill-USD")).toBeTruthy()
    })

    it("renders refresh icon", () => {
      const { getByTestId } = render(<ReceiveAmountRow {...defaultProps} />)

      expect(getByTestId("galoy-icon-refresh")).toBeTruthy()
    })
  })

  describe("amount section interactions", () => {
    it("amount section is pressable when canSetAmount is true", () => {
      const { getByLabelText } = render(<ReceiveAmountRow {...defaultProps} />)

      const button = getByLabelText("Tap to set amount")
      fireEvent.press(button)

      expect(button).toBeTruthy()
    })

    it("amount section is disabled when canSetAmount is false", () => {
      const { getByLabelText } = render(
        <ReceiveAmountRow {...defaultProps} canSetAmount={false} />,
      )

      const button = getByLabelText("Tap to set amount")

      expect(button.props.accessibilityState?.disabled).toBe(true)
    })
  })

  describe("wallet toggle interactions", () => {
    it("calls onToggleWallet when toggle is pressed", () => {
      const { getByLabelText } = render(<ReceiveAmountRow {...defaultProps} />)

      fireEvent.press(getByLabelText("Toggle wallet"))

      expect(mockOnToggleWallet).toHaveBeenCalledTimes(1)
    })

    it("toggle is disabled when canToggleWallet is false", () => {
      const { getByLabelText } = render(
        <ReceiveAmountRow {...defaultProps} canToggleWallet={false} />,
      )

      fireEvent.press(getByLabelText("Toggle wallet"))

      expect(mockOnToggleWallet).not.toHaveBeenCalled()
    })

    it("fires the select haptic once per wallet switch", () => {
      const { getByLabelText } = render(<ReceiveAmountRow {...defaultProps} />)

      fireEvent.press(getByLabelText("Toggle wallet"))

      expect(haptics.select).toHaveBeenCalledTimes(1)
    })

    it("stays silent when the wallet can't be switched", () => {
      const { getByLabelText } = render(
        <ReceiveAmountRow {...defaultProps} canToggleWallet={false} />,
      )

      fireEvent.press(getByLabelText("Toggle wallet"))

      expect(haptics.select).not.toHaveBeenCalled()
    })
  })

  describe("toggle locked visual treatment", () => {
    // When canToggleWallet is false we hide the refresh icon (opacity 0 so the
    // layout doesn't shift) and keep the pill at normal opacity. The container
    // space stays intact so nothing reflows around it.
    const flattenStyle = (style: unknown): Record<string, unknown> => {
      if (Array.isArray(style)) {
        return style.reduce<Record<string, unknown>>(
          (acc, entry) => (entry ? { ...acc, ...flattenStyle(entry) } : acc),
          {},
        )
      }
      return (style as Record<string, unknown>) ?? {}
    }

    const findAncestorOpacity = (testId: string, root: ReturnType<typeof render>) => {
      let node: { parent: typeof node; props: { style?: unknown } } | null =
        root.getByTestId(testId).parent
      while (node) {
        const flat = flattenStyle(node.props.style)
        if (flat.opacity !== undefined) return flat.opacity
        node = node.parent
      }
      return undefined
    }

    it("hides the refresh icon with opacity 0 when canToggleWallet is false", () => {
      const rendered = render(
        <ReceiveAmountRow {...defaultProps} canToggleWallet={false} />,
      )

      expect(findAncestorOpacity("galoy-icon-refresh", rendered)).toBe(0)
    })

    it("leaves the refresh icon's ancestor opacity unset when canToggleWallet is true", () => {
      const rendered = render(<ReceiveAmountRow {...defaultProps} />)

      expect(findAncestorOpacity("galoy-icon-refresh", rendered)).toBeUndefined()
    })

    it("renders the currency pill even when the toggle is locked", () => {
      const { getByTestId } = render(
        <ReceiveAmountRow {...defaultProps} canToggleWallet={false} />,
      )

      expect(getByTestId("currency-pill-BTC")).toBeTruthy()
    })
  })

  describe("disabled state", () => {
    it("disables amount section when disabled prop is true", () => {
      const { getByLabelText } = render(<ReceiveAmountRow {...defaultProps} disabled />)

      const button = getByLabelText("Tap to set amount")

      expect(button.props.accessibilityState?.disabled).toBe(true)
    })

    it("wallet toggle remains functional when disabled is true but canToggleWallet is true", () => {
      const { getByLabelText } = render(<ReceiveAmountRow {...defaultProps} disabled />)

      fireEvent.press(getByLabelText("Toggle wallet"))

      expect(mockOnToggleWallet).toHaveBeenCalledTimes(1)
    })
  })

  describe("the sats the request asks for", () => {
    const tenCents = { amount: 10, currency: "DisplayCurrency", currencyCode: "USD" }

    it("shows the sats the request counted when its amount was set", () => {
      const requestedSats = {
        amount: 90,
        currency: WalletCurrency.Btc,
        currencyCode: "BTC",
      }
      render(
        <ReceiveAmountRow
          {...defaultProps}
          unitOfAccountAmount={tenCents as MoneyAmount<WalletOrDisplayCurrency>}
          requestedSats={requestedSats}
        />,
      )

      expect(mockGetSecondary).toHaveBeenCalledWith(
        expect.objectContaining({ walletAmount: requestedSats }),
      )
      expect(mockConvertMoneyAmount).not.toHaveBeenCalledWith(
        expect.anything(),
        WalletCurrency.Btc,
      )
    })

    it("shows the fixed sats for an amount set in sats, with its fiat at the current price", () => {
      const tenThousandSats = { amount: 10000, currency: "BTC", currencyCode: "BTC" }
      const requestedSats = {
        amount: 10000,
        currency: WalletCurrency.Btc,
        currencyCode: "BTC",
      }
      render(
        <ReceiveAmountRow
          {...defaultProps}
          unitOfAccountAmount={tenThousandSats as MoneyAmount<WalletOrDisplayCurrency>}
          requestedSats={requestedSats}
        />,
      )

      expect(mockConvertMoneyAmount).toHaveBeenCalledWith(
        tenThousandSats,
        "DisplayCurrency",
      )
      expect(mockGetSecondary).toHaveBeenCalledWith(
        expect.objectContaining({ walletAmount: requestedSats }),
      )
    })

    it("counts the sats at the current price when the request fixed none", () => {
      render(
        <ReceiveAmountRow
          {...defaultProps}
          unitOfAccountAmount={tenCents as MoneyAmount<WalletOrDisplayCurrency>}
        />,
      )

      expect(mockConvertMoneyAmount).toHaveBeenCalledWith(tenCents, WalletCurrency.Btc)
    })
  })

  describe("fixed destination", () => {
    it("names the Card Balance in the pill when the payment lands there", () => {
      const { getByTestId, queryByTestId } = render(
        <ReceiveAmountRow {...defaultProps} destination={CARD} canToggleWallet={false} />,
      )

      expect(getByTestId("currency-pill-CARD")).toBeTruthy()
      expect(queryByTestId("currency-pill-BTC")).toBeNull()
    })

    it("keeps the Card pill its own width, since it never flips with a wallet", () => {
      render(<ReceiveAmountRow {...defaultProps} destination={CARD} />)

      expect(mockPillProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ containerStyle: undefined, onLayout: undefined }),
      )
    })

    it("gives the wallet pills one width, so the row does not jump on a flip", () => {
      render(<ReceiveAmountRow {...defaultProps} />)

      expect(mockPillProps).toHaveBeenLastCalledWith(
        expect.objectContaining({
          containerStyle: mockEqualWidthStyle,
          onLayout: expect.any(Function),
        }),
      )
    })
  })
})
