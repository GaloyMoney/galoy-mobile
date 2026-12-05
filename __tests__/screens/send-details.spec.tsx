import React from "react"
import { it } from "@jest/globals"
import { ApolloError } from "@apollo/client"
import { GraphQLError } from "graphql"
import { Satoshis, type LnUrlPayServiceResponse } from "lnurl-pay"
import type { ReactTestInstance } from "react-test-renderer"

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { i18nObject } from "@app/i18n/i18n-util"

import { WalletCurrency } from "@app/graphql/generated"
import { AccountLevel, LevelContextProvider } from "@app/graphql/level-context"
import SendBitcoinDetailsScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-details-screen"
import { SCRIM_TEST_ID } from "@app/components/bottom-sheet"
import { AmountSlider } from "@app/screens/send-bitcoin-screen/amount-entry/amount-slider"
import {
  ConvertMoneyAmount,
  PaymentDetail,
} from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import {
  CreatePaymentDetailParams,
  DestinationDirection,
  PaymentDestination,
  ResolvedIntraledgerPaymentDestination,
} from "@app/screens/send-bitcoin-screen/payment-destination/index.types"
import {
  createIntraledgerPaymentDetails,
  createNoAmountOnchainPaymentDetails,
} from "@app/screens/send-bitcoin-screen/payment-details"
import { ZeroBtcMoneyAmount } from "@app/types/amounts"
import { fetchLnurlPayJson } from "@app/utils/lnurl-fetch"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { ContextForScreen } from "./helper"

/** react-native-modal grabs an InteractionManager handle on open, which RN warns is deprecated. */
jest.mock("react-native-modal", () => {
  const MockModal = ({
    children,
    isVisible,
  }: {
    children: React.ReactNode
    isVisible: boolean
  }) => (isVisible ? React.createElement("View", { testID: "modal" }, children) : null)
  MockModal.displayName = "MockModal"
  return MockModal
})

const mockRequestInvoice = jest.fn()
const mockRequestInvoiceWithServiceParams = jest.fn()
jest.mock("lnurl-pay", () => ({
  ...jest.requireActual("lnurl-pay"),
  requestInvoice: (...args: unknown[]) => mockRequestInvoice(...args),
  requestInvoiceWithServiceParams: (...args: unknown[]) =>
    mockRequestInvoiceWithServiceParams(...args),
}))

/** The invoice decoder, real unless a test sets the next decode to a wrong amount. Read
 *  lazily, since the factory is hoisted above this declaration. */
const mockNextDecodedInvoice: { current?: unknown } = {}
jest.mock("@blinkbitcoin/blink-client", () => {
  const actual = jest.requireActual("@blinkbitcoin/blink-client")
  return {
    ...actual,
    decodeInvoiceString: (...args: Parameters<typeof actual.decodeInvoiceString>) => {
      const next = mockNextDecodedInvoice.current
      mockNextDecodedInvoice.current = undefined
      return next ?? actual.decodeInvoiceString(...args)
    },
  }
})

const ERROR_SHEET_TEST_ID = "amount-entry-error-msg-bottom-sheet"
const errorSheet = () => screen.queryByTestId(ERROR_SHEET_TEST_ID)

const mockNavigate = jest.fn()
const mockDispatch = jest.fn()
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    navigate: mockNavigate,
    dispatch: mockDispatch,
    setOptions: jest.fn(),
  }),
}))

jest.mock("@app/store/persistent-state", () => ({
  ...jest.requireActual("@app/store/persistent-state"),
  usePersistentStateContext: () => ({
    persistentState: {
      schemaVersion: 12,
      galoyInstance: { id: "Main" },
      galoyAuthToken: "",
    },
    updateState: jest.fn(),
    resetState: jest.fn(),
  }),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  ...jest.requireActual("@app/hooks/use-account-registry"),
  useAccountRegistry: () => ({
    accounts: [],
    activeAccount: undefined,
    selfCustodialEntries: [],
    setActiveAccountId: jest.fn(),
    reloadSelfCustodialAccounts: jest.fn(),
  }),
}))

jest.mock("@app/hooks/use-effective-display-currency", () => ({
  useEffectiveDisplayCurrency: () => ({
    displayCurrency: "NGN",
    setDisplayCurrency: jest.fn(),
    loading: false,
  }),
}))

/**
 * The account query behind this screen answers without a balance, which leaves the amount
 * rules unreachable. Balances are stood up here instead, far enough above anything typed
 * that the amount input never clamps and only the daily limit can turn an amount down.
 */
jest.mock("@app/screens/send-bitcoin-screen/hooks/use-send-wallets", () => {
  const btcWallet = {
    id: "f79792e3-282b-45d4-85d5-7486d020def5",
    balance: 100_000_000,
    walletCurrency: "BTC",
  }
  const usdWallet = {
    id: "f091c102-6277-4cc6-8d81-87ebf6aaad1b",
    balance: 1_000_000,
    walletCurrency: "USD",
  }

  return {
    ...jest.requireActual("@app/screens/send-bitcoin-screen/hooks/use-send-wallets"),
    useSendWallets: () => ({
      wallets: [btcWallet, usdWallet],
      defaultWallet: btcWallet,
      btcWallet,
      usdWallet,
      network: "mainnet",
      loading: false,
      isSelfCustodial: mockAccountMode.isSelfCustodial,
    }),
  }
})

/** Which rail the send is on. Signed in all the same, as a user holding both accounts is. */
const mockAccountMode = { isSelfCustodial: false }

/**
 * The withdrawal allowance, in cents. It starts where the shared account mock leaves it, so
 * only a test that lowers it on purpose has an amount turned down for being over the limit.
 */
const mockWithdrawalAllowance = { remaining: 100_000_000 }

/** The limits query's first read still out, its own failure, and its refetch, for the
 *  fail-closed tests. */
const mockWithdrawalLimitsQuery: { loading: boolean; error?: Error; refetch: jest.Mock } =
  {
    loading: false,
    error: undefined,
    refetch: jest.fn(),
  }

/**
 * The tier quote, answered per test rather than left to fall off the end of the mocked
 * responses. Held as one stable function because Apollo hands back a stable execute across
 * renders, and a fresh identity per render would re-arm the hook's effect forever.
 */
const mockQuoteFees = jest.fn()

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useSendBitcoinWithdrawalLimitsQuery: ({ skip }: { skip?: boolean } = {}) => {
    // Apollo renders the screen again once a refetch answers; the mock has to as well.
    const [, rerender] = jest.requireActual("react").useReducer((n: number) => n + 1, 0)
    const refetch = async () => {
      await mockWithdrawalLimitsQuery.refetch()
      rerender()
    }
    // A skipped query asks nothing: no data, no error, never loading.
    if (skip) return { data: undefined, loading: false, error: undefined, refetch }
    return {
      loading: mockWithdrawalLimitsQuery.loading,
      error: mockWithdrawalLimitsQuery.error,
      refetch,
      // A read still out, or a failed one, has no data, so no limit to check against.
      data:
        mockWithdrawalLimitsQuery.loading || mockWithdrawalLimitsQuery.error
          ? undefined
          : {
              me: {
                defaultAccount: {
                  limits: {
                    withdrawal: [
                      {
                        totalLimit: 100_000_000,
                        remainingLimit: mockWithdrawalAllowance.remaining,
                        interval: 86_400,
                      },
                    ],
                  },
                },
              },
            },
    }
  },
  useOnChainTxFeeBySpeedLazyQuery: () => [mockQuoteFees],
  useOnChainUsdTxFeeBySpeedLazyQuery: () => [mockQuoteFees],
  useOnChainUsdTxFeeAsBtcDenominatedBySpeedLazyQuery: () => [mockQuoteFees],
}))

const quotedFees = {
  data: { fast: { amount: 900 }, medium: { amount: 600 }, slow: { amount: 300 } },
}
const failedQuote = { data: undefined }

beforeEach(() => {
  mockQuoteFees.mockResolvedValue(quotedFees)
})

afterEach(() => {
  mockAccountMode.isSelfCustodial = false
  mockWithdrawalLimitsQuery.loading = false
  mockWithdrawalAllowance.remaining = 100_000_000
  mockWithdrawalLimitsQuery.error = undefined
  mockWithdrawalLimitsQuery.refetch.mockClear()
})

jest.mock("@react-native-firebase/app-check", () => {
  return () => ({
    initializeAppCheck: jest.fn(),
    getToken: jest.fn(),
    newReactNativeFirebaseAppCheckProvider: () => ({
      configure: jest.fn(),
    }),
  })
})

jest.mock("react-native-config", () => {
  return {
    APP_CHECK_ANDROID_DEBUG_TOKEN: "token",
    APP_CHECK_IOS_DEBUG_TOKEN: "token",
  }
})

const flushAsync = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, 0)
      }),
  )

const intraledgerWalletId = "f79792e3-282b-45d4-85d5-7486d020def5"
const intraledgerHandle = "test"

const intraledgerValidDestination: ResolvedIntraledgerPaymentDestination = {
  valid: true,
  walletId: intraledgerWalletId,
  paymentType: PaymentType.Intraledger,
  handle: intraledgerHandle,
}

const createIntraledgerPaymentDetail = <T extends WalletCurrency>({
  convertMoneyAmount,
  sendingWalletDescriptor,
}: CreatePaymentDetailParams<T>) =>
  createIntraledgerPaymentDetails({
    handle: intraledgerHandle,
    recipientWalletId: intraledgerWalletId,
    sendingWalletDescriptor,
    convertMoneyAmount,
    unitOfAccountAmount: ZeroBtcMoneyAmount,
  })

const intraledgerPaymentDestination: PaymentDestination = {
  valid: true,
  validDestination: intraledgerValidDestination,
  destinationDirection: DestinationDirection.Send,
  createPaymentDetail: createIntraledgerPaymentDetail,
}

const intraledgerRoute = {
  key: "sendBitcoinDetailsScreen",
  name: "sendBitcoinDetails",
  params: {
    paymentDestination: intraledgerPaymentDestination,
  },
} as const

const Intraledger = () => <SendBitcoinDetailsScreen route={intraledgerRoute} />

const onchainAddress = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"

const onchainValidDestination = {
  valid: true as const,
  paymentType: PaymentType.Onchain,
  address: onchainAddress,
}

const createOnchainPaymentDetail = <T extends WalletCurrency>({
  convertMoneyAmount,
  sendingWalletDescriptor,
}: CreatePaymentDetailParams<T>) =>
  createNoAmountOnchainPaymentDetails({
    address: onchainAddress,
    sendingWalletDescriptor,
    convertMoneyAmount,
    unitOfAccountAmount: ZeroBtcMoneyAmount,
  })

const onchainPaymentDestination: PaymentDestination = {
  valid: true,
  validDestination: onchainValidDestination as never,
  destinationDirection: DestinationDirection.Send,
  createPaymentDetail: createOnchainPaymentDetail,
}

const onchainRoute = {
  key: "sendBitcoinDetailsScreen",
  name: "sendBitcoinDetails",
  params: {
    paymentDestination: onchainPaymentDestination,
  },
} as const

const Onchain = () => <SendBitcoinDetailsScreen route={onchainRoute} />

it("SendScreen Details", async () => {
  render(
    <ContextForScreen>
      <Intraledger />
    </ContextForScreen>,
  )
  await act(async () => {})
})

it("applies the amount typed on the in-screen keypad", async () => {
  loadLocale("en")
  const LL = i18nObject("en")

  render(
    <ContextForScreen>
      <Intraledger />
    </ContextForScreen>,
  )

  const nextButton = await screen.findByTestId(LL.common.next())
  expect(nextButton.props.accessibilityState?.disabled).toBe(true)

  await flushAsync()
  await flushAsync()

  fireEvent.press(screen.getByTestId("Key 1"))
  await flushAsync()

  await waitFor(() => {
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      false,
    )
  })
})

describe("SendBitcoinDetailsScreen — LNURL requestInvoice gate", () => {
  const lnurlParams: LnUrlPayServiceResponse = {
    callback: "https://example.com/cb",
    fixed: false,
    min: 1 as Satoshis,
    max: 1000000 as Satoshis,
    domain: "example.com",
    metadata: [["text/plain", "Test"]],
    metadataHash: "",
    identifier: "alice@example.com",
    description: "Pay alice",
    image: "",
    commentAllowed: 0,
    rawData: { metadata: '[["text/plain","Test"]]' },
  }

  const convertMoneyAmount: ConvertMoneyAmount = (amount, currency) => ({
    amount: amount.amount,
    currency,
    currencyCode: currency,
  })

  const buildLnurlPaymentDetail = ({
    withSendMutation,
    overrides = {},
  }: {
    withSendMutation: boolean
    overrides?: Record<string, unknown>
  }): PaymentDetail<WalletCurrency> => {
    const sendingWalletDescriptor = {
      id: "btc-wallet-id",
      currency: WalletCurrency.Btc,
    } as const
    const unitOfAccountAmount = {
      amount: 5000,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    } as const
    const settlementAmount = {
      amount: 5000,
      currency: WalletCurrency.Btc,
      currencyCode: WalletCurrency.Btc,
    } as const
    const detail = {
      paymentType: PaymentType.Lnurl,
      destination: "lnurl1abc",
      memo: "",
      convertMoneyAmount,
      setConvertMoneyAmount: () => detail,
      settlementAmount,
      settlementAmountIsEstimated: false,
      unitOfAccountAmount,
      sendingWalletDescriptor,
      setSendingWalletDescriptor: () => detail,
      lnurlParams,
      setInvoice: () => detail,
      successAction: undefined,
      setSuccessAction: () => detail,
      isMerchant: false,
      canSetAmount: true as const,
      setAmount: () => detail,
      canSetMemo: true as const,
      setMemo: () => detail,
      ...(withSendMutation
        ? {
            canSendPayment: true as const,
            canGetFee: true as const,
            getFee: jest.fn().mockResolvedValue({ amount: undefined }),
            sendPaymentMutation: jest.fn().mockResolvedValue({ status: "SUCCESS" }),
          }
        : { canSendPayment: false as const, canGetFee: false as const }),
      ...overrides,
    }
    return detail as unknown as PaymentDetail<WalletCurrency>
  }

  const buildRoute = (paymentDetail: PaymentDetail<WalletCurrency>) =>
    ({
      key: "sendBitcoinDetails",
      name: "sendBitcoinDetails",
      params: {
        paymentDestination: {
          valid: true,
          createPaymentDetail: () => paymentDetail,
        } as never,
      },
    }) as never

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
  })

  it("does NOT call lnurl-pay requestInvoice when paymentDetail.sendPaymentMutation is set (self-custodial path)", async () => {
    const detail = buildLnurlPaymentDetail({ withSendMutation: true })
    const LL = i18nObject("en")

    render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={buildRoute(detail)} />
      </ContextForScreen>,
    )

    await flushAsync()
    await flushAsync()

    fireEvent.press(screen.getByText(LL.common.next()))
    await flushAsync()

    expect(mockRequestInvoice).not.toHaveBeenCalled()
    expect(mockRequestInvoiceWithServiceParams).not.toHaveBeenCalled()
    expect(mockNavigate).toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.objectContaining({ paymentDetail: expect.any(Object) }),
    )
  })

  it("calls lnurl-pay requestInvoice when paymentDetail.sendPaymentMutation is missing (custodial path)", async () => {
    const detail = buildLnurlPaymentDetail({ withSendMutation: false })
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc10n1pjxample",
      successAction: undefined,
    })

    render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={buildRoute(detail)} />
      </ContextForScreen>,
    )

    await flushAsync()
    await flushAsync()

    fireEvent.press(screen.getByText(LL.common.next()))
    await flushAsync()

    expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledTimes(1)
    expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledWith(
      expect.objectContaining({ params: lnurlParams }),
    )
  })

  describe("the comment sent to a destination that allows one", () => {
    const commentLnurlParams = { ...lnurlParams, commentAllowed: 140 }

    const requestInvoiceFor = async (overrides: Record<string, unknown>) => {
      const detail = buildLnurlPaymentDetail({
        withSendMutation: false,
        overrides: { lnurlParams: commentLnurlParams, ...overrides },
      })
      mockRequestInvoiceWithServiceParams.mockResolvedValue({
        invoice: "lnbc10n1pjxample",
        successAction: undefined,
      })

      render(
        <ContextForScreen>
          <SendBitcoinDetailsScreen route={buildRoute(detail)} />
        </ContextForScreen>,
      )
      await flushAsync()
      await flushAsync()

      fireEvent.press(screen.getByText(i18nObject("en").common.next()))
      await flushAsync()
    }

    /** The receiver shows the comment as the payer's note: an untouched note field would
     *  otherwise send them their own "Pay to" text. */
    it("is left out while the note still shows the destination description", async () => {
      await requestInvoiceFor({ memo: "Pay alice", comment: undefined })

      expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledWith(
        expect.objectContaining({ comment: undefined }),
      )
    })

    it("is the note the user typed", async () => {
      await requestInvoiceFor({ memo: "dinner", comment: "dinner" })

      expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledWith(
        expect.objectContaining({ comment: "dinner" }),
      )
    })
  })

  // requestInvoice(lnUrlOrAddress) would resolve the destination again and fetch
  // whatever callback the second response carries, bypassing the https check
  // resolveLnurlDestination performed on the params held here.
  it("pays with the vetted service params and never re-resolves the destination", async () => {
    const detail = buildLnurlPaymentDetail({ withSendMutation: false })
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc10n1pjxample",
      successAction: undefined,
    })

    render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={buildRoute(detail)} />
      </ContextForScreen>,
    )

    await flushAsync()
    await flushAsync()

    fireEvent.press(screen.getByText(LL.common.next()))
    await flushAsync()

    const args = mockRequestInvoiceWithServiceParams.mock.calls[0][0]
    expect(args.params.callback).toBe("https://example.com/cb")
    expect(args).not.toHaveProperty("lnUrlOrAddress")
    expect(mockRequestInvoice).not.toHaveBeenCalled()
  })

  /** lnurl-pay's own fetch has no timeout: a callback that never answers would leave
   *  amount entry spinning. */
  it("asks for the invoice through the shared fetcher, which bounds the wait", async () => {
    const detail = buildLnurlPaymentDetail({ withSendMutation: false })
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc10n1pjxample",
      successAction: undefined,
    })

    render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={buildRoute(detail)} />
      </ContextForScreen>,
    )

    await flushAsync()
    await flushAsync()

    fireEvent.press(screen.getByText(i18nObject("en").common.next()))
    await flushAsync()

    expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledWith(
      expect.objectContaining({ fetchGet: fetchLnurlPayJson }),
    )
  })
})

describe("SendBitcoinDetailsScreen — LNURL invoice errors", () => {
  const lnurlParams: LnUrlPayServiceResponse = {
    callback: "https://example.com/cb",
    fixed: false,
    min: 1 as Satoshis,
    max: 1000000 as Satoshis,
    domain: "example.com",
    metadata: [["text/plain", "Test"]],
    metadataHash: "",
    identifier: "alice@example.com",
    description: "Pay alice",
    image: "",
    commentAllowed: 0,
    rawData: { metadata: '[["text/plain","Test"]]' },
  }

  const amount = {
    amount: 5000,
    currency: WalletCurrency.Btc,
    currencyCode: "BTC",
  } as const

  const lnurlDetail = (): PaymentDetail<WalletCurrency> => {
    const detail = {
      paymentType: PaymentType.Lnurl,
      destination: "alice@example.com",
      memo: "",
      convertMoneyAmount: ((money, currency) => ({
        amount: money.amount,
        currency,
        currencyCode: currency,
      })) as ConvertMoneyAmount,
      setConvertMoneyAmount: () => detail,
      settlementAmount: amount,
      settlementAmountIsEstimated: false,
      unitOfAccountAmount: amount,
      sendingWalletDescriptor: { id: "btc-wallet-id", currency: WalletCurrency.Btc },
      setSendingWalletDescriptor: () => detail,
      lnurlParams,
      setInvoice: () => detail,
      successAction: undefined,
      setSuccessAction: () => detail,
      isMerchant: false,
      canSetAmount: true as const,
      setAmount: () => detail,
      canSetMemo: true as const,
      setMemo: () => detail,
      canSendPayment: false as const,
      canGetFee: false as const,
    }
    return detail as unknown as PaymentDetail<WalletCurrency>
  }

  const renderLnurl = async () => {
    const detail = lnurlDetail()
    render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen
          route={
            {
              key: "sendBitcoinDetails",
              name: "sendBitcoinDetails",
              params: {
                paymentDestination: {
                  valid: true,
                  createPaymentDetail: () => detail,
                } as never,
              },
            } as never
          }
        />
      </ContextForScreen>,
    )
    await flushAsync()
    await flushAsync()
  }

  const pressNext = async (LL: ReturnType<typeof i18nObject>) => {
    await act(async () => {
      fireEvent.press(screen.getByText(LL.common.next()))
    })
    await flushAsync()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
  })

  it("titles the sheet 'Couldn't reach the recipient' and repeats Next on Try again (L1/L2)", async () => {
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockRejectedValue(new Error("timeout"))
    await renderLnurl()
    await pressNext(LL)

    const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.recipientUnreachableTitle())).toBeTruthy()
    // The sentence is the sheet's; the line under the amount has room for the short one.
    expect(sheet.getByText(LL.SendBitcoinScreen.failedToFetchLnurlInvoice())).toBeTruthy()
    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong()),
    ).toBeTruthy()
    expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinConfirmationScreen.tryAgain()))
    })
    await flushAsync()

    expect(mockRequestInvoiceWithServiceParams).toHaveBeenCalledTimes(2)
    // The retry failed too, so the sheet is open again for the new failure.
    expect(errorSheet()).toBeTruthy()
  })

  it("titles the sheet 'Recipient sent the wrong amount' and starts over on Change destination (L3)", async () => {
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc-wrong-amount",
      successAction: undefined,
    })
    mockNextDecodedInvoice.current = { millisatoshis: "1000" }
    await renderLnurl()
    await pressNext(LL)

    const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.recipientWrongAmountTitle())).toBeTruthy()
    expect(sheet.queryByText(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeNull()
    mockDispatch.mockClear()

    // Asking the same service again could only bring another wrong invoice.
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinScreen.changeDestination()))
    })

    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("clears the invoice error on a slid amount, as on a typed one", async () => {
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc-wrong-amount",
      successAction: undefined,
    })
    mockNextDecodedInvoice.current = { millisatoshis: "1000" }
    await renderLnurl()
    await pressNext(LL)
    await act(async () => {
      fireEvent.press(screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }))
    })
    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong()),
    ).toBeTruthy()

    await act(async () => {
      screen.UNSAFE_getByType(AmountSlider).props.onSlide(50)
    })
    await flushAsync()

    expect(
      screen.queryByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong()),
    ).toBeNull()
  })

  /** Over the limit Next is off, so only a new amount can clear the old request's error. */
  it("clears the invoice error on a new amount, so crossing the limit opens its sheet (L3 then A3)", async () => {
    const LL = i18nObject("en")
    mockRequestInvoiceWithServiceParams.mockResolvedValue({
      invoice: "lnbc-wrong-amount",
      successAction: undefined,
    })
    mockNextDecodedInvoice.current = { millisatoshis: "1000" }
    await renderLnurl()
    await pressNext(LL)
    await act(async () => {
      fireEvent.press(screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }))
    })
    expect(errorSheet()).toBeNull()

    // $5 left today, under the 5,000 the invoice was for.
    mockWithdrawalAllowance.remaining = 500
    await act(async () => {
      fireEvent.press(screen.getByTestId("Key 1"))
    })
    await flushAsync()

    expect(
      screen.queryByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong()),
    ).toBeNull()
    const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()
    expect(sheet.getByText(LL.SendBitcoinConfirmationScreen.changeAmount())).toBeTruthy()
  })
})

describe("SendBitcoinDetailsScreen — Change amount from review", () => {
  it("empties the amount when review sends a fresh resetAmountAt, and not on a plain return", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    const { rerender } = render(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={intraledgerRoute} />
      </ContextForScreen>,
    )
    await screen.findByTestId(LL.common.next())
    await flushAsync()
    await flushAsync()

    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await waitFor(() => {
      expect(
        screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled,
      ).toBe(false)
    })

    // The back arrow: same params, the amount stays.
    rerender(
      <ContextForScreen>
        <SendBitcoinDetailsScreen route={{ ...intraledgerRoute }} />
      </ContextForScreen>,
    )
    await flushAsync()
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      false,
    )

    rerender(
      <ContextForScreen>
        <SendBitcoinDetailsScreen
          route={{
            ...intraledgerRoute,
            params: { ...intraledgerRoute.params, resetAmountAt: 1 },
          }}
        />
      </ContextForScreen>,
    )
    await flushAsync()

    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      true,
    )
    expect(screen.getByText(LL.SendBitcoinScreen.addAmount())).toBeTruthy()
  })
})

describe("onchain fee tier gating", () => {
  it("renders the speed selector for a custodial onchain send", async () => {
    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )

    // The render condition widened from "self-custodial and onchain" to any onchain send.
    expect(await screen.findByTestId("fee-tier-dropdown")).toBeTruthy()
  })

  it("keeps the speed selector off an intraledger send", async () => {
    render(
      <ContextForScreen>
        <Intraledger />
      </ContextForScreen>,
    )
    await flushAsync()

    expect(screen.queryByTestId("fee-tier-dropdown")).toBeNull()
  })

  it("labels the tiers without a fee while none has been quoted", async () => {
    loadLocale("en")
    const LL = i18nObject("en")

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()

    // A zeroed placeholder must never read as a fee somebody quoted.
    expect(
      screen.getByText(new RegExp(`^${LL.SendBitcoinScreen.fast()} ~ `)),
    ).toBeTruthy()
    expect(screen.queryByText(`${LL.SendBitcoinScreen.fast()} (0 sats)`)).toBeNull()
  })

  it("adopts the tier the user picks", async () => {
    loadLocale("en")
    const LL = i18nObject("en")

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()

    fireEvent.press(screen.getByTestId("fee-tier-dropdown"))
    fireEvent.press(screen.getByTestId("fee-tier-slow"))
    await flushAsync()

    expect(
      screen.getByText(new RegExp(`^${LL.SendBitcoinScreen.slow()} ~ `)),
    ).toBeTruthy()
  })

  it("shows the custodial payout windows on the row and in the options", async () => {
    loadLocale("en")
    const LL = i18nObject("en")

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()

    // Custodial sends wait on the payout queues, so Standard is ~ 4h here, not the
    // self-custodial ~ 30m.
    expect(screen.getByText(`${LL.SendBitcoinScreen.fast()} ~ 10m`)).toBeTruthy()
    fireEvent.press(screen.getByTestId("fee-tier-dropdown"))
    expect(screen.getByText("~ 4h")).toBeTruthy()
    expect(screen.getByText("~ 24h")).toBeTruthy()
    expect(screen.queryByText("~ 30m")).toBeNull()
  })

  it("keeps the quoted fee off the priority row", async () => {
    loadLocale("en")
    const LL = i18nObject("en")

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()

    // The fee shows on review only, so a landed quote leaves the row at name and ETA.
    await waitFor(() => {
      expect(
        screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled,
      ).toBe(false)
    })
    expect(
      screen.getByText(new RegExp(`^${LL.SendBitcoinScreen.fast()} ~ `)),
    ).toBeTruthy()
    fireEvent.press(screen.getByTestId("fee-tier-dropdown"))
    expect(
      screen.queryByText(new RegExp(`^${LL.SendBitcoinScreen.fast()} \\(`)),
    ).toBeNull()
    expect(screen.queryByText(LL.common.feeError())).toBeNull()
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      false,
    )
  })

  it("leaves Next enabled when a custodial quote fails", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockQuoteFees.mockResolvedValue(failedQuote)

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()

    /**
     * The pairing is the point: the failure is surfaced and the sender can still continue.
     * A custodial quote is only an estimate, since the confirmation screen fetches its own
     * and the mutation validates server-side.
     */
    await waitFor(() => {
      expect(screen.getByText(LL.common.feeError())).toBeTruthy()
    })
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      false,
    )
  })

  /** blink-mobile#4261: the backend refuses the quote with CANT_PAY_SELF. */
  it("names a payment to the sender's own address, holds Next and offers Change destination", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockDispatch.mockClear()
    mockQuoteFees.mockResolvedValue({
      data: undefined,
      error: new ApolloError({
        graphQLErrors: [
          new GraphQLError("User tried to pay themselves", {
            extensions: { code: "CANT_PAY_SELF" },
          }),
        ],
      }),
    })

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()

    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.onchainSelfPayment())).toBeTruthy()
    expect(screen.queryByText(LL.common.feeError())).toBeNull()
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      true,
    )

    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinScreen.changeDestination()))
    })
    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })

  /**
   * The high-fee warning is judged by the fee the selector quoted, so leaving before the
   * quote lands would leave without the warning. The hold shows as Next's spinner, since a
   * quote can take seconds and a dimmed Next said nothing about why.
   */
  it("holds Next on its spinner while the custodial quote is still out", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockQuoteFees.mockResolvedValue(failedQuote)

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))

    // Asserted before flushing: the quote goes out on this render and nothing is back yet.
    const next = screen.getByTestId(LL.common.next())
    expect(next.props.accessibilityState?.busy).toBe(true)
    mockNavigate.mockClear()
    fireEvent.press(next)
    expect(mockNavigate).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(screen.getByText(LL.common.feeError())).toBeTruthy()
    })
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState).toEqual(
      expect.objectContaining({ busy: false, disabled: false }),
    )
  })

  /**
   * The extra-info box shows one message, and an amount the account cannot send is the one
   * the sender can act on. The same amount also fails to quote, so without an order between
   * them the fee error takes the box and hides both the limit and the way past it.
   */
  it("keeps the limit error in the box when the quote fails for the same amount", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalAllowance.remaining = 500
    mockQuoteFees.mockResolvedValue(failedQuote)

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    // Against the mocked price 9,999 NGN is $99.99, well past the $5 left on the limit.
    fireEvent.press(screen.getByTestId("Key 9"))
    fireEvent.press(screen.getByTestId("Key 9"))
    fireEvent.press(screen.getByTestId("Key 9"))
    fireEvent.press(screen.getByTestId("Key 9"))
    await flushAsync()
    await flushAsync()

    // Matched by its opening words, since the allowance is formatted into the rest of it.
    const amountExceedsLimitOpening = LL.SendBitcoinScreen.amountExceedsLimit({
      limit: "",
    }).trim()

    // Short inline, and in full in the sheet that opened on top of it when the amount
    // crossed the limit.
    await waitFor(() => {
      expect(screen.getByText(new RegExp(`^${amountExceedsLimitOpening}`))).toBeTruthy()
    })
    expect(screen.getByText(LL.SendBitcoinScreen.exceedsDailyLimit())).toBeTruthy()
    expect(screen.queryByText(LL.common.feeError())).toBeNull()
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      true,
    )
  })

  it("opens the error sheet on crossing the daily limit, and Change amount empties the amount (A3)", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalAllowance.remaining = 500

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByTestId("Key 9"))
    await flushAsync()
    await flushAsync()

    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()

    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinConfirmationScreen.changeAmount()))
    })
    await flushAsync()

    expect(errorSheet()).toBeNull()
    expect(screen.getByText(LL.SendBitcoinScreen.addAmount())).toBeTruthy()
    // The emptied amount is under every limit, so the limit's line goes with it.
    expect(screen.queryByText(LL.SendBitcoinScreen.exceedsDailyLimit())).toBeNull()
  })

  /** blink-wip#2357: the line keeps the error short, and a tap brings its details back. */
  it("shows the limit's sheet again on a tap on the line, once it has been closed", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalAllowance.remaining = 500

    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByTestId("Key 9"))
    await flushAsync()
    await flushAsync()

    await screen.findByTestId(ERROR_SHEET_TEST_ID)
    await act(async () => {
      fireEvent.press(screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }))
    })
    await flushAsync()
    expect(errorSheet()).toBeNull()

    const line = screen.getByText(LL.SendBitcoinScreen.exceedsDailyLimit())
    await act(async () => {
      fireEvent.press(line)
    })

    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()
  })
})

/** The level as the app's provider gives it; only the current level matters here. */
const levelOf = (currentLevel: AccountLevel) => ({
  isAtLeastLevelZero: true,
  isAtLeastLevelOne: false,
  isAtLeastLevelTwo: false,
  isAtLeastLevelThree: false,
  currentLevel,
})

/** blink-wip#2357: a cold cache reads the level after the screen opens, so the limit's
 *  sheet offers no way up until it does, rather than one the account may not have. */
describe("daily limit's way up while the account level is read", () => {
  const OnchainAtLevel = ({ level }: { level: AccountLevel }) => (
    <ContextForScreen>
      <LevelContextProvider value={levelOf(level)}>
        <Onchain />
      </LevelContextProvider>
    </ContextForScreen>
  )

  it.each([
    [AccountLevel.One, "Upgrade"],
    [AccountLevel.Two, "Contact support"],
  ])(
    "offers no link before the level lands, then the way for level %s",
    async (level, linkName) => {
      loadLocale("en")
      const LL = i18nObject("en")
      mockWithdrawalAllowance.remaining = 500

      const { rerender } = render(<OnchainAtLevel level={AccountLevel.NonAuth} />)
      await screen.findByTestId("fee-tier-dropdown")
      await flushAsync()
      for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByTestId("Key 9"))
      await flushAsync()
      await flushAsync()

      const before = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
      const limitOpening = LL.SendBitcoinScreen.amountExceedsLimit({ limit: "" }).trim()
      expect(before.getByText(new RegExp(`^${limitOpening}`))).toBeTruthy()
      expect(before.queryByRole("link")).toBeNull()

      rerender(<OnchainAtLevel level={level} />)
      await flushAsync()

      const after = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
      expect(after.getByRole("link", { name: linkName })).toBeTruthy()
    },
  )
})

describe("daily limit that could not be read", () => {
  const renderOnchain = async () => {
    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
  }

  it("opens the sheet, since nobody checked the limit", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")

    await renderOnchain()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()

    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()
    expect(sheet.getByText(LL.SendBitcoinScreen.limitsUnavailable())).toBeTruthy()
  })

  it("reads the limit again on Try again", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")

    await renderOnchain()
    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinConfirmationScreen.tryAgain()))
    })

    expect(mockWithdrawalLimitsQuery.refetch).toHaveBeenCalledTimes(1)
  })

  it("keeps saying so inline once the sheet is closed", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")

    await renderOnchain()
    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinConfirmationScreen.tryAgain()))
    })

    // The sheet may still hold its copy as it slides out; the error slot keeps the short
    // line, which has no room for the full sentence (blink-wip#2357).
    const isInSheet = (node: ReactTestInstance | null): boolean =>
      Boolean(node) &&
      (node?.props.testID === ERROR_SHEET_TEST_ID || isInSheet(node?.parent ?? null))
    const inline = screen
      .queryAllByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong(), {
        includeHiddenElements: true,
      })
      .filter((node) => !isInSheet(node))
    expect(inline).toHaveLength(1)
  })

  it("holds Next while the limit can't be read, whatever the amount", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")

    await renderOnchain()
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByTestId("Key 9"))
    await flushAsync()
    await flushAsync()

    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      true,
    )
  })

  it("holds Next while the first read of the limit is out, then frees it", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.loading = true

    const view = render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()

    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      true,
    )
    // Still on its way is not a failure: no sheet, and nothing said inline.
    expect(errorSheet()).toBeNull()
    expect(screen.queryByText(LL.SendBitcoinScreen.limitsUnavailable())).toBeNull()

    mockWithdrawalLimitsQuery.loading = false
    view.rerender(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await flushAsync()

    await waitFor(() => {
      expect(
        screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled,
      ).toBe(false)
    })
  })

  /** Blink's limits are the custodial account's. A signed-in user sending on the
   *  self-custodial rail is not held by a custodial query that failed. */
  it("asks a self-custodial send for no custodial limit, so a failed read holds nothing", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockAccountMode.isSelfCustodial = true
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")

    await renderOnchain()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()

    expect(errorSheet()).toBeNull()
    expect(screen.queryByText(LL.SendBitcoinScreen.limitsUnavailable())).toBeNull()
    expect(screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled).toBe(
      false,
    )
  })

  it("frees Next once a read of the limit answers", async () => {
    loadLocale("en")
    const LL = i18nObject("en")
    mockWithdrawalLimitsQuery.error = new Error("limits unavailable")
    mockWithdrawalLimitsQuery.refetch.mockImplementationOnce(async () => {
      mockWithdrawalLimitsQuery.error = undefined
    })

    await renderOnchain()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()
    const sheet = within(await screen.findByTestId(ERROR_SHEET_TEST_ID))
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinConfirmationScreen.tryAgain()))
    })
    await flushAsync()

    await waitFor(() => {
      expect(
        screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled,
      ).toBe(false)
    })
    expect(screen.queryByText(LL.SendBitcoinScreen.limitsUnavailable())).toBeNull()
  })

  // A remaining limit of 0 reads as no limit, as on main (blink-wip#1273 G1, senior dev).
})

describe("high-fee sheet (blink-wip#1323)", () => {
  const HIGH_FEE_SHEET_TEST_ID = "high-fee-sheet"

  /** One unit typed is 4,164 sats at this price. */
  const highFeeQuote = {
    data: { fast: { amount: 5000 }, medium: { amount: 5000 }, slow: { amount: 5000 } },
  }

  const pressNextOnHighFeeSend = async () => {
    const LL = i18nObject("en")
    render(
      <ContextForScreen>
        <Onchain />
      </ContextForScreen>,
    )
    await screen.findByTestId("fee-tier-dropdown")
    await flushAsync()
    fireEvent.press(screen.getByTestId("Key 1"))
    await flushAsync()
    await flushAsync()
    await waitFor(() => {
      expect(
        screen.getByTestId(LL.common.next()).props.accessibilityState?.disabled,
      ).toBe(false)
    })
    await act(async () => {
      fireEvent.press(screen.getByTestId(LL.common.next()))
    })
    await flushAsync()
  }

  beforeEach(() => {
    loadLocale("en")
    mockQuoteFees.mockResolvedValue(highFeeQuote)
    mockNavigate.mockClear()
    mockDispatch.mockClear()
  })

  it("opens on Next instead of going to review", async () => {
    const LL = i18nObject("en")
    await pressNextOnHighFeeSend()

    const sheet = within(await screen.findByTestId(HIGH_FEE_SHEET_TEST_ID))
    expect(sheet.getByText(LL.SendBitcoinScreen.highFeeSheet.title())).toBeTruthy()
    expect(
      sheet.getByText(LL.SendBitcoinScreen.highFeeSheet.cancelPayment()),
    ).toBeTruthy()
    expect(mockNavigate).not.toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.anything(),
    )
  })

  it("continues to review once the fee is accepted", async () => {
    const LL = i18nObject("en")
    await pressNextOnHighFeeSend()

    const sheet = within(await screen.findByTestId(HIGH_FEE_SHEET_TEST_ID))
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinScreen.highFeeSheet.acceptFee()))
    })

    expect(mockNavigate).toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.anything(),
    )
  })

  it("starts the send over on Cancel payment", async () => {
    const LL = i18nObject("en")
    await pressNextOnHighFeeSend()

    const sheet = within(await screen.findByTestId(HIGH_FEE_SHEET_TEST_ID))
    await act(async () => {
      fireEvent.press(sheet.getByText(LL.SendBitcoinScreen.highFeeSheet.cancelPayment()))
    })

    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.anything(),
    )
  })

  it("opens once the fee is just over a quarter of the amount", async () => {
    // 1,042 sats is just over a quarter of 4,164.
    mockQuoteFees.mockResolvedValue({
      data: { fast: { amount: 1042 }, medium: { amount: 1042 }, slow: { amount: 1042 } },
    })
    await pressNextOnHighFeeSend()

    expect(screen.getByTestId(HIGH_FEE_SHEET_TEST_ID)).toBeTruthy()
    expect(mockNavigate).not.toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.anything(),
    )
  })

  it("goes straight to review while the fee is a quarter of the amount", async () => {
    // 1,041 sats is exactly a quarter of 4,164, which is not "more than 25%".
    mockQuoteFees.mockResolvedValue({
      data: { fast: { amount: 1041 }, medium: { amount: 1041 }, slow: { amount: 1041 } },
    })
    await pressNextOnHighFeeSend()

    expect(screen.queryByTestId(HIGH_FEE_SHEET_TEST_ID)).toBeNull()
    expect(mockNavigate).toHaveBeenCalledWith(
      "sendBitcoinConfirmation",
      expect.anything(),
    )
  })
})
