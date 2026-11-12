import React from "react"
import { StyleSheet, Text as RNText, View } from "react-native"
import { render, fireEvent } from "@testing-library/react-native"

import { MemoizedTransactionItem } from "@app/components/transaction-item/transaction-item"
import { radius } from "@app/rne-theme/radius"

// --- react-native-reanimated ---
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View },
  useSharedValue: (initial: number) => ({ value: initial }),
  useAnimatedStyle: (_fn: () => object) => ({}),
}))

// --- @apollo/client ---
jest.mock("@apollo/client", () => ({
  useFragment: jest.fn(),
}))

// --- @app/graphql/generated ---
jest.mock("@app/graphql/generated", () => ({
  TransactionFragmentDoc: {},
  WalletCurrency: { Btc: "BTC", Usd: "USD" },
}))

// --- @app/graphql/hide-amount-context ---
jest.mock("@app/graphql/hide-amount-context", () => ({
  useHideAmount: jest.fn(),
}))

// --- @app/hooks ---
jest.mock("@app/hooks", () => ({
  useAppConfig: jest.fn(),
}))

// --- @app/hooks/use-display-currency ---
jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: jest.fn(),
}))

// --- @app/i18n/i18n-react ---
jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      common: {
        from: () => "from",
        to: () => "to",
      },
    },
  }),
}))

// --- @react-navigation/native ---
// jest.fn so the focus subscription itself is assertable: only highlighted rows
// should subscribe, otherwise opening a transaction re-renders every mounted row.
jest.mock("@react-navigation/native", () => ({
  useIsFocused: jest.fn(() => true),
}))

// --- @app/components/animations ---
jest.mock("@app/components/animations", () => ({
  useBounceInAnimation: jest.fn(),
}))

// --- @app/utils/testProps ---
jest.mock("@app/utils/testProps", () => ({
  testProps: (id: string) => ({ testID: id }),
}))

// --- HiddenBalancePlaceholder ---
jest.mock(
  "@app/components/hidden-balance-placeholder/hidden-balance-placeholder",
  () => ({
    HiddenBalancePlaceholder: () => <View testID="hidden-balance-placeholder" />,
  }),
)

// --- child components that would otherwise require native modules ---
// The mount counter is what makes a remount of the row subtree assertable:
// re-rendering leaves it alone, unmounting and rebuilding bumps it.
let mockIconMounts = 0
jest.mock("@app/components/icon-transactions", () => ({
  IconTransaction: () => {
    const react = jest.requireActual("react")
    react.useEffect(() => {
      mockIconMounts += 1
    }, [])
    return null
  },
}))

jest.mock("@app/components/transaction-date", () => ({
  TransactionDate: () => null,
}))

// --- @rn-vui/themed ---
jest.mock("@rn-vui/themed", () => {
  const ListItemContent = ({ children }: React.PropsWithChildren) => (
    <View>{children}</View>
  )
  const ListItemTitle = ({
    children,
    ...rest
  }: React.PropsWithChildren<Record<string, unknown>>) => (
    <RNText {...rest}>{children}</RNText>
  )
  const ListItemSubtitle = ({ children }: React.PropsWithChildren) => (
    <View>{children}</View>
  )

  const ListItem = ({
    children,
    ...rest
  }: React.PropsWithChildren<Record<string, unknown>>) => (
    <View {...rest}>{children}</View>
  )
  ListItem.Content = ListItemContent
  ListItem.Title = ListItemTitle
  ListItem.Subtitle = ListItemSubtitle

  const colors = {
    textOnBackground: "#000000",
    textPrimary: "#333333",
    textSecondary: "#555555",
    textMuted: "#999999",
    neutral: "#CCCCCC",
    surfaceStatic: "#EEEEEE",
    success: "#00AA00",
    accent: "#F7931A",
  }

  // The real style factories, run with these colours, so a test can read the row's own
  // corners and divider rather than a stand-in.
  return {
    Text: (props: React.ComponentProps<typeof RNText>) => <RNText {...props} />,
    ListItem,
    useTheme: () => ({ theme: { colors } }),
    makeStyles:
      (factory: (theme: { colors: typeof colors }, props: unknown) => object) =>
      (props: unknown) =>
        factory({ colors }, props),
  }
})

// --- @app/types/amounts ---
jest.mock("@app/types/amounts", () => ({
  toWalletAmount: ({ amount, currency }: { amount: number; currency: string }) => ({
    amount,
    currency,
  }),
}))

// ─── imports needed for mocking ───────────────────────────────────────────────
import { useFragment } from "@apollo/client"
import { useIsFocused } from "@react-navigation/native"
import { useHideAmount } from "@app/graphql/hide-amount-context"
import { useAppConfig } from "@app/hooks"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useBounceInAnimation } from "@app/components/animations"

const mockUseFragment = useFragment as jest.Mock
const mockUseBounceInAnimation = useBounceInAnimation as jest.Mock
const mockUseIsFocused = useIsFocused as jest.Mock
const mockUseHideAmount = useHideAmount as jest.Mock
const mockUseAppConfig = useAppConfig as jest.Mock
const mockUseDisplayCurrency = useDisplayCurrency as jest.Mock

// ─── minimal transaction fragment ────────────────────────────────────────────
const makeTx = (overrides = {}) => ({
  id: "tx-1",
  status: "SUCCESS",
  direction: "SEND",
  memo: null,
  createdAt: 1700000000,
  settlementAmount: 1000,
  settlementFee: 1,
  settlementDisplayFee: "0.01",
  settlementCurrency: "BTC",
  settlementDisplayAmount: "10.00",
  settlementDisplayCurrency: "USD",
  settlementPrice: { base: 1, offset: 0, currencyUnit: "USDCENT", formattedAmount: "1" },
  initiationVia: { __typename: "InitiationViaLn" },
  settlementVia: { __typename: "SettlementViaLn" },
  ...overrides,
})

beforeEach(() => {
  jest.clearAllMocks()
  mockIconMounts = 0

  mockUseFragment.mockReturnValue({ data: makeTx() })

  // clearAllMocks keeps return values, so pin the default here rather than let
  // a test that needs an unfocused screen leak into the ones after it.
  mockUseIsFocused.mockReturnValue(true)

  mockUseHideAmount.mockReturnValue({
    hideAmount: false,
    toggleHideAmount: jest.fn(),
  })

  mockUseAppConfig.mockReturnValue({
    appConfig: { galoyInstance: { name: "Blink" } },
  })

  mockUseDisplayCurrency.mockReturnValue({
    formatMoneyAmount: () => "1,000 sats",
    formatCurrency: () => "$10.00",
  })
})

describe("MemoizedTransactionItem", () => {
  describe("when hideAmount is false", () => {
    it("shows the formatted display amount text", () => {
      const { getByText } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(getByText("$10.00")).toBeTruthy()
    })

    it("does not render the HiddenBalancePlaceholder", () => {
      const { queryByTestId } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(queryByTestId("hidden-balance-placeholder")).toBeNull()
    })
  })

  describe("when hideAmount is true", () => {
    beforeEach(() => {
      mockUseHideAmount.mockReturnValue({
        hideAmount: true,
        toggleHideAmount: jest.fn(),
      })
    })

    it("does not show amount text", () => {
      const { queryByText } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(queryByText("$10.00")).toBeNull()
    })

    it("renders the HiddenBalancePlaceholder", () => {
      const { getByTestId } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(getByTestId("hidden-balance-placeholder")).toBeTruthy()
    })
  })

  describe("pressing the row", () => {
    it("pressing the amount area triggers the row's onPress, not the hide toggle", () => {
      const mockToggle = jest.fn()
      const mockOnPress = jest.fn()
      mockUseHideAmount.mockReturnValue({
        hideAmount: false,
        toggleHideAmount: mockToggle,
      })

      const { getByText } = render(
        <MemoizedTransactionItem txid="tx-1" onPress={mockOnPress} />,
      )
      fireEvent.press(getByText("$10.00"))

      expect(mockOnPress).toHaveBeenCalledTimes(1)
      expect(mockToggle).not.toHaveBeenCalled()
    })

    it("pressing the row navigates", () => {
      const mockOnPress = jest.fn()

      const { getByTestId } = render(
        <MemoizedTransactionItem txid="tx-1" onPress={mockOnPress} />,
      )
      fireEvent.press(getByTestId("transaction-item"))

      expect(mockOnPress).toHaveBeenCalledTimes(1)
    })

    it("passes its own txid to onPress, so the list can share one callback", () => {
      const mockOnPress = jest.fn()

      const { getByTestId } = render(
        <MemoizedTransactionItem txid="tx-1" onPress={mockOnPress} />,
      )
      fireEvent.press(getByTestId("transaction-item"))

      expect(mockOnPress).toHaveBeenCalledWith("tx-1")
    })

    it("stays inert when no onPress is given", () => {
      // The contact-transactions list renders rows without a handler, and they
      // must not look tappable: handlePress is always defined internally, so
      // only the guard at the call site keeps those rows from being pressable.
      const { getByTestId } = render(<MemoizedTransactionItem txid="tx-1" />)

      expect(getByTestId("transaction-item").props.onPress).toBeUndefined()
    })

    it("pressing the hidden placeholder does not toggle hide state", () => {
      const mockToggle = jest.fn()
      mockUseHideAmount.mockReturnValue({
        hideAmount: true,
        toggleHideAmount: mockToggle,
      })

      const { getByTestId } = render(
        <MemoizedTransactionItem txid="tx-1" onPress={jest.fn()} />,
      )
      fireEvent.press(getByTestId("hidden-balance-placeholder"))

      expect(mockToggle).not.toHaveBeenCalled()
    })
  })

  describe("re-render cost", () => {
    it("does not subscribe to navigation focus when not highlighted", () => {
      render(<MemoizedTransactionItem txid="tx-1" />)

      expect(mockUseIsFocused).not.toHaveBeenCalled()
    })

    it("subscribes to navigation focus when highlighted", () => {
      render(<MemoizedTransactionItem txid="tx-1" highlight />)

      expect(mockUseIsFocused).toHaveBeenCalled()
    })

    it("does not remount the row when the highlight clears", () => {
      // Tapping an unseen transaction marks it seen, which flips highlight
      // true -> false. Swapping the element type at that position would throw
      // the whole row subtree away and rebuild it.
      const { rerender } = render(<MemoizedTransactionItem txid="tx-1" highlight />)
      expect(mockIconMounts).toBe(1)

      rerender(<MemoizedTransactionItem txid="tx-1" highlight={false} />)

      expect(mockIconMounts).toBe(1)
    })

    it("does not remount the row when the highlight turns on", () => {
      // The screen's highlight baseline and last-seen ids both arrive after the
      // rows have mounted, so the row the user came to see mounts unhighlighted
      // and flips false -> true. That is the common direction, and it must not
      // rebuild the subtree either.
      const { rerender } = render(
        <MemoizedTransactionItem txid="tx-1" highlight={false} />,
      )
      expect(mockIconMounts).toBe(1)

      rerender(<MemoizedTransactionItem txid="tx-1" highlight />)

      expect(mockIconMounts).toBe(1)
    })

    it("stops the bounce when the highlight clears, without dropping the subscriber", () => {
      const { rerender } = render(<MemoizedTransactionItem txid="tx-1" highlight />)
      expect(mockUseBounceInAnimation).toHaveBeenLastCalledWith(
        expect.objectContaining({ visible: true }),
      )

      rerender(<MemoizedTransactionItem txid="tx-1" highlight={false} />)

      expect(mockUseBounceInAnimation).toHaveBeenLastCalledWith(
        expect.objectContaining({ visible: false }),
      )
    })
  })

  describe("bounce-in wiring", () => {
    it("drives the bounce with the focus state and the row's timings", () => {
      // Guards the move of the subscription into its own component: rendering
      // the subscriber without still calling the animation would leave every
      // other test in this file green while the bounce silently stopped.
      mockUseIsFocused.mockReturnValue(true)

      render(<MemoizedTransactionItem txid="tx-1" highlight />)

      expect(mockUseBounceInAnimation).toHaveBeenCalledWith({
        isFocused: true,
        visible: true,
        scale: expect.objectContaining({ value: 1 }),
        delay: 300,
        duration: 120,
      })
    })

    it("passes the focus state through when the screen is not focused", () => {
      mockUseIsFocused.mockReturnValue(false)

      render(<MemoizedTransactionItem txid="tx-1" highlight />)

      expect(mockUseBounceInAnimation).toHaveBeenLastCalledWith(
        expect.objectContaining({ isFocused: false }),
      )
    })

    it("does not run the bounce for a row that was never highlighted", () => {
      render(<MemoizedTransactionItem txid="tx-1" />)

      expect(mockUseBounceInAnimation).not.toHaveBeenCalled()
    })
  })

  describe("returns null for incomplete transaction data", () => {
    it("renders nothing when fragment data is empty", () => {
      mockUseFragment.mockReturnValue({ data: {} })
      const { toJSON } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(toJSON()).toBeNull()
    })

    it("renders nothing when required fields are missing", () => {
      mockUseFragment.mockReturnValue({
        data: { id: "tx-1", status: null, direction: "SEND" },
      })
      const { toJSON } = render(<MemoizedTransactionItem txid="tx-1" />)
      expect(toJSON()).toBeNull()
    })
  })

  describe("card variant", () => {
    const rowStyle = (screen: ReturnType<typeof render>) =>
      StyleSheet.flatten(screen.getByTestId("transaction-item").props.style)

    /** The divider is the only absolutely positioned view inside the row. */
    const dividers = (screen: ReturnType<typeof render>) =>
      screen
        .UNSAFE_getAllByType(View)
        .filter((node) => StyleSheet.flatten(node.props.style)?.position === "absolute")

    it("rounds the top corners of the first row only", () => {
      const screen = render(
        <MemoizedTransactionItem txid="tx-1" variant="card" isFirst />,
      )

      expect(rowStyle(screen)).toMatchObject({
        borderTopLeftRadius: radius.default,
        borderTopRightRadius: radius.default,
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
      })
    })

    it("rounds the bottom corners of the last row only", () => {
      const screen = render(<MemoizedTransactionItem txid="tx-1" variant="card" isLast />)

      expect(rowStyle(screen)).toMatchObject({
        borderTopLeftRadius: 0,
        borderTopRightRadius: 0,
        borderBottomLeftRadius: radius.default,
        borderBottomRightRadius: radius.default,
      })
    })

    it("draws no divider above the first row", () => {
      const screen = render(
        <MemoizedTransactionItem txid="tx-1" variant="card" isFirst />,
      )

      expect(dividers(screen)).toHaveLength(0)
    })

    it("draws a 1px neutral divider inset 10 from each side above every other row", () => {
      const screen = render(<MemoizedTransactionItem txid="tx-1" variant="card" />)

      expect(dividers(screen)).toHaveLength(1)
      expect(StyleSheet.flatten(dividers(screen)[0].props.style)).toMatchObject({
        top: 0,
        left: 10,
        right: 10,
        height: 1,
        backgroundColor: "#CCCCCC",
      })
      // The line replaced a full-width top border.
      expect(rowStyle(screen).borderTopWidth).toBeUndefined()
    })
  })

  describe("bounce prop", () => {
    it("does not bounce a highlighted row mounted with bounce={false}", () => {
      render(<MemoizedTransactionItem txid="tx-1" highlight bounce={false} />)

      expect(mockUseBounceInAnimation).not.toHaveBeenCalled()
      expect(mockUseIsFocused).not.toHaveBeenCalled()
    })

    it("does not bounce a card row mounted with bounce={false}", () => {
      render(
        <MemoizedTransactionItem txid="tx-1" variant="card" highlight bounce={false} />,
      )

      expect(mockUseBounceInAnimation).not.toHaveBeenCalled()
    })

    it("keeps a bounce that started when bounce turns false, since it is read at mount", () => {
      const { rerender } = render(
        <MemoizedTransactionItem txid="tx-1" variant="card" highlight />,
      )
      expect(mockUseBounceInAnimation).toHaveBeenLastCalledWith(
        expect.objectContaining({ visible: true }),
      )

      rerender(
        <MemoizedTransactionItem txid="tx-1" variant="card" highlight bounce={false} />,
      )

      expect(mockUseBounceInAnimation).toHaveBeenLastCalledWith(
        expect.objectContaining({ visible: true }),
      )
    })
  })
})
