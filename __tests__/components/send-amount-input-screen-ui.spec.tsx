import React from "react"
import { Text as ReactNativeText } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import {
  AmountInputScreenUI,
  AmountInputScreenUIProps,
} from "@app/components/amount-input-screen/amount-input-screen-ui"
import { haptics } from "@app/utils/haptics"

const mockStyleProps = jest.fn()

jest.mock("@app/utils/haptics", () => ({ haptics: { select: jest.fn() } }))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      AmountInputScreen: {
        setAmount: () => "Set Amount",
      },
    },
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
        accent: "accent",
        error: "error",
        neutral: "neutral",
        surfaceInteractive: "surfaceInteractive",
        surfacePressed: "surfacePressed",
        textOnBackground: "textOnBackground",
        backgroundDefault: "backgroundDefault",
        textDisabled: "textDisabled",
      },
    },
  }),
  makeStyles: () => (props: unknown) => {
    mockStyleProps(props)
    return {
      sheet: {},
      currencyInputGroup: {},
      inputRow: {},
      primaryRowBg: {},
      singleRow: {},
      topRow: {},
      bottomRow: {},
      toggleOverlay: {},
      toggleButton: {},
      amountContainer: {},
      amountText: {},
      hiddenInput: {},
      errorRow: {},
      currencyInputGroupError: {},
      keyboardContainer: {},
      ctaSection: {},
    }
  },
}))

jest.mock("@app/components/currency-keyboard", () => ({
  CurrencyKeyboard: () => {
    const ReactNative = jest.requireActual("react-native")
    return <ReactNative.View testID="currency-keyboard" />
  },
}))

jest.mock("@app/components/atomic/galoy-primary-button", () => ({
  GaloyPrimaryButton: ({
    title,
    disabled,
    onPress,
  }: {
    title: string
    disabled: boolean
    onPress?: () => void
  }) => {
    const ReactNative = jest.requireActual("react-native")
    return (
      <ReactNative.View testID="set-amount-button" accessibilityState={{ disabled }}>
        <ReactNative.TouchableOpacity onPress={onPress} disabled={disabled}>
          <ReactNative.Text>{title}</ReactNative.Text>
        </ReactNative.TouchableOpacity>
      </ReactNative.View>
    )
  },
}))

jest.mock("@app/components/atomic/currency-pill/currency-pill", () => ({
  CurrencyPill: ({ label }: { label?: string }) => {
    const ReactNative = jest.requireActual("react-native")
    return <ReactNative.Text testID="currency-pill">{label}</ReactNative.Text>
  },
}))

jest.mock("@app/components/atomic/galoy-icon/galoy-icon", () => ({
  GaloyIcon: ({ name }: { name: string }) => {
    const ReactNative = jest.requireActual("react-native")
    return <ReactNative.View testID={`galoy-icon-${name}`} />
  },
}))

describe("AmountInputScreenUI", () => {
  const mockOnKeyPress = jest.fn()
  const mockOnPaste = jest.fn()
  const mockOnClearAmount = jest.fn()
  const mockOnToggleCurrency = jest.fn()
  const mockOnSetAmountPress = jest.fn()

  const defaultProps: AmountInputScreenUIProps = {
    primaryCurrencyCode: "USD",
    onKeyPress: mockOnKeyPress,
    onPaste: mockOnPaste,
    onClearAmount: mockOnClearAmount,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("renders primary currency with symbol and amount", () => {
    const { getByText } = render(
      <AmountInputScreenUI
        {...defaultProps}
        primaryCurrencySymbol="$"
        primaryCurrencyFormattedAmount="42.50"
      />,
    )

    expect(getByText("$42.50")).toBeTruthy()
  })

  it("renders default '0' when no formatted amount", () => {
    const { getByText } = render(<AmountInputScreenUI {...defaultProps} />)

    expect(getByText("0")).toBeTruthy()
  })

  it("renders single row when no secondary currency", () => {
    const { queryByTestId } = render(<AmountInputScreenUI {...defaultProps} />)

    expect(queryByTestId("galoy-icon-transfer")).toBeNull()
  })

  it("renders dual rows when secondary exists", () => {
    const { getByTestId } = render(
      <AmountInputScreenUI
        {...defaultProps}
        secondaryCurrencyFormattedAmount="1,500"
        secondaryCurrencyCode="SAT"
        secondaryCurrencySymbol=""
        onToggleCurrency={mockOnToggleCurrency}
      />,
    )

    expect(getByTestId("galoy-icon-transfer")).toBeTruthy()
  })

  it("toggle button calls onToggleCurrency on press", () => {
    const { getByTestId } = render(
      <AmountInputScreenUI
        {...defaultProps}
        secondaryCurrencyFormattedAmount="1,500"
        secondaryCurrencyCode="SAT"
        onToggleCurrency={mockOnToggleCurrency}
      />,
    )

    fireEvent.press(getByTestId("galoy-icon-transfer"))
    expect(mockOnToggleCurrency).toHaveBeenCalledTimes(1)
  })

  it("fires the select haptic once per currency swap", () => {
    const { getByTestId } = render(
      <AmountInputScreenUI
        {...defaultProps}
        secondaryCurrencyFormattedAmount="1,500"
        secondaryCurrencyCode="SAT"
        onToggleCurrency={mockOnToggleCurrency}
      />,
    )

    fireEvent.press(getByTestId("galoy-icon-transfer"))

    expect(haptics.select).toHaveBeenCalledTimes(1)
  })

  it("stays silent with no currency to swap to", () => {
    const { getByLabelText } = render(
      <AmountInputScreenUI
        {...defaultProps}
        secondaryCurrencyFormattedAmount="1,500"
        secondaryCurrencyCode="SAT"
      />,
    )

    fireEvent.press(getByLabelText("Switch currencies"))

    expect(haptics.select).not.toHaveBeenCalled()
  })

  it("does not render error text when no error message", () => {
    const { getByTestId } = render(<AmountInputScreenUI {...defaultProps} />)

    expect(getByTestId("galoy-icon-warning")).toBeTruthy()
  })

  it("renders error message text", () => {
    const { getByText } = render(
      <AmountInputScreenUI {...defaultProps} errorMessage="Maximum exceeded" />,
    )

    expect(getByText("Maximum exceeded")).toBeTruthy()
  })

  it("renders CurrencyKeyboard", () => {
    const { getByTestId } = render(<AmountInputScreenUI {...defaultProps} />)

    expect(getByTestId("currency-keyboard")).toBeTruthy()
  })

  it("renders Set Amount button enabled", () => {
    const { getByTestId } = render(
      <AmountInputScreenUI {...defaultProps} onSetAmountPress={mockOnSetAmountPress} />,
    )

    const button = getByTestId("set-amount-button")
    expect(button).toBeTruthy()
    expect(button.props.accessibilityState.disabled).toBeFalsy()
  })

  it("Set Amount button disabled when setAmountDisabled=true", () => {
    const { getByTestId } = render(
      <AmountInputScreenUI
        {...defaultProps}
        onSetAmountPress={mockOnSetAmountPress}
        setAmountDisabled
      />,
    )

    expect(getByTestId("set-amount-button").props.accessibilityState.disabled).toBe(true)
  })

  it("Set Amount button disabled when onSetAmountPress undefined", () => {
    const { getByTestId } = render(<AmountInputScreenUI {...defaultProps} />)

    expect(getByTestId("set-amount-button").props.accessibilityState.disabled).toBe(true)
  })

  it("hidden TextInput paste strips non-numeric and calls onPaste", () => {
    // eslint-disable-next-line camelcase
    const { UNSAFE_getByType } = render(<AmountInputScreenUI {...defaultProps} />)
    const { TextInput } = jest.requireActual("react-native")

    const hiddenInput = UNSAFE_getByType(TextInput)
    fireEvent.changeText(hiddenInput, "abc42.50xyz")

    expect(mockOnPaste).toHaveBeenCalledWith(42.5)
  })

  it("invalid paste with double decimal does NOT call onPaste", () => {
    // eslint-disable-next-line camelcase
    const { UNSAFE_getByType } = render(<AmountInputScreenUI {...defaultProps} />)
    const { TextInput } = jest.requireActual("react-native")

    const hiddenInput = UNSAFE_getByType(TextInput)
    fireEvent.changeText(hiddenInput, "42..50")

    expect(mockOnPaste).not.toHaveBeenCalled()
  })

  /** The keypad's top padding comes from the style sheet, which tightens it to 10 on a
   *  short phone; this pins that the screen hands the flag over. */
  describe("small device", () => {
    afterEach(() => {
      mockIsSmallDevice = false
    })

    it("tells its styles it is on a regular device", () => {
      render(<AmountInputScreenUI {...defaultProps} />)

      expect(mockStyleProps).toHaveBeenLastCalledWith({ isSmallDevice: false })
    })

    it("tells its styles it is on a small device", () => {
      mockIsSmallDevice = true
      render(<AmountInputScreenUI {...defaultProps} />)

      expect(mockStyleProps).toHaveBeenLastCalledWith({ isSmallDevice: true })
    })
  })
})
