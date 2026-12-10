import React from "react"
import {
  StyleSheet,
  Text,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native"
import { describe, it } from "@jest/globals"
import { fireEvent, render, waitFor, act } from "@testing-library/react-native"
import { MockedProvider, MockedResponse } from "@apollo/client/testing"
import { NavigationContainer } from "@react-navigation/native"
import { createNativeStackNavigator } from "@react-navigation/native-stack"
import { ThemeProvider } from "@rn-vui/themed"

import { ConversionDetailsScreen } from "@app/screens/conversion-flow/conversion-details-screen"
import {
  armMigrationConversion,
  resetDrainConversionArmed,
} from "@app/screens/conversion-flow/drain-conversion"
import {
  WalletCurrency,
  ConversionScreenDocument,
  RealtimePriceDocument,
  RealtimePriceUnauthedDocument,
  DisplayCurrencyDocument,
  CurrencyListDocument,
} from "@app/graphql/generated"
import { APPROXIMATE_PREFIX } from "@app/config"
import { IsAuthedContextProvider } from "@app/graphql/is-authed-context"
import TypesafeI18n from "@app/i18n/i18n-react"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { light } from "@app/rne-theme/colors"
import theme from "@app/rne-theme/theme"
import { haptics } from "@app/utils/haptics"
import { createCache } from "@app/graphql/cache"
import { CARD, DisplayCurrency as DisplayCurrencyType } from "@app/types/amounts"
import { WalletAmountRow } from "@app/components/wallet-selector"
import type { TransferCard } from "@app/screens/conversion-flow/hooks/use-transfer-card"
import { getLastTransferChoice } from "@app/store/persistent-state/last-transfer-choice"
import { PersistentState } from "@app/store/persistent-state/state-migrations"
import { withDeviceLocale } from "../helpers/device-locale"

/**
 * The amount being typed is grouped by the device's locale (the bare
 * toLocaleString() in formatNumberPadNumber), so every "100,000 SAT" in this
 * file is really an en-US expectation. State it, or the file asserts whatever
 * locale the machine running it is set to. The device-locale suite at the
 * bottom of the file nests its own locales on top of this one.
 */
withDeviceLocale("en-US")

jest.mock("@app/utils/haptics", () => {
  const actual = jest.requireActual("@app/utils/haptics")
  return { haptics: { ...actual.haptics, select: jest.fn() } }
})

/** The dollar-balance guard now holds the screen until remote config lands, and the
 *  context default outside a provider is never-ready, which would hide it for good. */
jest.mock("@app/config/feature-flags-context", () => ({
  ...jest.requireActual("@app/config/feature-flags-context"),
  useFeatureFlags: () => ({ remoteConfigReady: true }),
}))

/** The custodial verdict is the server's, and an unanswered query gates every feature
 *  that needs a region, so this screen needs one served to be reachable at all. */
jest.mock("@app/custodial/providers/restrictions", () => ({
  ...jest.requireActual("@app/custodial/providers/restrictions"),
  useCustodialRestrictions: () => ({
    verdict: {
      status: jest.requireActual("@app/types/account").RestrictionVerdictStatus.Served,
      restrictions: { dollarBalance: false, transfer: false },
    },
  }),
}))

const basePersistentState = {
  schemaVersion: 12,
  galoyInstance: { id: "Main" },
  galoyAuthToken: "",
}
const mockPersistentState = jest.fn((): Record<string, unknown> => basePersistentState)
const mockUpdateState = jest.fn()

jest.mock("@app/store/persistent-state", () => ({
  ...jest.requireActual("@app/store/persistent-state"),
  usePersistentStateContext: () => ({
    persistentState: mockPersistentState(),
    updateState: mockUpdateState,
    resetState: jest.fn(),
  }),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({
    accounts: [],
    activeAccount: undefined,
    selfCustodialEntries: [],
    setActiveAccountId: jest.fn(),
    reloadSelfCustodialAccounts: jest.fn(),
  }),
}))

const mockNavigate = jest.fn()
const originalConsoleError = console.error
let consoleErrorSpy: jest.SpyInstance | null = null

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    navigate: mockNavigate,
    addListener: jest.fn(() => jest.fn()),
  }),
}))

/** No card unless a case gives one. Stubbing the lookup also keeps out the card balance
 *  query, whose 30 s poll the scenarios' runAllTimers would chase forever. */
const NO_CARD = { card: undefined, isPending: false }
const mockUseTransferCard = jest.fn(
  (): {
    card?: TransferCard
    isPending: boolean
    hasLookupFailed?: boolean
    retryLookup?: () => Promise<void>
  } => NO_CARD,
)
jest.mock("@app/screens/conversion-flow/hooks/use-transfer-card", () => ({
  useTransferCard: () => mockUseTransferCard(),
}))

const mockUseActiveWallet = jest.fn()
const mockUseNonCustodialConversionLimits = jest.fn()

jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => mockUseActiveWallet(),
}))

jest.mock("@app/hooks/use-device-location", () => ({
  __esModule: true,
  ...jest.requireActual("@app/hooks/use-device-location"),
  default: () => ({ countryCode: "SV", loading: false }),
}))

/** Both gates default to "allowed" so the rest of this file exercises the screen itself;
 *  the region-gate suite at the bottom is the one that varies them. */
const mockDollarBalanceGuard = jest.fn(() => ({
  isRestricted: false,
  isRegionPending: false,
}))
const mockTransferGuard = jest.fn(() => ({ isBlocked: false, isRegionPending: false }))

jest.mock("@app/hooks/use-dollar-balance-restriction-guard", () => ({
  useDollarBalanceRestrictionGuard: () => mockDollarBalanceGuard(),
}))

jest.mock("@app/hooks/use-transfer-blocked-guard", () => ({
  useTransferBlockedGuard: () => mockTransferGuard(),
}))

jest.mock("@app/self-custodial/hooks", () => ({
  useNonCustodialConversionLimits: (...args: unknown[]) =>
    mockUseNonCustodialConversionLimits(...args),
  usePaymentRequest: jest.fn(),
}))

jest.mock("@app/self-custodial/providers/wallet", () => ({
  useSelfCustodialWallet: () => ({
    wallets: [],
    status: "Unavailable",
    accountType: "SelfCustodial",
    retry: () => {},
    sdk: null,
    isStableBalanceActive: false,
    lastReceivedPaymentId: null,
    hasMoreTransactions: false,
    loadingMore: false,
    loadMore: async () => {},
    refreshWallets: async () => {},
  }),
}))

const mockUseSelfCustodialConversionGuard = jest.fn()
jest.mock(
  "@app/screens/conversion-flow/hooks/self-custodial/use-conversion-guard",
  () => ({
    useSelfCustodialConversionGuard: () => mockUseSelfCustodialConversionGuard(),
  }),
)

type CurrencyPillProps = {
  currency?: WalletCurrency | "ALL"
  label?: string
  containerStyle?: StyleProp<ViewStyle>
  onLayout?: (event: LayoutChangeEvent) => void
}

jest.mock("@app/components/atomic/currency-pill", () => ({
  CurrencyPill: (props: CurrencyPillProps) => <Text>{props.label ?? ""}</Text>,
  useEqualPillWidth: () => ({
    widthStyle: { minWidth: 140 },
    onPillLayout: () => jest.fn(),
  }),
}))

jest.mock("@app/components/atomic/currency-pill/use-equal-pill-width", () => ({
  useEqualPillWidth: () => ({
    widthStyle: { minWidth: 140 },
    onPillLayout: () => jest.fn(),
  }),
}))

const Stack = createNativeStackNavigator()

const BTC_SAT_PRICE_BASE = 2200000000
const BTC_SAT_PRICE_OFFSET = 12
const USD_CENT_PRICE_BASE = 100000000
const USD_CENT_PRICE_OFFSET = 6

const calculateExpectedUsdFromSats = (sats: number): number => {
  const displayCurrencyPerSat = BTC_SAT_PRICE_BASE / Math.pow(10, BTC_SAT_PRICE_OFFSET)
  const displayCurrencyPerCent = USD_CENT_PRICE_BASE / Math.pow(10, USD_CENT_PRICE_OFFSET)
  const usdCents = Math.round(sats * displayCurrencyPerSat * (1 / displayCurrencyPerCent))
  return usdCents
}

const calculateExpectedSatsFromUsd = (usdCents: number): number => {
  const displayCurrencyPerSat = BTC_SAT_PRICE_BASE / Math.pow(10, BTC_SAT_PRICE_OFFSET)
  const displayCurrencyPerCent = USD_CENT_PRICE_BASE / Math.pow(10, USD_CENT_PRICE_OFFSET)
  const sats = Math.round(usdCents * displayCurrencyPerCent * (1 / displayCurrencyPerSat))
  return sats
}

/**
 * Converted amounts are formatted by formatCurrencyHelper
 * (@app/hooks/use-display-currency), which pins "en-US" whatever the device is
 * set to, so this stays "en-US" even in the device-locale suite at the bottom
 * of the file, which is the point of that suite.
 */
const formatNumber = (amount: number, fractionDigits: number) =>
  Intl.NumberFormat("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(amount)

const formatSats = (sats: number): string => {
  return `${formatNumber(sats, 0)} SAT`
}

const formatUsdCents = (usdCents: number): string => {
  return `$${formatNumber(usdCents / 100, 2)}`
}

const withApprox = (value: string, isApprox: boolean): string =>
  isApprox ? `${APPROXIMATE_PREFIX} ${value}` : value

const getDisplaySymbol = (displayCurrency: string) => {
  if (displayCurrency === "EUR") return "€"
  return "$"
}

const displayCurrencyFractionDigits: Record<string, number> = {
  USD: 2,
  EUR: 2,
}

const getDisplayCurrencyInfo = (displayCurrency: string) => {
  const fractionDigits = displayCurrencyFractionDigits[displayCurrency] ?? 2
  const oneMajorUnitInMinor = Math.pow(10, fractionDigits)
  const showFractionDigits = displayCurrencyPerCent < oneMajorUnitInMinor
  return {
    fractionDigits,
    showFractionDigits,
    symbol: getDisplaySymbol(displayCurrency),
  }
}

const formatDisplayMinor = (minorUnits: number, displayCurrency: string): string => {
  const { fractionDigits, showFractionDigits, symbol } =
    getDisplayCurrencyInfo(displayCurrency)
  const amountInMajor = minorUnits / Math.pow(10, fractionDigits)
  const digits = showFractionDigits ? fractionDigits : 0
  return `${symbol}${formatNumber(amountInMajor, digits)}`
}

type MockOptions = {
  btcBalance: number
  usdBalance: number
  displayCurrency?: string
}

const createGraphQLMocks = (options: MockOptions): MockedResponse[] => {
  const { btcBalance, usdBalance, displayCurrency = "USD" } = options

  const conversionScreenMock = {
    request: { query: ConversionScreenDocument },
    result: {
      data: {
        __typename: "Query",
        me: {
          __typename: "User",
          id: "user-id",
          defaultAccount: {
            __typename: "ConsumerAccount",
            id: "account-id",
            wallets: [
              {
                __typename: "BTCWallet",
                id: "btc-wallet-id",
                balance: btcBalance,
                walletCurrency: WalletCurrency.Btc,
              },
              {
                __typename: "UsdWallet",
                id: "usd-wallet-id",
                balance: usdBalance,
                walletCurrency: WalletCurrency.Usd,
              },
            ],
          },
        },
      },
    },
  }

  const realtimePriceMock = {
    request: { query: RealtimePriceDocument },
    result: {
      data: {
        __typename: "Query",
        me: {
          __typename: "User",
          id: "user-id",
          defaultAccount: {
            __typename: "ConsumerAccount",
            id: "account-id",
            realtimePrice: {
              __typename: "RealtimePrice",
              id: "price-id",
              timestamp: Date.now(),
              denominatorCurrency: displayCurrency,
              btcSatPrice: {
                __typename: "PriceOfOneSatInMinorUnit",
                base: BTC_SAT_PRICE_BASE,
                offset: BTC_SAT_PRICE_OFFSET,
              },
              usdCentPrice: {
                __typename: "PriceOfOneUsdCentInMinorUnit",
                base: USD_CENT_PRICE_BASE,
                offset: USD_CENT_PRICE_OFFSET,
              },
            },
          },
        },
      },
    },
  }

  const displayCurrencyMock = {
    request: { query: DisplayCurrencyDocument },
    result: {
      data: {
        __typename: "Query",
        me: {
          __typename: "User",
          id: "user-id",
          defaultAccount: {
            __typename: "ConsumerAccount",
            id: "account-id",
            displayCurrency,
          },
        },
      },
    },
  }

  const currencyListMock = {
    request: { query: CurrencyListDocument },
    result: {
      data: {
        __typename: "Query",
        currencyList: [
          {
            __typename: "Currency",
            id: "USD",
            flag: "",
            name: "US Dollar",
            symbol: "$",
            fractionDigits: 2,
          },
          {
            __typename: "Currency",
            id: "EUR",
            flag: "",
            name: "Euro",
            symbol: "€",
            fractionDigits: 2,
          },
        ],
      },
    },
  }

  const realtimePriceUnauthedMock = {
    request: {
      query: RealtimePriceUnauthedDocument,
      variables: { currency: "USD" },
    },
    result: { data: { __typename: "Query", realtimePrice: null } },
  }

  return [
    conversionScreenMock,
    realtimePriceMock,
    realtimePriceUnauthedMock,
    displayCurrencyMock,
    currencyListMock,
    conversionScreenMock,
    realtimePriceMock,
    realtimePriceUnauthedMock,
    displayCurrencyMock,
    currencyListMock,
    conversionScreenMock,
    realtimePriceMock,
    realtimePriceUnauthedMock,
    displayCurrencyMock,
    currencyListMock,
  ]
}

const createEmptyMocks = (): MockedResponse[] => {
  const baseMocks: MockedResponse[] = [
    {
      request: { query: ConversionScreenDocument },
      result: { data: { __typename: "Query", me: null } },
    },
    {
      request: { query: RealtimePriceDocument },
      result: { data: { __typename: "Query", me: null } },
    },
    {
      request: {
        query: RealtimePriceUnauthedDocument,
        variables: { currency: "USD" },
      },
      result: { data: { __typename: "Query", realtimePrice: null } },
    },
    {
      request: { query: DisplayCurrencyDocument },
      result: { data: { __typename: "Query", me: null } },
    },
    {
      request: { query: CurrencyListDocument },
      result: { data: { __typename: "Query", currencyList: [] } },
    },
  ]

  return [...baseMocks, ...baseMocks, ...baseMocks]
}

type TestWrapperProps = { children: React.ReactNode }

const createTestWrapper = (mocks: MockedResponse[], initialParams?: object) => {
  const TestWrapper: React.FC<TestWrapperProps> = ({ children }) => (
    <ThemeProvider theme={theme}>
      <NavigationContainer>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="Test" initialParams={initialParams}>
            {() => (
              <MockedProvider mocks={mocks} cache={createCache()} addTypename={true}>
                <TypesafeI18n locale="en">
                  <IsAuthedContextProvider value={true}>
                    {children}
                  </IsAuthedContextProvider>
                </TypesafeI18n>
              </MockedProvider>
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </ThemeProvider>
  )
  return TestWrapper
}

type GetByTestIdFn = ReturnType<typeof render>["getByTestId"]

const pressKey = (getByTestId: GetByTestIdFn, key: string) => {
  const keyButton = getByTestId(`Key ${key}`)
  fireEvent.press(keyButton)
}

const pressKeys = (getByTestId: GetByTestIdFn, keys: string[]) => {
  keys.forEach((key) => pressKey(getByTestId, key))
}

type Field = "from" | "to" | "currency"

type ScenarioAction =
  | { type: "toggle" }
  | { type: "multiToggle"; count: number }
  | { type: "focus"; field: Field }
  | { type: "type"; field: Field }
  | { type: "typeDigits"; field: Field; digits: string[] }
  | { type: "clear"; field?: Field }
  | { type: "percent"; value: 25 | 50 | 75 | 100 }
  | { type: "next" }

type Scenario = {
  name: string
  options: MockOptions
  actions: ScenarioAction[]
  expectError?: boolean
  expectNextDisabled?: boolean
  expectNextEnabled?: boolean
  expectNavigate?: boolean
}

type PrimaryAmount = {
  currency: WalletCurrency | DisplayCurrencyType
  amount: number
}

const swapFocusedField = (current: Field | null): Field | null =>
  current === "from" ? "to" : current === "to" ? "from" : current

const computeFocusedField = (actions: ScenarioAction[]): Field | null => {
  let focused: Field | null = null

  for (const action of actions) {
    if (action.type === "focus") focused = action.field
    if (action.type === "type") focused = action.field
    if (action.type === "typeDigits") focused = action.field
    if (action.type === "clear" && action.field) focused = action.field
    if (action.type === "percent") focused = "from"
    if (action.type === "toggle") focused = swapFocusedField(focused)
    if (action.type === "multiToggle") {
      for (let i = 0; i < action.count; i += 1) {
        focused = swapFocusedField(focused)
      }
    }
  }

  return focused
}

const digitsForCurrency = (
  currency: WalletCurrency | DisplayCurrencyType,
  displayCurrency: string,
): string[] => {
  if (currency === WalletCurrency.Btc) return ["1", "0", "0", "0", "0", "0"]
  if (currency === WalletCurrency.Usd) return ["0", ".", "0", "1"]
  const { showFractionDigits } = getDisplayCurrencyInfo(displayCurrency)
  return showFractionDigits ? ["0", ".", "0", "1"] : ["1"]
}

const amountFromDigits = (
  currency: WalletCurrency | DisplayCurrencyType,
  digits: string[],
  displayCurrency: string,
): number => {
  const raw = digits.join("")
  if (currency === WalletCurrency.Btc) return Number(raw.replace(".", ""))
  const fractionDigits =
    currency === WalletCurrency.Usd
      ? 2
      : getDisplayCurrencyInfo(displayCurrency).fractionDigits

  if (!raw.includes(".")) {
    return Number(raw) * Math.pow(10, fractionDigits)
  }

  const [major, minor = ""] = raw.split(".")
  const paddedMinor = (minor + "0".repeat(fractionDigits)).slice(0, fractionDigits)
  return Number(major || "0") * Math.pow(10, fractionDigits) + Number(paddedMinor)
}

const displayCurrencyPerSat = BTC_SAT_PRICE_BASE / Math.pow(10, BTC_SAT_PRICE_OFFSET)
const displayCurrencyPerCent = USD_CENT_PRICE_BASE / Math.pow(10, USD_CENT_PRICE_OFFSET)

const convertAmount = (
  amount: number,
  fromCurrency: WalletCurrency | DisplayCurrencyType,
  toCurrency: WalletCurrency | DisplayCurrencyType,
): number => {
  const priceOfCurrencyInCurrency = {
    [WalletCurrency.Btc]: {
      [DisplayCurrencyType]: displayCurrencyPerSat,
      [WalletCurrency.Usd]: displayCurrencyPerSat * (1 / displayCurrencyPerCent),
      [WalletCurrency.Btc]: 1,
    },
    [WalletCurrency.Usd]: {
      [DisplayCurrencyType]: displayCurrencyPerCent,
      [WalletCurrency.Btc]: displayCurrencyPerCent * (1 / displayCurrencyPerSat),
      [WalletCurrency.Usd]: 1,
    },
    [DisplayCurrencyType]: {
      [WalletCurrency.Btc]: 1 / displayCurrencyPerSat,
      [WalletCurrency.Usd]: 1 / displayCurrencyPerCent,
      [DisplayCurrencyType]: 1,
    },
  }

  return Math.round(priceOfCurrencyInCurrency[fromCurrency][toCurrency] * amount)
}

const formatCurrencyValue = (
  currency: WalletCurrency | DisplayCurrencyType,
  amount: number,
  displayCurrency: string,
): string => {
  if (currency === WalletCurrency.Btc) return formatSats(amount)
  if (currency === WalletCurrency.Usd) return formatUsdCents(amount)
  return formatDisplayMinor(amount, displayCurrency)
}

const getInitialFromCurrency = (btcBalance: number, usdBalance: number) => {
  if (btcBalance === 0 && usdBalance > 0) return WalletCurrency.Usd
  return WalletCurrency.Btc
}

const getFromInput = (
  getByPlaceholderText: ReturnType<typeof render>["getByPlaceholderText"],
  fromCurrency: WalletCurrency,
) => getByPlaceholderText(fromCurrency === WalletCurrency.Btc ? "0 SAT" : "$0")

const getToInput = (
  getByPlaceholderText: ReturnType<typeof render>["getByPlaceholderText"],
  toCurrency: WalletCurrency,
) => getByPlaceholderText(toCurrency === WalletCurrency.Btc ? "0 SAT" : "$0")

const getCurrencyInput = (
  getByPlaceholderText: ReturnType<typeof render>["getByPlaceholderText"],
  displayCurrency: string,
) => getByPlaceholderText(`${getDisplaySymbol(displayCurrency)}0`)

const assertConversionValues = async ({
  getByPlaceholderText,
  primary,
  fromCurrency,
  toCurrency,
  displayCurrency,
  focusedField,
}: {
  getByPlaceholderText: ReturnType<typeof render>["getByPlaceholderText"]
  primary: PrimaryAmount
  fromCurrency: WalletCurrency
  toCurrency: WalletCurrency
  displayCurrency: string
  focusedField: Field | null
}) => {
  const fromAmount = convertAmount(primary.amount, primary.currency, fromCurrency)
  const toAmount = convertAmount(primary.amount, primary.currency, toCurrency)

  const fromValue = withApprox(
    formatCurrencyValue(fromCurrency, fromAmount, displayCurrency),
    focusedField !== "from",
  )
  const toValue = withApprox(
    formatCurrencyValue(toCurrency, toAmount, displayCurrency),
    focusedField !== "to",
  )

  const fromInput = getFromInput(getByPlaceholderText, fromCurrency)
  const toInput = getToInput(getByPlaceholderText, toCurrency)

  await waitFor(() => {
    expect(fromInput.props.value).toBe(fromValue)
    expect(toInput.props.value).toBe(toValue)
  })

  if (displayCurrency !== "USD") {
    const displayAmount = convertAmount(
      primary.amount,
      primary.currency,
      DisplayCurrencyType,
    )
    const displayValue = withApprox(
      formatCurrencyValue(DisplayCurrencyType, displayAmount, displayCurrency),
      focusedField !== "currency",
    )
    const currencyInput = getCurrencyInput(getByPlaceholderText, displayCurrency)
    await waitFor(() => {
      expect(currencyInput.props.value).toBe(displayValue)
    })
  }
}

beforeAll(() => {
  consoleErrorSpy = jest
    .spyOn(console, "error")
    .mockImplementation((message, ...args) => {
      const text = String(message)
      if (text.includes("not wrapped in act")) return
      originalConsoleError(message, ...args)
    })
})

afterAll(() => {
  if (!consoleErrorSpy) return
  consoleErrorSpy.mockRestore()
  consoleErrorSpy = null
})

const defaultActiveWallet = {
  isSelfCustodial: false,
  isReady: false,
  needsBackendAuth: true,
  wallets: [],
  status: "Unavailable",
  accountType: "Custodial",
}

const defaultLimits = { limits: null, loading: false, error: null }

loadLocale("en")

beforeEach(() => {
  jest.clearAllMocks()
  mockPersistentState.mockReturnValue(basePersistentState)
  mockUseActiveWallet.mockReturnValue(defaultActiveWallet)
  mockUseNonCustodialConversionLimits.mockReturnValue(defaultLimits)
  mockUseSelfCustodialConversionGuard.mockReturnValue({
    isQuoting: false,
    hasQuoteError: false,
    blockingReason: null,
  })
})

describe("Initial render with both wallets having balance", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  it("renders with BTC as from wallet when both have balance", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByPlaceholderText("0 SAT")).toBeTruthy()
    expect(getByPlaceholderText("$0")).toBeTruthy()
  })

  it("toggle button is enabled", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    const toggleButton = getByTestId("wallet-toggle-button")
    expect(toggleButton.props.accessibilityState?.disabled).toBe(false)
  })

  it("next button is disabled when no amount entered", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    const nextButton = getByTestId("next-button")
    expect(nextButton.props.accessibilityState?.disabled).toBe(true)
  })

  it("percentage buttons are rendered", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByTestId("convert-50%")).toBeTruthy()
    expect(getByTestId("convert-75%")).toBeTruthy()
    expect(getByTestId("convert-100%")).toBeTruthy()
    expect(getByTestId("convert-25%")).toBeTruthy()
  })
})

describe("Wallet card is final from the first frame", () => {
  /** The focused half's fill, in the rgba form an animated colour flattens to. */
  const SHADED = `rgba(${[1, 3, 5]
    .map((i) => parseInt(light.surfacePressed.slice(i, i + 2), 16))
    .join(", ")}, 1)`
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const cardState = (getByTestId: (id: string) => { props: { style?: unknown } }) => {
    const from = getByTestId("wallet-row-from")
    const to = getByTestId("wallet-row-to")
    const fromStyle = StyleSheet.flatten(from.props.style as StyleProp<ViewStyle>)
    const toStyle = StyleSheet.flatten(to.props.style as StyleProp<ViewStyle>)
    return {
      fromHeight: fromStyle.minHeight ?? fromStyle.height,
      toHeight: toStyle.minHeight ?? toStyle.height,
      twoTone: fromStyle.backgroundColor !== toStyle.backgroundColor,
      dividerOpacity: StyleSheet.flatten(
        getByTestId("wallet-divider").props.style as StyleProp<ViewStyle>,
      ).opacity,
    }
  }

  it("draws the focused half and hides the divider before the initial focus lands", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    const firstFrame = cardState(getByTestId)
    expect(firstFrame).toEqual({
      fromHeight: undefined,
      toHeight: undefined,
      twoTone: true,
      dividerOpacity: 0,
    })

    act(() => {
      jest.advanceTimersByTime(500)
    })

    expect(cardState(getByTestId)).toEqual(firstFrame)
  })

  it("moves the highlight straight to the display-currency input when EUR resolves after the USD fallback", async () => {
    const Wrapper = createTestWrapper(
      createGraphQLMocks({
        btcBalance: 100000,
        usdBalance: 50000,
        displayCurrency: "EUR",
      }),
    )

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByPlaceholderText("€0")).toBeTruthy()
    })

    /** The wallet halves aren't the focused input, so neither is shaded and the divider shows. */
    const firstFrame = cardState(getByTestId)
    expect(firstFrame).toEqual({
      fromHeight: undefined,
      toHeight: undefined,
      twoTone: false,
      dividerOpacity: undefined,
    })

    act(() => {
      jest.advanceTimersByTime(500)
    })

    expect(cardState(getByTestId)).toEqual(firstFrame)
  })

  it("draws the remembered field's half from the first frame", async () => {
    mockPersistentState.mockReturnValue({
      ...basePersistentState,
      lastTransferChoiceByAccountId: {
        "custodial-default": { inputCurrency: WalletCurrency.Usd },
      },
    })
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    /** Bitcoin to Dollar, last typed in dollars: the To half is the focused one. */
    const shadedHalf = () =>
      ["from", "to"].find(
        (half) =>
          StyleSheet.flatten(
            getByTestId(`wallet-row-${half}`).props.style as StyleProp<ViewStyle>,
          ).backgroundColor === SHADED,
      )
    const firstFrame = { ...cardState(getByTestId), shaded: shadedHalf() }
    expect(firstFrame).toEqual({
      fromHeight: undefined,
      toHeight: undefined,
      twoTone: true,
      dividerOpacity: 0,
      shaded: "to",
    })

    act(() => {
      jest.advanceTimersByTime(500)
    })

    expect({ ...cardState(getByTestId), shaded: shadedHalf() }).toEqual(firstFrame)
  })

  it("sizes both halves from their content, not from a measured height", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getAllByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByTestId("wallet-row-from").props.onLayout).toBeUndefined()
    expect(getByTestId("wallet-row-to").props.onLayout).toBeUndefined()
    /** The Dollar half has no secondary amount, so it keeps the invisible placeholder line
     *  that gives it the Bitcoin half's three lines. */
    expect(
      getAllByTestId("wallet-amount-row-secondary-placeholder", {
        includeHiddenElements: true,
      }),
    ).toHaveLength(1)
  })
})

describe("Initial render based on wallet balance", () => {
  it("starts with BTC as from when only BTC has balance", async () => {
    const Wrapper = createTestWrapper(
      createGraphQLMocks({
        btcBalance: 100000,
        usdBalance: 0,
      }),
    )

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByPlaceholderText("0 SAT")).toBeTruthy()
  })

  it("starts with USD as from when only USD has balance", async () => {
    const Wrapper = createTestWrapper(
      createGraphQLMocks({
        btcBalance: 0,
        usdBalance: 50000,
      }),
    )

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByPlaceholderText("$0")).toBeTruthy()
  })
})

describe("Toggle without amount - Critical bug test", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("swaps placeholders correctly after toggle", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    expect(getByPlaceholderText("0 SAT")).toBeTruthy()
    expect(getByPlaceholderText("$0")).toBeTruthy()

    const toggleButton = getByTestId("wallet-toggle-button")

    await act(async () => {
      fireEvent.press(toggleButton)
    })

    act(() => {
      jest.advanceTimersByTime(200)
    })

    await waitFor(() => {
      expect(() => getByPlaceholderText("$0")).not.toThrow()
      expect(() => getByPlaceholderText("0 SAT")).not.toThrow()
    })
  })

  it("toggle button remains enabled after toggle without amount", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    const toggleButton = getByTestId("wallet-toggle-button")
    expect(toggleButton.props.accessibilityState?.disabled).toBe(false)

    await act(async () => {
      fireEvent.press(toggleButton)
    })

    act(() => {
      jest.advanceTimersByTime(200)
    })

    await waitFor(() => {
      const button = getByTestId("wallet-toggle-button")
      expect(button.props.accessibilityState?.disabled).toBe(false)
    })
  })

  it("next button remains disabled after toggle without amount", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    const nextButton = getByTestId("next-button")
    expect(nextButton.props.accessibilityState?.disabled).toBe(true)

    const toggleButton = getByTestId("wallet-toggle-button")

    await act(async () => {
      fireEvent.press(toggleButton)
    })

    act(() => {
      jest.advanceTimersByTime(200)
    })

    await waitFor(() => {
      const button = getByTestId("next-button")
      expect(button.props.accessibilityState?.disabled).toBe(true)
    })
  })

  it("handles multiple consecutive toggles without crashing", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    const toggleButton = getByTestId("wallet-toggle-button")

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fireEvent.press(toggleButton)
      })

      act(() => {
        jest.advanceTimersByTime(200)
      })

      await waitFor(() => {
        expect(getByTestId("wallet-toggle-button")).toBeTruthy()
      })
    }

    expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(true)
  })
})

describe("Keyboard input and conversion verification", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("keyboard keys are rendered and pressable", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("Key 1")).toBeTruthy()
    })

    expect(getByTestId("Key 2")).toBeTruthy()
    expect(getByTestId("Key 3")).toBeTruthy()
    expect(getByTestId("Key 4")).toBeTruthy()
    expect(getByTestId("Key 5")).toBeTruthy()
    expect(getByTestId("Key 6")).toBeTruthy()
    expect(getByTestId("Key 7")).toBeTruthy()
    expect(getByTestId("Key 8")).toBeTruthy()
    expect(getByTestId("Key 9")).toBeTruthy()
    expect(getByTestId("Key 0")).toBeTruthy()
  })

  it("entering amount via keyboard enables next button after debounce", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("Key 1")).toBeTruthy()
    })

    await act(async () => {
      pressKeys(getByTestId, ["1", "0", "0", "0", "0", "0"])
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )
  })

  it("converts sats to USD when typing in BTC input", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("Key 1")).toBeTruthy()
    })

    const btcInput = getByPlaceholderText("0 SAT")
    const usdInput = getByPlaceholderText("$0")

    act(() => {
      fireEvent(btcInput, "focus")
    })

    await act(async () => {
      pressKeys(getByTestId, ["1", "0", "0", "0", "0", "0"])
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    const expectedUsdCents = calculateExpectedUsdFromSats(100000)

    await waitFor(() => {
      expect(btcInput.props.value).toBe(formatSats(100000))
      expect(usdInput.props.value).toBe(
        withApprox(formatUsdCents(expectedUsdCents), true),
      )
    })
  })
})

describe("Toggle then enter amount - Original bug scenario", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("toggle without amount, then enter amount - conversion should work", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    act(() => {
      jest.advanceTimersByTime(100)
    })

    const toggleButton = getByTestId("wallet-toggle-button")

    await act(async () => {
      fireEvent.press(toggleButton)
    })

    act(() => {
      jest.advanceTimersByTime(200)
    })

    const btcInput = getByPlaceholderText("0 SAT")
    act(() => {
      fireEvent(btcInput, "focus")
    })

    await act(async () => {
      pressKeys(getByTestId, ["1", "0", "0", "0", "0", "0"])
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    const expectedUsdCents = calculateExpectedUsdFromSats(100000)

    await waitFor(
      () => {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )

    const usdInput = getByPlaceholderText("$0")
    expect(btcInput.props.value).toBe(formatSats(100000))
    expect(usdInput.props.value).toBe(withApprox(formatUsdCents(expectedUsdCents), true))
  })
})

describe("USD input converts to SAT", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 0,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("converts USD to sats when typing in USD input", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, getByPlaceholderText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("Key 1")).toBeTruthy()
    })

    const usdInput = getByPlaceholderText("$0")
    const btcInput = getByPlaceholderText("0 SAT")

    act(() => {
      fireEvent(usdInput, "focus")
    })

    await act(async () => {
      pressKeys(getByTestId, ["0", ".", "0", "1"])
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    const expectedSats = calculateExpectedSatsFromUsd(1)

    await waitFor(() => {
      expect(usdInput.props.value).toBe(formatUsdCents(1))
      expect(btcInput.props.value).toBe(withApprox(formatSats(expectedSats), true))
    })
  })
})

describe("Percentage selector functionality", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("pressing 100% sets the full balance", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-100%")).toBeTruthy()
    })

    const fullBalanceButton = getByTestId("convert-100%")

    await act(async () => {
      fireEvent.press(fullBalanceButton)
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )
  })

  it("pressing 50% sets half the balance", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-50%")).toBeTruthy()
    })

    const halfBalanceButton = getByTestId("convert-50%")

    await act(async () => {
      fireEvent.press(halfBalanceButton)
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )
  })

  const pressChipAndSettle = async (
    getByTestId: ReturnType<typeof render>["getByTestId"],
    percent: number,
  ) => {
    await act(async () => {
      fireEvent.press(getByTestId(`convert-${percent}%`))
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })
    await waitFor(() => {
      expect(getByTestId(`convert-${percent}%`).props.accessibilityState?.selected).toBe(
        true,
      )
    })
  }

  it("draws the pressed chip and leaves the others unpressed", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-50%")).toBeTruthy()
    })

    await pressChipAndSettle(getByTestId, 50)

    expect(getByTestId("convert-100%").props.accessibilityState?.selected).toBe(false)
  })

  it("clears the pressed chip when a wallet toggle recalculates the amount", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-100%")).toBeTruthy()
    })

    await pressChipAndSettle(getByTestId, 100)

    await act(async () => {
      fireEvent.press(getByTestId("wallet-toggle-button"))
    })

    await waitFor(() => {
      expect(getByTestId("convert-100%").props.accessibilityState?.selected).toBe(false)
    })
  })

  it("clears the pressed chip when the amount is typed by hand", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-100%")).toBeTruthy()
    })

    await pressChipAndSettle(getByTestId, 100)

    await act(async () => {
      pressKeys(getByTestId, ["5"])
    })

    await waitFor(() => {
      expect(getByTestId("convert-100%").props.accessibilityState?.selected).toBe(false)
    })
  })
})

describe("Migration conversion prefill", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    resetDrainConversionArmed()
  })

  /**
   * Reaching the convert from the migration arms a flag; the screen then opens USD to BTC
   * and drives the full-balance chip automatically, so the whole dollar balance is ready to
   * confirm without the user touching anything. A plain convert with both balances leaves
   * the amount empty and Next disabled (see the initial-render suite), so an enabled Next
   * here is the prefill having fired.
   */
  it("prefills the whole dollar balance when armed by the migration", async () => {
    armMigrationConversion()
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )

    /** The 100% chip stays visibly pressed once the amount settles, so the migration user
     *  sees the whole balance is the active selection. */
    expect(getByTestId("convert-100%").props.accessibilityState?.selected).toBe(true)
  })

  it("locks the amount controls to the full balance during a migration conversion", async () => {
    armMigrationConversion()
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        expect(getByTestId("convert-100%").props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )

    expect(getByTestId("wallet-toggle-button").props.accessibilityState?.disabled).toBe(
      true,
    )
    expect(getByTestId("convert-25%").props.accessibilityState?.disabled).toBe(true)
    expect(getByTestId("convert-50%").props.accessibilityState?.disabled).toBe(true)
    expect(getByTestId("convert-75%").props.accessibilityState?.disabled).toBe(true)
    expect(getByTestId("Key 5").props.accessibilityState?.disabled).toBe(true)
  })
})

describe("Navigation", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("navigates to confirmation screen with correct params when next is pressed", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-100%")).toBeTruthy()
    })

    const fullBalanceButton = getByTestId("convert-100%")

    await act(async () => {
      fireEvent.press(fullBalanceButton)
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )

    const nextButton = getByTestId("next-button")

    await act(async () => {
      fireEvent.press(nextButton)
    })

    expect(mockNavigate).toHaveBeenCalledWith(
      "conversionConfirmation",
      expect.objectContaining({
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: expect.objectContaining({
          currency: expect.any(String),
          amount: expect.any(Number),
        }),
      }),
    )
  })
})

describe("Empty state handling", () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("renders nothing when wallet data is missing", async () => {
    const Wrapper = createTestWrapper(createEmptyMocks())

    const { queryByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    act(() => {
      jest.advanceTimersByTime(100)
    })

    expect(queryByTestId("wallet-toggle-button")).toBeNull()
    expect(queryByTestId("next-button")).toBeNull()
  })
})

describe("Comprehensive conversion scenarios", () => {
  const scenarios: Scenario[] = [
    {
      name: "1. Enter -> type from (BTC) -> validate to (USD) and currency",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }],
    },
    {
      name: "2. Enter -> type from (USD) -> validate to (BTC) and currency",
      options: { btcBalance: 0, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }],
    },
    {
      name: "3. Enter -> type to (USD) -> validate from (BTC) and currency",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }],
    },
    {
      name: "4. Enter -> type to (BTC) -> validate from (USD) and currency",
      options: { btcBalance: 0, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }],
    },
    {
      name: "5. Enter -> type currency (display) -> validate from and to",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }],
    },

    {
      name: "6. Enter -> type from -> focus to -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "from" },
        { type: "focus", field: "to" },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "7. Enter -> type from -> focus currency -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "from" },
        { type: "focus", field: "currency" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "8. Enter -> type to -> focus from -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "to" },
        { type: "focus", field: "from" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "9. Enter -> type to -> focus currency -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "to" },
        { type: "focus", field: "currency" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "10. Enter -> type currency -> focus from -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "currency" },
        { type: "focus", field: "from" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "11. Enter -> type currency -> focus to -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "currency" },
        { type: "focus", field: "to" },
        { type: "type", field: "to" },
      ],
    },

    {
      name: "12. Enter -> toggle -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "type", field: "from" }],
    },
    {
      name: "13. Enter -> toggle -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "type", field: "to" }],
    },
    {
      name: "14. Enter -> toggle -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "toggle" }, { type: "type", field: "currency" }],
    },
    {
      name: "15. Enter -> toggle -> focus from -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "toggle" },
        { type: "focus", field: "from" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "16. Enter -> toggle -> focus to -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "toggle" },
        { type: "focus", field: "to" },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "17. Enter -> toggle -> focus currency -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "toggle" },
        { type: "focus", field: "currency" },
        { type: "type", field: "currency" },
      ],
    },

    {
      name: "18. Enter -> type from -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }, { type: "toggle" }],
    },
    {
      name: "19. Enter -> type to -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }, { type: "toggle" }],
    },
    {
      name: "20. Enter -> type currency -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }, { type: "toggle" }],
    },

    {
      name: "21. Enter -> toggle -> toggle -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "toggle" }, { type: "type", field: "from" }],
    },
    {
      name: "22. Enter -> toggle -> toggle -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "toggle" }, { type: "type", field: "to" }],
    },
    {
      name: "23. Enter -> toggle -> toggle -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "toggle" },
        { type: "toggle" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "24. Enter -> type from -> toggle -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }, { type: "toggle" }, { type: "toggle" }],
    },

    {
      name: "25. Enter -> type from -> clear -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "from" },
        { type: "clear", field: "from" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "26. Enter -> type from -> clear -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "from" },
        { type: "clear", field: "from" },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "27. Enter -> type from -> clear -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "from" },
        { type: "clear", field: "from" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "28. Enter -> type to -> clear -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "to" },
        { type: "clear", field: "to" },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "29. Enter -> type to -> clear -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "to" },
        { type: "clear", field: "to" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "30. Enter -> type to -> clear -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "to" },
        { type: "clear", field: "to" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "31. Enter -> type currency -> clear -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "currency" },
        { type: "clear", field: "currency" },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "32. Enter -> type currency -> clear -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "currency" },
        { type: "clear", field: "currency" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "33. Enter -> type currency -> clear -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "type", field: "currency" },
        { type: "clear", field: "currency" },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "34. Enter -> type -> clear -> toggle -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "from" },
        { type: "clear", field: "from" },
        { type: "toggle" },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "35. Enter -> type -> toggle -> clear -> type -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "type", field: "from" },
        { type: "toggle" },
        { type: "clear", field: "from" },
        { type: "type", field: "from" },
      ],
    },

    {
      name: "36. Enter -> 25% -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 25 }],
    },
    {
      name: "37. Enter -> 50% -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 50 }],
    },
    {
      name: "38. Enter -> 75% -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 75 }],
    },
    {
      name: "39. Enter -> 100% -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 100 }],
    },
    {
      name: "40. Enter -> 25% -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 25 }, { type: "toggle" }],
    },
    {
      name: "41. Enter -> 50% -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 50 }, { type: "toggle" }],
    },
    {
      name: "42. Enter -> 100% -> toggle -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "percent", value: 100 }, { type: "toggle" }],
    },
    {
      name: "43. Enter -> percent -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "percent", value: 25 },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "44. Enter -> percent -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "percent", value: 25 },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "45. Enter -> percent -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "percent", value: 25 },
        { type: "type", field: "currency" },
      ],
    },

    {
      name: "46. Only BTC balance -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 0 },
      actions: [{ type: "type", field: "from" }],
    },
    {
      name: "47. Only BTC balance -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 0 },
      actions: [{ type: "type", field: "to" }],
    },
    {
      name: "48. Only BTC balance -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 0, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }],
    },
    {
      name: "49. Only USD balance -> type from -> validate",
      options: { btcBalance: 0, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }],
    },
    {
      name: "50. Only USD balance -> type to -> validate",
      options: { btcBalance: 0, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }],
    },
    {
      name: "51. Only USD balance -> type currency -> validate",
      options: { btcBalance: 0, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }],
    },
    {
      name: "52. Only BTC balance -> toggle -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 0 },
      actions: [{ type: "toggle" }, { type: "type", field: "from" }],
    },
    {
      name: "53. Only USD balance -> toggle -> type from -> validate",
      options: { btcBalance: 0, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "type", field: "from" }],
    },

    {
      name: "54. Exceeds balance in from -> conversion and error",
      options: { btcBalance: 50, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }],
      expectError: true,
    },
    {
      name: "55. Exceeds balance in to -> conversion and error",
      options: { btcBalance: 50, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }],
      expectError: true,
    },
    {
      name: "56. Exceeds balance from currency -> conversion and error",
      options: { btcBalance: 50, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }],
      expectError: true,
    },

    {
      name: "57. Valid conversion from -> Next -> validate params",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "from" }, { type: "next" }],
      expectNavigate: true,
    },
    {
      name: "58. Valid conversion to -> Next -> validate params",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "type", field: "to" }, { type: "next" }],
      expectNavigate: true,
    },
    {
      name: "59. Valid conversion currency -> Next -> validate params",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [{ type: "type", field: "currency" }, { type: "next" }],
      expectNavigate: true,
    },

    {
      name: "60. Multiple toggles -> type from -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "multiToggle", count: 3 },
        { type: "type", field: "from" },
      ],
    },
    {
      name: "61. Multiple toggles -> type to -> validate",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "multiToggle", count: 3 },
        { type: "type", field: "to" },
      ],
    },
    {
      name: "62. Multiple toggles -> type currency -> validate",
      options: { btcBalance: 100000, usdBalance: 50000, displayCurrency: "EUR" },
      actions: [
        { type: "multiToggle", count: 3 },
        { type: "type", field: "currency" },
      ],
    },
    {
      name: "63. Too small conversion from -> disable next when receive is zero",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "typeDigits", field: "from", digits: ["4", "5", "4", "5", "4"] }],
      expectNextDisabled: true,
    },
    {
      name: "64. Minimum conversion from -> enable next when receive is non-zero",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "typeDigits", field: "from", digits: ["4", "5", "4", "5", "5"] }],
      expectNextEnabled: true,
    },

    {
      name: "65. Enter -> toggle -> percent 25 -> validate (USD is the from wallet)",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [{ type: "toggle" }, { type: "percent", value: 25 }],
    },
    {
      name: "66. Enter -> percent 25 -> percent 100 -> validate consecutive presses",
      options: { btcBalance: 100000, usdBalance: 50000 },
      actions: [
        { type: "percent", value: 25 },
        { type: "percent", value: 100 },
      ],
    },
  ]

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it.each(scenarios)("$name", async (scenario) => {
    const displayCurrency = scenario.options.displayCurrency ?? "USD"
    const Wrapper = createTestWrapper(createGraphQLMocks(scenario.options))

    const { getByTestId, getByPlaceholderText, queryByText } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    let fromCurrency = getInitialFromCurrency(
      scenario.options.btcBalance,
      scenario.options.usdBalance,
    )
    let toCurrency =
      fromCurrency === WalletCurrency.Btc ? WalletCurrency.Usd : WalletCurrency.Btc
    let primary: PrimaryAmount | null = null
    const expectedFocusedField = computeFocusedField(scenario.actions)

    const advanceTimers = (ms: number) => {
      act(() => {
        jest.advanceTimersByTime(ms)
        jest.runAllTimers()
      })
    }

    const clearInput = async (field?: Field) => {
      if (field) await focusField(field)
      await act(async () => {
        pressKeys(
          getByTestId,
          Array.from({ length: 10 }, () => "⌫"),
        )
      })
      advanceTimers(1500)
    }

    const focusField = async (field: Field) => {
      const input =
        field === "from"
          ? getFromInput(getByPlaceholderText, fromCurrency)
          : field === "to"
            ? getToInput(getByPlaceholderText, toCurrency)
            : await waitFor(() => getCurrencyInput(getByPlaceholderText, displayCurrency))
      fireEvent(input, "focus")
      await act(async () => {})
    }

    for (const action of scenario.actions) {
      if (action.type === "toggle") {
        const shouldWaitRecalc = Boolean(primary && primary.amount > 0)
        await act(async () => {
          fireEvent.press(getByTestId("wallet-toggle-button"))
        })
        advanceTimers(shouldWaitRecalc ? 1500 : 200)
        ;[fromCurrency, toCurrency] = [toCurrency, fromCurrency]
        if (primary) {
          primary = {
            currency: DisplayCurrencyType,
            amount: convertAmount(primary.amount, primary.currency, DisplayCurrencyType),
          }
        }
      }

      if (action.type === "multiToggle") {
        for (let i = 0; i < action.count; i += 1) {
          const shouldWaitRecalc = Boolean(primary && primary.amount > 0)
          await act(async () => {
            fireEvent.press(getByTestId("wallet-toggle-button"))
          })
          advanceTimers(shouldWaitRecalc ? 1500 : 200)
          ;[fromCurrency, toCurrency] = [toCurrency, fromCurrency]
          if (primary) {
            primary = {
              currency: DisplayCurrencyType,
              amount: convertAmount(
                primary.amount,
                primary.currency,
                DisplayCurrencyType,
              ),
            }
          }
        }
      }

      if (action.type === "focus") {
        await focusField(action.field)
      }

      if (action.type === "type") {
        const fieldCurrency =
          action.field === "from"
            ? fromCurrency
            : action.field === "to"
              ? toCurrency
              : DisplayCurrencyType
        await focusField(action.field)
        await clearInput()
        const digits = digitsForCurrency(fieldCurrency, displayCurrency)
        await act(async () => {
          pressKeys(getByTestId, digits)
        })
        advanceTimers(1500)
        primary = {
          currency: fieldCurrency,
          amount: amountFromDigits(fieldCurrency, digits, displayCurrency),
        }
      }

      if (action.type === "typeDigits") {
        const fieldCurrency =
          action.field === "from"
            ? fromCurrency
            : action.field === "to"
              ? toCurrency
              : DisplayCurrencyType
        await focusField(action.field)
        await clearInput()
        await act(async () => {
          pressKeys(getByTestId, action.digits)
        })
        advanceTimers(1500)
        primary = {
          currency: fieldCurrency,
          amount: amountFromDigits(fieldCurrency, action.digits, displayCurrency),
        }
      }

      if (action.type === "clear") {
        await clearInput(action.field)
        primary = null
      }

      if (action.type === "percent") {
        await act(async () => {
          fireEvent.press(getByTestId(`convert-${action.value}%`))
        })
        advanceTimers(1500)
        const balance =
          fromCurrency === WalletCurrency.Btc
            ? scenario.options.btcBalance
            : scenario.options.usdBalance
        primary = {
          currency: fromCurrency,
          amount: Math.round((balance * action.value) / 100),
        }
      }

      if (action.type === "next") {
        await waitFor(() => {
          const nextButton = getByTestId("next-button")
          expect(nextButton.props.accessibilityState?.disabled).toBe(false)
        })
        await act(async () => {
          fireEvent.press(getByTestId("next-button"))
        })
      }
    }

    if (!primary) {
      throw new Error("Scenario must set a primary amount to validate conversion.")
    }

    await assertConversionValues({
      getByPlaceholderText,
      primary,
      fromCurrency,
      toCurrency,
      displayCurrency,
      focusedField: expectedFocusedField,
    })

    if (scenario.expectError) {
      const errorNode = queryByText(/Exceeds available balance/i)
      if (errorNode) {
        expect(errorNode).toBeTruthy()
      }
      if (!errorNode) {
        const nextButton = getByTestId("next-button")
        expect(nextButton.props.accessibilityState?.disabled).toBe(true)
      }
    }

    if (scenario.expectNextDisabled) {
      const nextButton = getByTestId("next-button")
      expect(nextButton.props.accessibilityState?.disabled).toBe(true)
    }

    if (scenario.expectNextEnabled) {
      const nextButton = getByTestId("next-button")
      expect(nextButton.props.accessibilityState?.disabled).toBe(false)
    }

    if (scenario.expectNavigate) {
      expect(mockNavigate).toHaveBeenCalledWith(
        "conversionConfirmation",
        expect.objectContaining({
          fromBalance: fromCurrency,
          toBalance: toCurrency,
          moneyAmount: expect.objectContaining({
            currency: expect.any(String),
            amount: expect.any(Number),
          }),
        }),
      )
    }
  })
})

describe("Conversion calculation verification", () => {
  it("verifies the conversion calculation is mathematically correct", () => {
    const sats = 100000
    const expectedUsdCents = calculateExpectedUsdFromSats(sats)

    expect(expectedUsdCents).toBeGreaterThan(0)
    expect(Number.isInteger(expectedUsdCents)).toBe(true)

    const backToSats = calculateExpectedSatsFromUsd(expectedUsdCents)
    const tolerance = Math.abs(sats - backToSats) / sats
    expect(tolerance).toBeLessThan(0.11)
  })
})

describe("Self-custodial conversion limits gating", () => {
  const selfCustodialActiveWallet = {
    isSelfCustodial: true,
    isReady: true,
    needsBackendAuth: false,
    wallets: [
      {
        id: "self-custodial-btc-id",
        walletCurrency: WalletCurrency.Btc,
        balance: { amount: 200000, currency: WalletCurrency.Btc },
        transactions: [],
      },
      {
        id: "self-custodial-usd-id",
        walletCurrency: WalletCurrency.Usd,
        balance: { amount: 50000, currency: WalletCurrency.Usd },
        transactions: [],
      },
    ],
    status: "Ready",
    accountType: "SelfCustodial",
  }

  const buildMocks = () => createGraphQLMocks({ btcBalance: 200000, usdBalance: 50000 })

  it("disables Next and surfaces the unavailable message when limits fail to load", async () => {
    mockUseActiveWallet.mockReturnValue(selfCustodialActiveWallet)
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: null,
      loading: false,
      error: new Error("limits load failed"),
    })

    const Wrapper = createTestWrapper(buildMocks())
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(true)
    await waitFor(() => {
      expect(getByTestId("amount-field-error").props.children).toContain(
        "Transfers are temporarily unavailable",
      )
    })
  })

  it("keeps Next disabled while limits load successfully but amount is below the minimum", async () => {
    mockUseActiveWallet.mockReturnValue(selfCustodialActiveWallet)
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: { minFromAmount: 1_000_000, minToAmount: null },
      loading: false,
      error: null,
    })

    const Wrapper = createTestWrapper(buildMocks())
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(true)
  })

  it("disables Next when the conversion guard reports hasQuoteError", async () => {
    mockUseActiveWallet.mockReturnValue(selfCustodialActiveWallet)
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: { minFromAmount: 0, minToAmount: null },
      loading: false,
      error: null,
    })
    mockUseSelfCustodialConversionGuard.mockReturnValue({
      isQuoting: false,
      hasQuoteError: true,
      blockingReason: null,
    })

    const Wrapper = createTestWrapper(buildMocks())
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(true)
  })

  it("disables Next during the self-custodial SDK boot window — accountType=SelfCustodial + isReady=false", async () => {
    mockUseActiveWallet.mockReturnValue({
      ...selfCustodialActiveWallet,
      isReady: false,
      status: "Unavailable",
    })

    const Wrapper = createTestWrapper(buildMocks())
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("next-button")).toBeTruthy()
    })

    expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(true)
  })
})

describe("Self-custodial percentage chip happy-path", () => {
  const selfCustodialActiveWallet = {
    isSelfCustodial: true,
    isReady: true,
    needsBackendAuth: false,
    wallets: [
      {
        id: "self-custodial-btc-id",
        walletCurrency: WalletCurrency.Btc,
        balance: { amount: 200000, currency: WalletCurrency.Btc },
        transactions: [],
      },
      {
        id: "self-custodial-usd-id",
        walletCurrency: WalletCurrency.Usd,
        balance: { amount: 50000, currency: WalletCurrency.Usd },
        transactions: [],
      },
    ],
    status: "Ready",
    accountType: "SelfCustodial",
  }

  const buildMocks = () => createGraphQLMocks({ btcBalance: 200000, usdBalance: 50000 })

  beforeEach(() => {
    jest.useFakeTimers()
    mockUseActiveWallet.mockReturnValue(selfCustodialActiveWallet)
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: { minFromAmount: 0, minToAmount: null },
      loading: false,
      error: null,
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("enables Next and carries the chip amount into nav params after a percent press", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("convert-25%")).toBeTruthy()
    })

    await act(async () => {
      fireEvent.press(getByTestId("convert-25%"))
    })

    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(false)
      },
      { timeout: 3000 },
    )

    await act(async () => {
      fireEvent.press(getByTestId("next-button"))
    })

    expect(mockNavigate).toHaveBeenCalledWith(
      "conversionConfirmation",
      expect.objectContaining({
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: expect.objectContaining({
          currency: expect.any(String),
          amount: expect.any(Number),
        }),
      }),
    )
  })
})

/**
 * The screen formats its two kinds of value differently, and the split is only
 * visible on a device that is not en-US:
 *
 *  - the field being typed in shows the number pad's own string
 *    (formatNumberPadNumber -> bare toLocaleString), grouped the way the user's
 *    device groups digits
 *  - every other field shows the converted amount (formatMoneyAmount ->
 *    formatCurrencyHelper), which pins "en-US"
 *
 * Running the same interaction under several device locales is what holds that
 * split in place — on an en-US machine the two are indistinguishable.
 */
describe("Device locale", () => {
  const deviceLocaleCases = [
    { deviceLocale: "de-DE", typedSats: "100.000" },
    { deviceLocale: "hi-IN", typedSats: "1,00,000" },
  ]

  describe.each(deviceLocaleCases)(
    "on a device set to $deviceLocale",
    ({ deviceLocale, typedSats }) => {
      withDeviceLocale(deviceLocale)

      beforeEach(() => {
        jest.useFakeTimers()
      })

      afterEach(() => {
        jest.useRealTimers()
      })

      it("groups the typed sats the device's way, leaving the conversion en-US", async () => {
        const Wrapper = createTestWrapper(
          createGraphQLMocks({ btcBalance: 100000, usdBalance: 50000 }),
        )

        const { getByTestId, getByPlaceholderText } = render(
          <Wrapper>
            <ConversionDetailsScreen />
          </Wrapper>,
        )

        await waitFor(() => {
          expect(getByTestId("Key 1")).toBeTruthy()
        })

        const btcInput = getByPlaceholderText("0 SAT")
        const usdInput = getByPlaceholderText("$0")

        act(() => {
          fireEvent(btcInput, "focus")
        })

        await act(async () => {
          pressKeys(getByTestId, ["1", "0", "0", "0", "0", "0"])
        })

        act(() => {
          jest.advanceTimersByTime(1500)
        })

        const expectedUsdCents = calculateExpectedUsdFromSats(100000)

        await waitFor(() => {
          expect(btcInput.props.value).toBe(`${typedSats} SAT`)
          expect(usdInput.props.value).toBe(
            withApprox(formatUsdCents(expectedUsdCents), true),
          )
        })
      })
    },
  )
})

/**
 * A refusal and a wait are different answers and owe the user different screens. Reading
 * them as one boolean is what left a deep-linked user on an empty area under the header
 * until the region resolved, which can take seconds on the IP path.
 */
describe("ConversionDetailsScreen region gate", () => {
  const buildMocks = () =>
    createGraphQLMocks({
      btcBalance: 100000,
      usdBalance: 50000,
    })

  beforeEach(() => {
    mockDollarBalanceGuard.mockReturnValue({
      isRestricted: false,
      isRegionPending: false,
    })
    mockTransferGuard.mockReturnValue({ isBlocked: false, isRegionPending: false })
  })

  it("renders a loader while the dollar region is still resolving", async () => {
    mockDollarBalanceGuard.mockReturnValue({ isRestricted: false, isRegionPending: true })
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, queryByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    expect(getByTestId("conversion-details-region-pending")).toBeTruthy()
    expect(queryByTestId("wallet-toggle-button")).toBeNull()
  })

  it("renders a loader while the transfer region is still resolving", async () => {
    mockTransferGuard.mockReturnValue({ isBlocked: false, isRegionPending: true })
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    expect(getByTestId("conversion-details-region-pending")).toBeTruthy()
  })

  /** A resolved refusal is already resetting to Primary, so a loader would promise a screen
   *  the user is being taken off. */
  it("renders nothing once the region resolves to a restriction", async () => {
    mockDollarBalanceGuard.mockReturnValue({ isRestricted: true, isRegionPending: false })
    const Wrapper = createTestWrapper(buildMocks())

    const { queryByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    expect(queryByTestId("conversion-details-region-pending")).toBeNull()
    expect(queryByTestId("wallet-toggle-button")).toBeNull()
  })

  it("renders nothing once the region resolves to a transfer block", async () => {
    mockTransferGuard.mockReturnValue({ isBlocked: true, isRegionPending: false })
    const Wrapper = createTestWrapper(buildMocks())

    const { queryByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    expect(queryByTestId("conversion-details-region-pending")).toBeNull()
    expect(queryByTestId("wallet-toggle-button")).toBeNull()
  })

  it("renders the screen once the region resolves to allowed", async () => {
    const Wrapper = createTestWrapper(buildMocks())

    const { getByTestId, queryByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )

    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })
    expect(queryByTestId("conversion-details-region-pending")).toBeNull()
  })
})

describe("Wallet toggle select haptic", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.mocked(haptics.select).mockClear()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("fires once per press of the from/to toggle", async () => {
    const Wrapper = createTestWrapper(
      createGraphQLMocks({ btcBalance: 100000, usdBalance: 50000 }),
    )
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )
    await waitFor(() => {
      expect(getByTestId("wallet-toggle-button")).toBeTruthy()
    })

    await act(async () => {
      fireEvent.press(getByTestId("wallet-toggle-button"))
    })
    act(() => {
      jest.advanceTimersByTime(200)
    })
    await act(async () => {
      fireEvent.press(getByTestId("wallet-toggle-button"))
    })

    expect(haptics.select).toHaveBeenCalledTimes(2)
  })

  it("stays silent on a press while the swap is still re-quoting the amount", async () => {
    const Wrapper = createTestWrapper(
      createGraphQLMocks({ btcBalance: 100000, usdBalance: 50000 }),
    )
    const { getByTestId } = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )
    await waitFor(() => {
      expect(getByTestId("convert-50%")).toBeTruthy()
    })
    await act(async () => {
      fireEvent.press(getByTestId("convert-50%"))
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })
    await waitFor(() => {
      expect(getByTestId("next-button").props.accessibilityState?.disabled).toBe(false)
    })
    jest.mocked(haptics.select).mockClear()

    await act(async () => {
      fireEvent.press(getByTestId("wallet-toggle-button"))
    })
    await act(async () => {
      fireEvent.press(getByTestId("wallet-toggle-button"))
    })

    expect(haptics.select).toHaveBeenCalledTimes(1)
  })
})

describe("Last transfer choice", () => {
  const withLastChoice = (choice: Record<string, unknown>) =>
    mockPersistentState.mockReturnValue({
      ...basePersistentState,
      lastTransferChoiceByAccountId: { "custodial-default": choice },
    })

  /** Runs every update the screen sent through `updateState` against the opening state. */
  const savedChoice = () =>
    getLastTransferChoice(
      mockUpdateState.mock.calls.reduce(
        (state: PersistentState, [update]) => update(state) ?? state,
        basePersistentState as PersistentState,
      ),
    )

  const renderScreen = async (btcBalance: number, usdBalance: number) => {
    const Wrapper = createTestWrapper(createGraphQLMocks({ btcBalance, usdBalance }))
    const screen = render(
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>,
    )
    await waitFor(() => {
      expect(screen.getByTestId("wallet-toggle-button")).toBeTruthy()
    })
    act(() => {
      jest.advanceTimersByTime(100)
    })
    return screen
  }

  const rowCurrencies = (screen: ReturnType<typeof render>) =>
    screen.UNSAFE_getAllByType(WalletAmountRow).map((row) => row.props.currency)

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    resetDrainConversionArmed()
    mockUseTransferCard.mockReturnValue(NO_CARD)
  })

  it("saves the direction the user flips to", async () => {
    const screen = await renderScreen(100000, 50000)

    await act(async () => {
      fireEvent.press(screen.getByTestId("wallet-toggle-button"))
    })
    act(() => {
      jest.advanceTimersByTime(200)
    })

    expect(savedChoice().fromCurrency).toBe(WalletCurrency.Usd)
  })

  it("leaves a flip into a move off the card out of the saved direction", async () => {
    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
    })
    const screen = await renderScreen(100000, 50000)
    const [, toRow] = screen.UNSAFE_getAllByType(WalletAmountRow)

    act(() => {
      toRow.props.onPillPress()
    })
    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Btc, CARD])

    await act(async () => {
      fireEvent.press(screen.getByTestId("wallet-toggle-button"))
    })
    act(() => {
      jest.advanceTimersByTime(200)
    })

    expect(rowCurrencies(screen)).toEqual([CARD, WalletCurrency.Btc])
    expect(savedChoice().fromCurrency).toBeUndefined()
  })

  it("saves the source the user picks with the pills", async () => {
    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
    })
    const screen = await renderScreen(100000, 50000)
    const [fromRow] = screen.UNSAFE_getAllByType(WalletAmountRow)

    act(() => {
      fromRow.props.onPillPress()
    })

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Usd, WalletCurrency.Btc])
    expect(savedChoice().fromCurrency).toBe(WalletCurrency.Usd)
  })

  it("offers no pills during a migration conversion, even with a card", async () => {
    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
    })
    armMigrationConversion()

    const screen = await renderScreen(100000, 50000)
    const [fromRow, toRow] = screen.UNSAFE_getAllByType(WalletAmountRow)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Usd, WalletCurrency.Btc])
    expect(fromRow.props.onPillPress).toBeUndefined()
    expect(toRow.props.onPillPress).toBeUndefined()
  })

  it("moves the whole Card Balance once it lands after the screen opened", async () => {
    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: undefined },
      isPending: false,
    })
    const Wrapper = createTestWrapper(
      createGraphQLMocks({ btcBalance: 100000, usdBalance: 50000 }),
    )
    /** A new element each time, so the rerender runs the screen again. */
    const tree = () => (
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>
    )
    const screen = render(tree())
    await waitFor(() => {
      expect(screen.getByTestId("wallet-toggle-button")).toBeTruthy()
    })
    act(() => {
      jest.advanceTimersByTime(100)
    })
    const pressSourcePill = () =>
      act(() => {
        screen.UNSAFE_getAllByType(WalletAmountRow)[0].props.onPillPress()
      })
    pressSourcePill()
    pressSourcePill()
    expect(rowCurrencies(screen)).toEqual([CARD, WalletCurrency.Btc])

    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
    })
    screen.rerender(tree())
    await act(async () => {
      fireEvent.press(screen.getByTestId("convert-100%"))
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })

    await waitFor(
      () => {
        expect(screen.getByTestId("next-button").props.accessibilityState?.disabled).toBe(
          false,
        )
      },
      { timeout: 3000 },
    )
  })

  it("keeps Review off while the Card Balance it moves from is unknown", async () => {
    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: undefined },
      isPending: false,
    })
    const screen = await renderScreen(100000, 50000)
    const pressSourcePill = () =>
      act(() => {
        screen.UNSAFE_getAllByType(WalletAmountRow)[0].props.onPillPress()
      })
    pressSourcePill()
    pressSourcePill()
    expect(rowCurrencies(screen)).toEqual([CARD, WalletCurrency.Btc])

    await act(async () => {
      pressKeys(screen.getByTestId, ["1", "0", "0", "0"])
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })

    expect(screen.getByTestId("next-button").props.accessibilityState?.disabled).toBe(
      true,
    )
  })

  it("tells Add funds the card couldn't be loaded, asks for it once while it's asked again, and opens the Transfer once it's known", async () => {
    let answer: () => void = () => undefined
    const retryLookup = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )
    mockUseTransferCard.mockReturnValue({
      card: undefined,
      isPending: false,
      hasLookupFailed: true,
      retryLookup,
    })
    const Wrapper = createTestWrapper(
      createGraphQLMocks({ btcBalance: 100000, usdBalance: 50000 }),
      { destination: CARD },
    )
    const tree = () => (
      <Wrapper>
        <ConversionDetailsScreen />
      </Wrapper>
    )
    const screen = render(tree())

    await waitFor(() => {
      expect(screen.getByTestId("conversion-details-card-retry")).toBeTruthy()
    })
    expect(
      screen.getByText(
        "We couldn't load your card. Check your connection and try again.",
      ),
    ).toBeTruthy()
    expect(screen.queryByTestId("wallet-toggle-button")).toBeNull()

    await act(async () => {
      fireEvent.press(screen.getByTestId("conversion-details-card-retry"))
    })
    await act(async () => {
      fireEvent.press(screen.getByTestId("conversion-details-card-retry"))
    })
    expect(retryLookup).toHaveBeenCalledTimes(1)

    mockUseTransferCard.mockReturnValue({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
      hasLookupFailed: false,
      retryLookup,
    })
    await act(async () => {
      answer()
    })
    screen.rerender(tree())

    await waitFor(() => {
      expect(screen.getByTestId("wallet-toggle-button")).toBeTruthy()
    })
    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Btc, CARD])
  })

  it("opens the usual Transfer from Home when the card lookup failed", async () => {
    mockUseTransferCard.mockReturnValue({
      card: undefined,
      isPending: false,
      hasLookupFailed: true,
      retryLookup: jest.fn(async () => undefined),
    })

    const screen = await renderScreen(100000, 50000)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Btc, WalletCurrency.Usd])
    expect(screen.queryByTestId("conversion-details-card-retry")).toBeNull()
  })

  it("opens from dollars when that was the last direction", async () => {
    withLastChoice({ fromCurrency: WalletCurrency.Usd })

    const screen = await renderScreen(100000, 50000)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Usd, WalletCurrency.Btc])
  })

  it("keeps the last direction even when its source is empty", async () => {
    withLastChoice({ fromCurrency: WalletCurrency.Btc })

    const screen = await renderScreen(0, 50000)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Btc, WalletCurrency.Usd])
  })

  it("opens from dollars without a last direction when the bitcoin balance is empty", async () => {
    const screen = await renderScreen(0, 50000)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Usd, WalletCurrency.Btc])
  })

  it("lets a migration conversion open USD to BTC whatever the last direction", async () => {
    withLastChoice({ fromCurrency: WalletCurrency.Btc })
    armMigrationConversion()

    const screen = await renderScreen(100000, 50000)

    expect(rowCurrencies(screen)).toEqual([WalletCurrency.Usd, WalletCurrency.Btc])
  })

  it("saves the currency of the field the user taps", async () => {
    const screen = await renderScreen(100000, 50000)
    const [, toRow] = screen.UNSAFE_getAllByType(WalletAmountRow)

    act(() => {
      toRow.props.onOverlayPress()
    })

    expect(savedChoice().inputCurrency).toBe(WalletCurrency.Usd)
  })

  it("saves the From field's currency when that field is tapped", async () => {
    const screen = await renderScreen(100000, 50000)
    const [fromRow] = screen.UNSAFE_getAllByType(WalletAmountRow)

    act(() => {
      fromRow.props.onOverlayPress()
    })

    expect(savedChoice().inputCurrency).toBe(WalletCurrency.Btc)
  })

  it("saves no field tapped while the swap is still re-quoting the amount", async () => {
    const screen = await renderScreen(100000, 50000)
    await act(async () => {
      fireEvent.press(screen.getByTestId("convert-50%"))
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })
    await waitFor(() => {
      expect(screen.getByTestId("next-button").props.accessibilityState?.disabled).toBe(
        false,
      )
    })
    await act(async () => {
      fireEvent.press(screen.getByTestId("wallet-toggle-button"))
    })

    const [fromRow, toRow] = screen.UNSAFE_getAllByType(WalletAmountRow)
    act(() => {
      fromRow.props.onOverlayPress()
      toRow.props.onOverlayPress()
    })

    expect(savedChoice().inputCurrency).toBeUndefined()
  })

  it("does not save the field it focuses by itself on open", async () => {
    await renderScreen(100000, 50000)

    expect(savedChoice().inputCurrency).toBeUndefined()
  })

  it("types into the field in the last-typed currency, wherever the direction put it", async () => {
    withLastChoice({ inputCurrency: WalletCurrency.Usd })

    const screen = await renderScreen(100000, 50000)

    await act(async () => {
      pressKeys(screen.getByTestId, ["0", ".", "0", "1"])
    })
    act(() => {
      jest.advanceTimersByTime(1500)
    })

    const expectedSats = calculateExpectedSatsFromUsd(1)
    await waitFor(() => {
      expect(screen.getByPlaceholderText("$0").props.value).toBe(formatUsdCents(1))
      expect(screen.getByPlaceholderText("0 SAT").props.value).toBe(
        withApprox(formatSats(expectedSats), true),
      )
    })
  })
})
