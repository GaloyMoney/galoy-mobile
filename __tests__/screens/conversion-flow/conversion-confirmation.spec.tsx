import React from "react"
import { Text, TouchableOpacity } from "react-native"
import { type PanGesture, State } from "react-native-gesture-handler"
import {
  fireGestureHandler,
  getByGestureTestId,
} from "react-native-gesture-handler/jest-utils"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"
import { useNavigation } from "@react-navigation/native"

import { ConversionConfirmationScreen } from "@app/screens/conversion-flow"
import {
  SLIDER_PAN_TEST_ID,
  SLIDER_TRACK_TEST_ID,
} from "@app/components/atomic/galoy-slider-button/galoy-slider-button"
import { HomeAuthedDocument, WalletCurrency } from "@app/graphql/generated"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { i18nObject } from "@app/i18n/i18n-util"

import { ContextForScreen } from "../helper"

const conversionQueryMock = jest.fn(() => ({
  data: {
    me: {
      id: "user-id",
      defaultAccount: {
        id: "account-id",
        wallets: [
          {
            id: "btc-wallet-id",
            walletCurrency: "BTC",
            balance: 100000,
            __typename: "BTCWallet",
          },
          {
            id: "usd-wallet-id",
            walletCurrency: "USD",
            balance: 5000,
            __typename: "UsdWallet",
          },
        ],
        __typename: "ConsumerAccount",
      },
      __typename: "User",
    },
  },
}))

const intraLedgerMutationMock = jest.fn(() =>
  Promise.resolve({
    data: {
      intraLedgerPaymentSend: {
        status: "SUCCESS",
        errors: [],
      },
    },
  }),
)

const intraLedgerUsdMutationMock = jest.fn(() =>
  Promise.resolve({
    data: {
      intraLedgerUsdPaymentSend: {
        status: "SUCCESS",
        errors: [],
      },
    },
  }),
)

jest.mock("@app/graphql/generated", () => {
  const actual = jest.requireActual("@app/graphql/generated")
  return {
    ...actual,
    useConversionScreenQuery: () => conversionQueryMock(),
    useIntraLedgerPaymentSendMutation: () => [
      intraLedgerMutationMock,
      { loading: false },
    ],
    useIntraLedgerUsdPaymentSendMutation: () => [
      intraLedgerUsdMutationMock,
      { loading: false },
    ],
  }
})

const priceConversionMock = jest.fn(() => ({
  convertMoneyAmount: (
    moneyAmount: { amount: number; currency: string; currencyCode?: string },
    toCurrency: WalletCurrency,
  ) => ({
    amount: moneyAmount.amount,
    currency: toCurrency,
    currencyCode: toCurrency,
  }),
  displayCurrency: "USD",
  toDisplayMoneyAmount: () => ({ amount: 1, currency: "USD" }),
  usdPerSat: "0.00000001",
}))

jest.mock("@app/hooks", () => {
  const actual = jest.requireActual("@app/hooks")
  return {
    ...actual,
    usePriceConversion: () => priceConversionMock(),
    SATS_PER_BTC: 100000000,
  }
})

const displayCurrencyMock = jest.fn(() => ({
  displayCurrency: "USD",
  formatMoneyAmount: ({ moneyAmount }: { moneyAmount: { amount: number } }) =>
    `$${moneyAmount.amount}`,
  moneyAmountToDisplayCurrencyString: ({
    moneyAmount,
  }: {
    moneyAmount: { amount: number }
  }) => `$${moneyAmount.amount}`,
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => displayCurrencyMock(),
}))

const mockIsScreenFocused = jest.fn(() => true)
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: jest.fn(),
  useIsFocused: () => mockIsScreenFocused(),
}))

jest.mock("react-native-haptic-feedback", () => ({
  trigger: jest.fn(),
}))

jest.mock("@react-native-firebase/crashlytics", () => () => ({
  recordError: jest.fn(),
  log: jest.fn(),
}))

jest.mock("@app/utils/toast", () => ({
  toastShow: jest.fn(),
}))

jest.mock("@app/utils/analytics", () => ({
  logConversionAttempt: jest.fn(),
  logConversionResult: jest.fn(),
}))

const mockUseActiveWallet: jest.Mock<{
  isSelfCustodial: boolean
  wallets: unknown[]
}> = jest.fn(() => ({ isSelfCustodial: false, wallets: [] }))

jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => mockUseActiveWallet(),
}))

/** Whether the confirmation is the screen the member is on. */
const isFocusedMock = jest.fn(() => true)

/** The screen's focus listeners, as navigation holds them while it's mounted. */
const focusListeners = new Set<() => void>()
const addListenerMock = jest.fn((_event: string, listener: () => void) => {
  focusListeners.add(listener)
  return () => focusListeners.delete(listener)
})
const focusAgain = () => focusListeners.forEach((listener) => listener())

const mockSelfCustodialConversion = jest.fn()

const mockCardTopUpExecute = jest.fn()
const mockCardTopUp = jest.fn()
jest.mock("@app/screens/conversion-flow/hooks/use-card-top-up", () => ({
  useCardTopUp: (...args: unknown[]) => mockCardTopUp(...args),
}))

const mockCardWithdrawalExecute = jest.fn()
const mockCardWithdrawal = jest.fn()
jest.mock("@app/screens/conversion-flow/hooks/use-card-withdrawal", () => ({
  useCardWithdrawal: (...args: unknown[]) => mockCardWithdrawal(...args),
}))

jest.mock("@app/screens/conversion-flow/hooks/self-custodial/use-conversion", () => ({
  useSelfCustodialConversion: (...args: unknown[]) =>
    mockSelfCustodialConversion(...args),
}))

/** Set by the one case that needs the real slider: the requote swipe, whose onSwipe
 *  settles at once. */
let mockUseRealSlider = false

jest.mock("@app/components/atomic/galoy-slider-button/galoy-slider-button", () => {
  type Props = { onSwipe: () => void; initialText: string; disabled?: boolean }
  const actual = jest.requireActual(
    "@app/components/atomic/galoy-slider-button/galoy-slider-button",
  )
  const RealGaloySliderButton = actual.default as React.ComponentType<Props>

  const MockGaloySliderButton = (props: Props) =>
    mockUseRealSlider ? (
      <RealGaloySliderButton {...props} />
    ) : (
      <TouchableOpacity onPress={props.onSwipe} disabled={props.disabled}>
        <Text>{props.initialText}</Text>
      </TouchableOpacity>
    )

  return { ...actual, __esModule: true, default: MockGaloySliderButton }
})

// The real slider's busy border runs a frame loop; the arc is not under test here.
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  ...jest.requireActual("react-native-reanimated"),
  useFrameCallback: jest.fn(),
}))

describe("conversion-confirmation-screen", () => {
  let LL: ReturnType<typeof i18nObject>
  const dispatchMock = jest.fn()

  beforeAll(() => {
    loadLocale("en")
  })

  beforeEach(() => {
    LL = i18nObject("en")
    jest.clearAllMocks()
    ;(useNavigation as jest.Mock).mockReturnValue({
      dispatch: dispatchMock,
      isFocused: isFocusedMock,
      addListener: addListenerMock,
    })
    mockUseActiveWallet.mockReturnValue({ isSelfCustodial: false, wallets: [] })
    mockCardTopUp.mockReturnValue({ execute: mockCardTopUpExecute, loading: false })
    mockCardWithdrawal.mockReturnValue({
      execute: mockCardWithdrawalExecute,
      loading: false,
    })
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: false,
      hasQuoteError: false,
      feeText: "",
      adjustmentText: null,
      canExecute: false,
      loading: false,
      execute: jest.fn(),
    })
  })

  it("renders BTC to USD texts", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    const transferText = LL.ConversionConfirmationScreen.transferButtonText({
      fromWallet: LL.common.bitcoin(),
      toWallet: LL.common.dollar(),
    })
    const infoText = LL.ConversionConfirmationScreen.infoDollar()

    expect(conversionQueryMock).toHaveBeenCalled()
    expect(priceConversionMock).toHaveBeenCalled()
    expect(displayCurrencyMock).toHaveBeenCalled()

    expect(screen.getByText(transferText)).toBeTruthy()
    expect(screen.getByText(infoText)).toBeTruthy()
  })

  it("renders USD to BTC texts", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Usd,
        toBalance: WalletCurrency.Btc,
        moneyAmount: {
          amount: 5000,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    const transferText = LL.ConversionConfirmationScreen.transferButtonText({
      fromWallet: LL.common.dollar(),
      toWallet: LL.common.bitcoin(),
    })
    const infoText = LL.ConversionConfirmationScreen.infoBitcoin()

    expect(screen.getByText(transferText)).toBeTruthy()
    expect(screen.getByText(infoText)).toBeTruthy()
  })

  it("shows conversion rate", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    expect(screen.getByText("1 BTC = $100000000")).toBeTruthy()
  })

  it("shows from and to amounts for BTC to USD", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    expect(screen.getAllByText("$10000").length).toBeGreaterThanOrEqual(2)
  })

  it("sends BTC conversion on swipe", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.dollar(),
        }),
      ),
    )

    await waitFor(() => {
      expect(intraLedgerMutationMock).toHaveBeenCalledWith({
        variables: {
          input: {
            walletId: "btc-wallet-id",
            recipientWalletId: "usd-wallet-id",
            amount: 10000,
          },
        },
        refetchQueries: [HomeAuthedDocument],
      })
    })

    expect(dispatchMock).toHaveBeenCalled()
    const resetAction = dispatchMock.mock.calls[0][0]({ routes: [], index: 0 })
    expect(resetAction.payload.routes).toEqual([
      { name: "Primary" },
      { name: "conversionSuccess" },
    ])
  })

  it("sends USD conversion on swipe", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Usd,
        toBalance: WalletCurrency.Btc,
        moneyAmount: {
          amount: 5000,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.dollar(),
          toWallet: LL.common.bitcoin(),
        }),
      ),
    )

    await waitFor(() => {
      expect(intraLedgerUsdMutationMock).toHaveBeenCalledWith({
        variables: {
          input: {
            walletId: "usd-wallet-id",
            recipientWalletId: "btc-wallet-id",
            amount: 5000,
          },
        },
        refetchQueries: [HomeAuthedDocument],
      })
    })

    expect(dispatchMock).toHaveBeenCalled()
  })

  it("hands off to the migration entry after a migration conversion", async () => {
    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Usd,
        toBalance: WalletCurrency.Btc,
        moneyAmount: {
          amount: 5000,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        },
        drainConversion: "migration",
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.dollar(),
          toWallet: LL.common.bitcoin(),
        }),
      ),
    )

    await waitFor(() => {
      expect(dispatchMock).toHaveBeenCalled()
    })
    const resetAction = dispatchMock.mock.calls[0][0]({ routes: [], index: 0 })
    expect(resetAction.payload.routes).toEqual([
      { name: "Primary" },
      { name: "conversionSuccess", params: { returnTo: "migration" } },
    ])
  })
})

describe("conversion-confirmation-screen — self-custodial submit path", () => {
  let LL: ReturnType<typeof i18nObject>
  const dispatchMock = jest.fn()
  const selfCustodialWallets = [
    {
      id: "self-custodial-btc-wallet",
      walletCurrency: WalletCurrency.Btc,
      balance: { amount: 100000, currency: WalletCurrency.Btc, currencyCode: "BTC" },
      transactions: [],
    },
    {
      id: "self-custodial-usd-wallet",
      walletCurrency: WalletCurrency.Usd,
      balance: { amount: 50000, currency: WalletCurrency.Usd, currencyCode: "USD" },
      transactions: [],
    },
  ]

  beforeAll(() => {
    loadLocale("en")
  })

  beforeEach(() => {
    LL = i18nObject("en")
    jest.clearAllMocks()
    ;(useNavigation as jest.Mock).mockReturnValue({
      dispatch: dispatchMock,
      isFocused: isFocusedMock,
      addListener: addListenerMock,
    })
    mockUseActiveWallet.mockReturnValue({
      isSelfCustodial: true,
      wallets: selfCustodialWallets,
    })
  })

  it("renders the self-custodial fee row with the feeText returned by useSelfCustodialConversion", () => {
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: false,
      hasQuoteError: false,
      feeText: "$0.05",
      adjustmentText: null,
      canExecute: true,
      loading: false,
      execute: jest.fn(),
    })

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    expect(screen.getByText("$0.05")).toBeTruthy()
  })

  it("invokes nonCustodialConversion.execute and resets navigation to conversionSuccess on success", async () => {
    const executeMock = jest.fn()
    mockSelfCustodialConversion.mockImplementation(
      (params: { onSuccess: () => void }) => {
        executeMock.mockImplementation(async () => {
          params.onSuccess()
        })
        return {
          isQuoting: false,
          hasQuoteError: false,
          feeText: "$0.05",
          adjustmentText: null,
          canExecute: true,
          loading: false,
          errorMessage: undefined,
          execute: executeMock,
        }
      },
    )

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.dollar(),
        }),
      ),
    )

    await waitFor(() => {
      expect(executeMock).toHaveBeenCalledTimes(1)
    })
    expect(dispatchMock).toHaveBeenCalled()
    expect(intraLedgerMutationMock).not.toHaveBeenCalled()
    expect(intraLedgerUsdMutationMock).not.toHaveBeenCalled()
  })

  it("does not navigate when nonCustodialConversion.execute reports failure", async () => {
    const executeMock = jest.fn().mockResolvedValue({
      status: "failed",
      message: "SDK rejected",
    })
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: false,
      hasQuoteError: false,
      feeText: "$0.05",
      adjustmentText: null,
      canExecute: true,
      loading: false,
      execute: executeMock,
    })

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Usd,
        toBalance: WalletCurrency.Btc,
        moneyAmount: {
          amount: 5000,
          currency: WalletCurrency.Usd,
          currencyCode: WalletCurrency.Usd,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.dollar(),
          toWallet: LL.common.bitcoin(),
        }),
      ),
    )

    await waitFor(() => {
      expect(executeMock).toHaveBeenCalledTimes(1)
    })
    expect(dispatchMock).not.toHaveBeenCalled()
  })

  it("retries the quote on swipe after a quote error instead of executing", async () => {
    const executeMock = jest.fn()
    const requoteMock = jest.fn()
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: false,
      hasQuoteError: true,
      feeText: "",
      adjustmentText: null,
      canExecute: false,
      loading: false,
      execute: executeMock,
      requote: requoteMock,
    })

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.dollar(),
        }),
      ),
    )

    await waitFor(() => {
      expect(requoteMock).toHaveBeenCalledTimes(1)
    })
    expect(executeMock).not.toHaveBeenCalled()
  })

  describe("with the real slider", () => {
    beforeEach(() => {
      mockUseRealSlider = true
    })

    afterEach(() => {
      mockUseRealSlider = false
    })

    // requote() returns at once, so isLoading never turns on between the two swipes.
    const renderRequoting = () => {
      const requoteMock = jest.fn()
      mockSelfCustodialConversion.mockReturnValue({
        isQuoting: false,
        hasQuoteError: true,
        feeText: "",
        adjustmentText: null,
        canExecute: false,
        loading: false,
        execute: jest.fn(),
        requote: requoteMock,
      })

      render(
        <ContextForScreen>
          <ConversionConfirmationScreen
            route={{
              key: "conversionConfirmation",
              name: "conversionConfirmation",
              params: {
                fromBalance: WalletCurrency.Btc,
                toBalance: WalletCurrency.Usd,
                moneyAmount: {
                  amount: 10000,
                  currency: WalletCurrency.Btc,
                  currencyCode: WalletCurrency.Btc,
                },
              },
            }}
          />
        </ContextForScreen>,
      )
      return requoteMock
    }

    it("re-quotes again on a second drag after a requote", async () => {
      const requoteMock = renderRequoting()
      fireEvent(screen.getByTestId(SLIDER_TRACK_TEST_ID), "layout", {
        nativeEvent: { layout: { width: 350, height: 60, x: 0, y: 0 } },
      })
      // Gesture handler applies the new width on its next setImmediate.
      await act(
        () =>
          new Promise((resolve) => {
            setImmediate(resolve)
          }),
      )

      const drag = () =>
        act(async () => {
          fireGestureHandler<PanGesture>(getByGestureTestId(SLIDER_PAN_TEST_ID), [
            { state: State.BEGAN, translationX: 0 },
            { state: State.ACTIVE, translationX: 0 },
            { state: State.ACTIVE, translationX: 290 },
            { state: State.END, translationX: 290 },
          ])
        })

      await drag()
      await drag()

      expect(requoteMock).toHaveBeenCalledTimes(2)
    })

    it("re-quotes again on a second activate after a requote", async () => {
      const requoteMock = renderRequoting()

      // A screen reader's activate commits the same way a full slide does.
      const activate = () =>
        act(async () => {
          fireEvent(screen.getByTestId("slider"), "accessibilityAction", {
            nativeEvent: { actionName: "activate" },
          })
        })

      await activate()
      await activate()

      expect(requoteMock).toHaveBeenCalledTimes(2)
    })
  })

  it("keeps the slider disabled while the quote is still pending", () => {
    const executeMock = jest.fn()
    const requoteMock = jest.fn()
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: true,
      hasQuoteError: false,
      feeText: "",
      adjustmentText: null,
      canExecute: false,
      loading: false,
      execute: executeMock,
      requote: requoteMock,
    })

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.dollar(),
        }),
      ),
    )

    expect(executeMock).not.toHaveBeenCalled()
    expect(requoteMock).not.toHaveBeenCalled()
  })

  it("renders nothing while the wallets are unavailable", () => {
    mockUseActiveWallet.mockReturnValue({ isSelfCustodial: true, wallets: [] })

    const route = {
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance: WalletCurrency.Btc,
        toBalance: WalletCurrency.Usd,
        moneyAmount: {
          amount: 10000,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    } as const

    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

    expect(
      screen.queryByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.dollar(),
        }),
      ),
    ).toBeNull()
  })
})

describe("conversion-confirmation-screen with the Card Balance", () => {
  let LL: ReturnType<typeof i18nObject>
  const dispatchMock = jest.fn()
  const plainDisplayCurrency = displayCurrencyMock.getMockImplementation()

  afterEach(() => {
    if (plainDisplayCurrency) displayCurrencyMock.mockImplementation(plainDisplayCurrency)
  })

  beforeAll(() => {
    loadLocale("en")
  })

  beforeEach(() => {
    LL = i18nObject("en")
    jest.clearAllMocks()
    isFocusedMock.mockReturnValue(true)
    mockIsScreenFocused.mockReturnValue(true)
    focusListeners.clear()
    ;(useNavigation as jest.Mock).mockReturnValue({
      dispatch: dispatchMock,
      isFocused: isFocusedMock,
      addListener: addListenerMock,
    })
    mockUseActiveWallet.mockReturnValue({ isSelfCustodial: false, wallets: [] })
    mockCardTopUp.mockReturnValue({ execute: mockCardTopUpExecute, loading: false })
    mockCardWithdrawal.mockReturnValue({
      execute: mockCardWithdrawalExecute,
      loading: false,
    })
    mockSelfCustodialConversion.mockReturnValue({
      isQuoting: false,
      hasQuoteError: false,
      feeText: "",
      adjustmentText: null,
      canExecute: false,
      loading: false,
      execute: jest.fn(),
    })
  })

  const routeFor = (
    fromBalance: "BTC" | "USD" | "CARD",
    toBalance: "BTC" | "USD" | "CARD",
    amount = 21420,
  ) =>
    ({
      key: "conversionConfirmation",
      name: "conversionConfirmation",
      params: {
        fromBalance,
        toBalance,
        moneyAmount: {
          amount,
          currency: WalletCurrency.Btc,
          currencyCode: WalletCurrency.Btc,
        },
      },
    }) as const

  const renderWith = (
    route: React.ComponentProps<typeof ConversionConfirmationScreen>["route"],
  ) =>
    render(
      <ContextForScreen>
        <ConversionConfirmationScreen route={route} />
      </ContextForScreen>,
    )

  it("moves sats into the Card Balance as they are, with no estimate", () => {
    const marksEstimates = ({
      moneyAmount,
      isApproximate,
    }: {
      moneyAmount: { amount: number }
      isApproximate?: boolean
    }) => `${isApproximate ? "~ " : ""}$${moneyAmount.amount}`
    displayCurrencyMock.mockImplementation(() => ({
      displayCurrency: "USD",
      formatMoneyAmount: marksEstimates,
      moneyAmountToDisplayCurrencyString: marksEstimates,
    }))
    renderWith(routeFor("BTC", "CARD"))

    expect(screen.getByText(LL.common.card())).toBeTruthy()
    expect(screen.getAllByText("$21420")).toHaveLength(2)
    expect(screen.getAllByText("~ $21420")).toHaveLength(1)
    expect(screen.queryByText(LL.ConversionConfirmationScreen.infoBitcoin())).toBeNull()
    expect(screen.queryByText(LL.ConversionConfirmationScreen.infoDollar())).toBeNull()
    expect(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.card(),
        }),
      ),
    ).toBeTruthy()
  })

  it("tops the card up from the Bitcoin wallet on swipe", async () => {
    renderWith(routeFor("BTC", "CARD"))

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.bitcoin(),
          toWallet: LL.common.card(),
        }),
      ),
    )

    await waitFor(() => {
      expect(mockCardTopUpExecute).toHaveBeenCalledWith({
        walletId: "btc-wallet-id",
        amountSats: 21420,
      })
    })
    expect(intraLedgerMutationMock).not.toHaveBeenCalled()
  })

  const successRouteAfter = (outcome?: "done" | "onItsWay") => {
    const [{ onSuccess }] = mockCardTopUp.mock.calls[0] as [
      { onSuccess: (outcome?: "done" | "onItsWay") => void },
    ]
    onSuccess(outcome)
    const reset = dispatchMock.mock.calls[0][0]({ routes: [], index: 0 })
    return reset.payload.routes[1]
  }

  it("shows a card move blink-card still has to finish on its way", () => {
    renderWith(routeFor("BTC", "CARD"))

    expect(successRouteAfter("onItsWay")).toEqual({
      name: "conversionSuccess",
      params: { isOnItsWay: true },
    })
  })

  it("shows a card move that's done as the usual success", () => {
    renderWith(routeFor("BTC", "CARD"))

    expect(successRouteAfter("done")).toEqual({ name: "conversionSuccess" })
  })

  it("tops the card up from the Dollar wallet with the sats the amount buys", async () => {
    renderWith(routeFor("USD", "CARD"))

    expect(screen.getByText(LL.ConversionConfirmationScreen.infoDollar())).toBeTruthy()
    expect(screen.queryByText(LL.ConversionConfirmationScreen.infoBitcoin())).toBeNull()
    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.dollar(),
          toWallet: LL.common.card(),
        }),
      ),
    )

    await waitFor(() => {
      expect(mockCardTopUpExecute).toHaveBeenCalledWith({
        walletId: "usd-wallet-id",
        amountSats: 21420,
      })
    })
  })

  it("marks the dollars a top-up takes as the estimate, and its sats as exact", () => {
    const marksEstimates = ({
      moneyAmount,
      isApproximate,
    }: {
      moneyAmount: { amount: number; currency?: string }
      isApproximate?: boolean
    }) => `${isApproximate ? "~ " : ""}${moneyAmount.currency} ${moneyAmount.amount}`
    displayCurrencyMock.mockImplementation(() => ({
      displayCurrency: "USD",
      formatMoneyAmount: marksEstimates,
      moneyAmountToDisplayCurrencyString: marksEstimates,
    }))
    renderWith(routeFor("USD", "CARD"))

    expect(screen.getByText("~ USD 21420")).toBeTruthy()
    expect(screen.getByText("BTC 21420")).toBeTruthy()
  })

  describe("when the price moves while the confirmation is open", () => {
    const plainPriceConversion = priceConversionMock.getMockImplementation()
    let satsPerCent = 10

    beforeEach(() => {
      satsPerCent = 10
      priceConversionMock.mockImplementation(() => ({
        convertMoneyAmount: (
          moneyAmount: { amount: number; currency: string; currencyCode?: string },
          toCurrency: WalletCurrency,
        ) => {
          const isCentsToSats =
            moneyAmount.currency === WalletCurrency.Usd &&
            toCurrency === WalletCurrency.Btc
          const amount = isCentsToSats
            ? moneyAmount.amount * satsPerCent
            : moneyAmount.amount
          return { amount, currency: toCurrency, currencyCode: toCurrency }
        },
        displayCurrency: "USD",
        toDisplayMoneyAmount: () => ({ amount: 1, currency: "USD" }),
        usdPerSat: "0.00000001",
      }))
    })

    afterEach(() => {
      if (plainPriceConversion)
        priceConversionMock.mockImplementation(plainPriceConversion)
    })

    const dollarRoute = (toBalance: "CARD" | "BTC", fromBalance: "USD" | "CARD") =>
      ({
        key: "conversionConfirmation",
        name: "conversionConfirmation",
        params: {
          fromBalance,
          toBalance,
          moneyAmount: {
            amount: 500,
            currency: WalletCurrency.Usd,
            currencyCode: WalletCurrency.Usd,
          },
        },
      }) as const

    const swipe = (fromWallet: string, toWallet: string) =>
      fireEvent.press(
        screen.getByText(
          LL.ConversionConfirmationScreen.transferButtonText({ fromWallet, toWallet }),
        ),
      )

    it("retries a top-up with the sats priced when it opened", async () => {
      const route = dollarRoute("CARD", "USD")
      renderWith(route)
      swipe(LL.common.dollar(), LL.common.card())
      await waitFor(() => {
        expect(mockCardTopUpExecute).toHaveBeenCalledTimes(1)
      })

      satsPerCent = 12
      screen.rerender(
        <ContextForScreen>
          <ConversionConfirmationScreen route={route} />
        </ContextForScreen>,
      )
      swipe(LL.common.dollar(), LL.common.card())

      await waitFor(() => {
        expect(mockCardTopUpExecute).toHaveBeenCalledTimes(2)
      })
      expect(mockCardTopUpExecute).toHaveBeenNthCalledWith(1, {
        walletId: "usd-wallet-id",
        amountSats: 5000,
      })
      expect(mockCardTopUpExecute).toHaveBeenNthCalledWith(2, {
        walletId: "usd-wallet-id",
        amountSats: 5000,
      })
    })

    it("waits for a price that converts the amount before the move can go out", async () => {
      satsPerCent = NaN
      const route = dollarRoute("CARD", "USD")
      renderWith(route)
      swipe(LL.common.dollar(), LL.common.card())
      expect(mockCardTopUpExecute).not.toHaveBeenCalled()

      satsPerCent = 10
      screen.rerender(
        <ContextForScreen>
          <ConversionConfirmationScreen route={route} />
        </ContextForScreen>,
      )
      swipe(LL.common.dollar(), LL.common.card())

      await waitFor(() => {
        expect(mockCardTopUpExecute).toHaveBeenCalledWith({
          walletId: "usd-wallet-id",
          amountSats: 5000,
        })
      })
    })

    it("retries a move off the card with the sats priced when it opened", async () => {
      const route = dollarRoute("BTC", "CARD")
      renderWith(route)
      swipe(LL.common.card(), LL.common.bitcoin())
      await waitFor(() => {
        expect(mockCardWithdrawalExecute).toHaveBeenCalledTimes(1)
      })

      satsPerCent = 12
      screen.rerender(
        <ContextForScreen>
          <ConversionConfirmationScreen route={route} />
        </ContextForScreen>,
      )
      swipe(LL.common.card(), LL.common.bitcoin())

      await waitFor(() => {
        expect(mockCardWithdrawalExecute).toHaveBeenCalledTimes(2)
      })
      expect(mockCardWithdrawalExecute).toHaveBeenNthCalledWith(1, { amountSats: 5000 })
      expect(mockCardWithdrawalExecute).toHaveBeenNthCalledWith(2, { amountSats: 5000 })
    })
  })

  it("moves sats off the Card Balance on swipe", async () => {
    renderWith(routeFor("CARD", "BTC"))

    fireEvent.press(
      screen.getByText(
        LL.ConversionConfirmationScreen.transferButtonText({
          fromWallet: LL.common.card(),
          toWallet: LL.common.bitcoin(),
        }),
      ),
    )

    await waitFor(() => {
      expect(mockCardWithdrawalExecute).toHaveBeenCalledWith({ amountSats: 21420 })
    })
    expect(mockCardTopUpExecute).not.toHaveBeenCalled()
    expect(intraLedgerMutationMock).not.toHaveBeenCalled()
  })

  it("shows why a top-up failed", () => {
    mockCardTopUp.mockReturnValue({
      execute: mockCardTopUpExecute,
      loading: false,
      errorMessage: "Please wait 22 seconds and try again.",
    })
    renderWith(routeFor("BTC", "CARD"))

    expect(screen.getByText("Please wait 22 seconds and try again.")).toBeTruthy()
  })

  it("shows why a move off the card failed", () => {
    mockCardWithdrawal.mockReturnValue({
      execute: mockCardWithdrawalExecute,
      loading: false,
      errorMessage: "Your Card Balance doesn't cover this amount.",
    })
    renderWith(routeFor("CARD", "BTC"))

    expect(screen.getByText("Your Card Balance doesn't cover this amount.")).toBeTruthy()
  })

  it("goes to the success screen once the move is done", () => {
    renderWith(routeFor("BTC", "CARD"))

    const { onSuccess } = mockCardTopUp.mock.calls[0][0] as { onSuccess: () => void }
    onSuccess()

    const resetAction = dispatchMock.mock.calls[0][0]({ routes: [], index: 0 })
    expect(resetAction.payload.routes.map((r: { name: string }) => r.name)).toEqual([
      "Primary",
      "conversionSuccess",
    ])
  })

  it("shows a success that lands while another screen covers the confirmation once it's back", () => {
    renderWith(routeFor("BTC", "CARD"))
    isFocusedMock.mockReturnValue(false)

    const { onSuccess } = mockCardTopUp.mock.calls[0][0] as { onSuccess: () => void }
    onSuccess()
    expect(dispatchMock).not.toHaveBeenCalled()

    isFocusedMock.mockReturnValue(true)
    focusAgain()

    const resetAction = dispatchMock.mock.calls[0][0]({ routes: [], index: 0 })
    expect(resetAction.payload.routes.map((r: { name: string }) => r.name)).toEqual([
      "Primary",
      "conversionSuccess",
    ])
  })

  it("leaves the member where they are when a move ends after they left the confirmation", () => {
    const { unmount } = renderWith(routeFor("BTC", "CARD"))
    isFocusedMock.mockReturnValue(false)
    unmount()

    const { onSuccess } = mockCardTopUp.mock.calls[0][0] as { onSuccess: () => void }
    onSuccess()
    focusAgain()

    expect(dispatchMock).not.toHaveBeenCalled()
  })

  describe("a card move's outcome, seen", () => {
    const outcomeShown = jest.fn(() => Promise.resolve())
    const withSeen = () =>
      mockCardTopUp.mockReturnValue({
        execute: mockCardTopUpExecute,
        loading: false,
        outcomeShown,
      })
    const succeed = () => {
      const { onSuccess } = mockCardTopUp.mock.calls[0][0] as { onSuccess: () => void }
      onSuccess()
    }

    it("is kept once the success screen shows it", () => {
      withSeen()
      renderWith(routeFor("BTC", "CARD"))

      succeed()

      expect(outcomeShown).toHaveBeenCalledTimes(1)
      expect(dispatchMock).toHaveBeenCalledTimes(1)
    })

    it("waits while another screen covers the confirmation, and is kept once it's back", () => {
      withSeen()
      renderWith(routeFor("BTC", "CARD"))
      isFocusedMock.mockReturnValue(false)

      succeed()
      expect(outcomeShown).not.toHaveBeenCalled()

      isFocusedMock.mockReturnValue(true)
      focusAgain()
      expect(outcomeShown).toHaveBeenCalledTimes(1)
    })

    it("isn't kept when the member left the confirmation first", () => {
      withSeen()
      const { unmount } = renderWith(routeFor("BTC", "CARD"))
      isFocusedMock.mockReturnValue(false)
      unmount()

      succeed()
      focusAgain()

      expect(outcomeShown).not.toHaveBeenCalled()
    })
  })

  it("shows no question while no card move is held", () => {
    renderWith(routeFor("BTC", "CARD"))

    expect(
      screen.queryByText(LL.CardFlow.CardBalanceTransfer.sendAnywayTitle()),
    ).toBeNull()
  })

  describe("a card move held for the member's go-ahead", () => {
    const confirm = jest.fn()
    const dismiss = jest.fn()

    const holdTopUp = () =>
      mockCardTopUp.mockReturnValue({
        execute: mockCardTopUpExecute,
        loading: false,
        confirmation: { pendingAmountSats: 5000 },
        confirm,
        dismiss,
      })

    it("asks about a top-up while the last one is with support, with its amount", () => {
      holdTopUp()
      renderWith(routeFor("BTC", "CARD"))

      expect(
        screen.getByText(LL.CardFlow.CardBalanceTransfer.sendAnywayTitle()),
      ).toBeTruthy()
      expect(
        screen.getByText(
          LL.CardFlow.CardBalanceTransfer.earlierTopUpWithSupport({ amount: "$5000" }),
        ),
      ).toBeTruthy()
    })

    it("sends the held move on Send anyway", () => {
      holdTopUp()
      renderWith(routeFor("BTC", "CARD"))

      fireEvent.press(screen.getByText(LL.CardFlow.CardBalanceTransfer.sendAnyway()))

      expect(confirm).toHaveBeenCalledTimes(1)
      expect(dismiss).not.toHaveBeenCalled()
    })

    it("drops the held move on Cancel, sending nothing", () => {
      holdTopUp()
      renderWith(routeFor("BTC", "CARD"))

      fireEvent.press(screen.getByText(LL.common.cancel()))

      expect(dismiss).toHaveBeenCalledTimes(1)
      expect(confirm).not.toHaveBeenCalled()
      expect(mockCardTopUpExecute).not.toHaveBeenCalled()
    })

    it("doesn't ask over another screen, such as the lock screen", () => {
      holdTopUp()
      mockIsScreenFocused.mockReturnValue(false)
      renderWith(routeFor("BTC", "CARD"))

      expect(
        screen.queryByText(LL.CardFlow.CardBalanceTransfer.sendAnywayTitle()),
      ).toBeNull()
    })

    it("asks about a move off the card when the last one can't be checked", () => {
      mockCardWithdrawal.mockReturnValue({
        execute: mockCardWithdrawalExecute,
        loading: false,
        confirmation: {},
        confirm,
        dismiss,
      })
      renderWith(routeFor("CARD", "BTC"))

      expect(
        screen.getByText(LL.CardFlow.CardBalanceTransfer.earlierTransferUnreadable()),
      ).toBeTruthy()
    })
  })
})
