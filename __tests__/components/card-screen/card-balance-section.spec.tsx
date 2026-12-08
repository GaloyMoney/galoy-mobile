import React from "react"
import { Text as RNText } from "react-native"
import { render, fireEvent } from "@testing-library/react-native"

import { CardBalanceSection } from "@app/components/card-screen/card-balance-section"

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      CardFlow: {
        CardDashboard: {
          addFunds: () => "Add funds",
        },
      },
    },
  }),
}))

jest.mock("@rn-vui/themed", () => ({
  Text: (props: React.ComponentProps<typeof RNText>) => <RNText {...props} />,
  useTheme: () => ({ theme: { colors: { textOnBackground: "#000000" } } }),
  makeStyles: () => () => ({
    container: {},
    balanceColumn: {},
    balancePrimary: {},
    balanceSecondary: {},
    addFundsButton: {},
    addFundsDisabled: {},
    addFundsText: {},
    primaryColor: { color: "#F7931A" },
  }),
}))

const renderWithProviders = (component: React.ReactElement) => {
  return render(component)
}

describe("CardBalanceSection", () => {
  const mockOnAddFunds = jest.fn()

  const defaultProps = {
    balancePrimary: "29,420 SAT",
    balanceSecondary: "~ $17.12",
    isDisabled: false,
    onAddFunds: mockOnAddFunds,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe("rendering", () => {
    it("renders without crashing", () => {
      const { toJSON } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      expect(toJSON()).toBeTruthy()
    })

    it("displays the bitcoin balance first", () => {
      const { getByText } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      expect(getByText("29,420 SAT")).toBeTruthy()
    })

    it("displays the display currency under it", () => {
      const { getByText } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      expect(getByText("~ $17.12")).toBeTruthy()
    })

    it("displays the add funds button text", () => {
      const { getByText } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      expect(getByText("Add funds")).toBeTruthy()
    })

    it("renders with different balance values", () => {
      const { getByText } = renderWithProviders(
        <CardBalanceSection
          {...defaultProps}
          balancePrimary="1,234,560 SAT"
          balanceSecondary="~ €690.00"
        />,
      )

      expect(getByText("1,234,560 SAT")).toBeTruthy()
      expect(getByText("~ €690.00")).toBeTruthy()
    })

    it("renders with zero balance", () => {
      const { getByText } = renderWithProviders(
        <CardBalanceSection
          {...defaultProps}
          balancePrimary="0 SAT"
          balanceSecondary="~ €0.00"
        />,
      )

      expect(getByText("0 SAT")).toBeTruthy()
      expect(getByText("~ €0.00")).toBeTruthy()
    })

    it("shows a loader, and no amount, while the balance is unknown", () => {
      const { getByTestId, queryByText } = renderWithProviders(
        <CardBalanceSection
          {...defaultProps}
          balancePrimary={undefined}
          balanceSecondary={undefined}
        />,
      )

      expect(getByTestId("card-balance-loading")).toBeTruthy()
      expect(queryByText(/SAT|\$/)).toBeNull()
      expect(queryByText("Add funds")).toBeTruthy()
    })

    it("shows no loader once the balance is known", () => {
      const { queryByTestId } = renderWithProviders(
        <CardBalanceSection {...defaultProps} />,
      )

      expect(queryByTestId("card-balance-loading")).toBeNull()
    })
  })

  describe("interactions", () => {
    it("calls onAddFunds when button is pressed and not disabled", () => {
      const { getByText } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      const addFundsButton = getByText("Add funds")
      fireEvent.press(addFundsButton)

      expect(mockOnAddFunds).toHaveBeenCalledTimes(1)
    })

    it("does not call onAddFunds when button is pressed and disabled", () => {
      const { getByText } = renderWithProviders(
        <CardBalanceSection {...defaultProps} isDisabled={true} />,
      )

      const addFundsButton = getByText("Add funds")
      fireEvent.press(addFundsButton)

      expect(mockOnAddFunds).not.toHaveBeenCalled()
    })

    it("calls onAddFunds multiple times on multiple presses", () => {
      const { getByText } = renderWithProviders(<CardBalanceSection {...defaultProps} />)

      const addFundsButton = getByText("Add funds")
      fireEvent.press(addFundsButton)
      fireEvent.press(addFundsButton)
      fireEvent.press(addFundsButton)

      expect(mockOnAddFunds).toHaveBeenCalledTimes(3)
    })
  })

  describe("disabled state", () => {
    it("renders in disabled state without crashing", () => {
      const { toJSON } = renderWithProviders(
        <CardBalanceSection {...defaultProps} isDisabled={true} />,
      )

      expect(toJSON()).toBeTruthy()
    })

    it("still displays balances when disabled", () => {
      const { getByText } = renderWithProviders(
        <CardBalanceSection {...defaultProps} isDisabled={true} />,
      )

      expect(getByText("29,420 SAT")).toBeTruthy()
      expect(getByText("~ $17.12")).toBeTruthy()
    })

    it("still displays add funds button when disabled", () => {
      const { getByText } = renderWithProviders(
        <CardBalanceSection {...defaultProps} isDisabled={true} />,
      )

      expect(getByText("Add funds")).toBeTruthy()
    })
  })
})
