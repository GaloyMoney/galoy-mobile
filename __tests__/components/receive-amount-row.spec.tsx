import React from "react"
import { StyleSheet, Text as ReactNativeText, View } from "react-native"
import { render, fireEvent, screen } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { ReceiveAmountRow } from "@app/components/receive-amount-row"
import { ConvertMoneyAmount } from "@app/screens/send-bitcoin-screen/payment-details"
import { MoneyAmount, WalletOrDisplayCurrency } from "@app/types/amounts"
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

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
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
    containerCompact: { minHeight: 60 },
    sectionCompact: { paddingVertical: 10 },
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

jest.mock("@app/components/atomic/currency-pill", () => ({
  CurrencyPill: ({ currency }: { currency: string }) => (
    <View testID={`currency-pill-${currency}`} />
  ),
  useEqualPillWidth: () => ({
    widthStyle: {},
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

  /** A short phone slims the row to the send wallet card's 60 (blink-wip#2351). */
  describe("small device", () => {
    const amountSection = () => screen.getByLabelText("Tap to set amount")
    const walletSection = () => screen.getByLabelText("Toggle wallet")
    const paddingOf = (node: ReturnType<typeof amountSection>) =>
      StyleSheet.flatten(node.props.style).paddingVertical
    /** The first height floor above the amount section: the row's own view. */
    const rowMinHeight = () => {
      for (let at = amountSection().parent; at; at = at.parent) {
        const minHeight = StyleSheet.flatten(at.props.style)?.minHeight
        if (minHeight !== undefined) return minHeight
      }
      return undefined
    }

    afterEach(() => {
      mockIsSmallDevice = false
    })

    it("leaves the row as it was on a regular device", () => {
      render(<ReceiveAmountRow {...defaultProps} />)

      expect(paddingOf(amountSection())).toBeUndefined()
      expect(paddingOf(walletSection())).toBeUndefined()
      expect(rowMinHeight()).toBeUndefined()
    })

    it("pads both sections 10 and lets the row go down to 60", () => {
      mockIsSmallDevice = true
      render(<ReceiveAmountRow {...defaultProps} />)

      expect(paddingOf(amountSection())).toBe(10)
      expect(paddingOf(walletSection())).toBe(10)
      expect(rowMinHeight()).toBe(60)
    })
  })
})
