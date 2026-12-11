import React from "react"

import { ScrollView, StyleSheet } from "react-native"
import { act, render, screen, within } from "@testing-library/react-native"
import type { ReactTestInstance } from "react-test-renderer"
import { ThemeProvider } from "@rn-vui/themed"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { HeaderHeightContext } from "@react-navigation/elements"

import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { Screen } from "@app/components/screen"
import theme from "@app/rne-theme/theme"
import { AMOUNT_SLIDER_TEST_ID } from "@app/screens/send-bitcoin-screen/amount-entry/amount-slider"
import {
  createAmountLightningPaymentDetails,
  createIntraledgerPaymentDetails,
  createNoAmountLightningPaymentDetails,
} from "@app/screens/send-bitcoin-screen/payment-details"
import { FeeTierSelector } from "@app/screens/send-bitcoin-screen/fee-tier-selector"
import SendBitcoinDetailsScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-details-screen"
import {
  toBtcMoneyAmount,
  toDisplayAmount,
  type MoneyAmount,
  type WalletOrDisplayCurrency,
} from "@app/types/amounts"
import { SATS_DISPLAY_CURRENCY } from "@app/types/price"
import {
  createPriceConverters,
  priceOfCurrencyInCurrencyFromRates,
  satsOnlyPriceOfCurrencyInCurrency,
} from "@app/utils/price-conversion"

const mockSendWallets = jest.fn()
const mockCreatePaymentDetail = jest.fn()

const BTC_WALLET = { id: "btc-1", walletCurrency: "BTC", balance: 100000 }
const USD_WALLET = { id: "usd-1", walletCurrency: "USD", balance: 5000 }

/** The wallet list the hook reports before the region has answered: the dollar wallet is
 *  still in it, and still the default, because nothing has withdrawn it yet. */
const PENDING_WALLETS = {
  wallets: [BTC_WALLET, USD_WALLET],
  defaultWallet: USD_WALLET,
  btcWallet: BTC_WALLET,
  usdWallet: USD_WALLET,
  network: "mainnet",
  isSelfCustodial: true,
  loading: true,
}

/** The same account once the verdict lands restricted: the dollar wallet is gone and the
 *  default has fallen back to bitcoin. */
const RESTRICTED_WALLETS = {
  ...PENDING_WALLETS,
  wallets: [BTC_WALLET],
  defaultWallet: BTC_WALLET,
  usdWallet: undefined,
  loading: false,
}

jest.mock("@app/screens/send-bitcoin-screen/hooks/use-send-wallets", () => ({
  useSendWallets: () => mockSendWallets(),
}))

/** Every hook value below is built once, not per render. Handing back a fresh function or
 *  array each time changes the identities the screen's effects depend on, which re-renders
 *  it forever and exhausts the worker rather than failing an assertion. */
const CONVERT_MONEY_AMOUNT = jest.fn((amount: unknown) => amount)
const PRICE_CONVERSION: { convertMoneyAmount: unknown; displayCurrency: string } = {
  convertMoneyAmount: CONVERT_MONEY_AMOUNT,
  displayCurrency: "USD",
}

jest.mock("@app/hooks/use-price-conversion", () => ({
  usePriceConversion: () => PRICE_CONVERSION,
}))

const DISPLAY_CURRENCY = {
  formatMoneyAmount: () => "$0.00",
  getSecondaryAmountIfCurrencyIsDifferent: () => undefined,
  zeroDisplayAmount: toDisplayAmount({ amount: 0, currencyCode: "USD" }),
}

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => DISPLAY_CURRENCY,
}))

jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => true,
}))

const EMPTY_QUERY = { data: undefined }

jest.mock("@app/graphql/generated", () => ({
  WalletCurrency: { Btc: "BTC", Usd: "USD" },
  CardActivationStep: jest.requireActual("@app/graphql/generated").CardActivationStep,
  CardCollateralDepositIntentStatus: jest.requireActual("@app/graphql/generated")
    .CardCollateralDepositIntentStatus,
  useSendBitcoinWithdrawalLimitsQuery: () => EMPTY_QUERY,
  useSendBitcoinInternalLimitsQuery: () => EMPTY_QUERY,
}))

const FEE_TIER_OPTIONS = {
  feeTier: null,
  setFeeTier: jest.fn(),
  feeTierOptions: [],
  feeTierErrorMessage: undefined,
  isQuotingFees: false,
  isQuotingFeesForNext: false,
  isOnchain: false,
  selectedTierFee: undefined,
  hasFeeQuote: false,
  quoteFeesForNext: async () => ({ selectedTierFee: undefined, hasFeeQuote: false }),
}

jest.mock("@app/screens/send-bitcoin-screen/hooks/use-onchain-fee-tier-options", () => ({
  useOnchainFeeTierOptions: () => FEE_TIER_OPTIONS,
}))

const NAVIGATION = { navigate: jest.fn(), setOptions: jest.fn() }

jest.mock("@react-navigation/native", () => ({
  useNavigation: () => NAVIGATION,
  useFocusEffect: jest.fn(),
  useIsFocused: () => true,
}))

const CLIPBOARD = { copyToClipboard: jest.fn() }

jest.mock("@app/hooks/use-clipboard", () => ({
  useClipboard: () => CLIPBOARD,
}))

const PERSISTENT_STATE = {
  persistentState: { galoyInstance: { id: "Main" } },
  updateState: jest.fn(),
}

jest.mock("@app/store/persistent-state", () => ({
  usePersistentStateContext: () => PERSISTENT_STATE,
}))

/** The resolved screen renders the whole send form. None of it is what this file asserts,
 *  and rendering it for real is heavy enough to exhaust the worker, so the presentational
 *  pieces stand in as nothing. */
const AMOUNT_PAD = {
  padCurrency: "DisplayCurrency",
  padAmount: { amount: 0, currency: "DisplayCurrency", currencyCode: "USD" },
  typedAmountText: "",
  hasTyped: false,
  disabledKeys: new Set(),
  onKeyPress: jest.fn(),
  showAmount: jest.fn(),
  toggleCurrency: jest.fn(),
}

const mockUseNumberPad = jest.fn(
  (_args: { onAmountChange: (amount: unknown) => void }) => AMOUNT_PAD,
)
jest.mock("@app/components/amount-input-screen/use-number-pad", () => ({
  useNumberPad: (args: { onAmountChange: (amount: unknown) => void }) =>
    mockUseNumberPad(args),
}))
jest.mock("@app/components/currency-keyboard", () => ({
  CurrencyKeyboard: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="currency-keyboard" />
  },
}))
jest.mock("@app/screens/send-bitcoin-screen/send-hero", () => ({
  SendHero: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="send-hero" />
  },
}))
jest.mock("@app/screens/send-bitcoin-screen/amount-entry/send-wallet-summary", () => ({
  SendWalletSummary: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="send-wallet-summary" />
  },
}))
jest.mock("@app/components/note-input", () => ({
  NoteInput: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="note-input" />
  },
}))
jest.mock("@app/screens/send-bitcoin-screen/high-fee-sheet", () => ({
  HighFeeSheet: () => null,
}))
jest.mock("@app/screens/send-bitcoin-screen/send-bitcoin-details-extra-info", () => ({
  SendBitcoinDetailsExtraInfo: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="send-extra-info" />
  },
}))

jest.mock("@app/components/screen", () => {
  const ReactActual = jest.requireActual("react")
  const { View } = jest.requireActual("react-native")
  return {
    Screen: ({ children }: { children?: React.ReactNode }) =>
      ReactActual.createElement(View, { testID: "screen" }, children),
  }
})

/** Every key is both callable and further nestable, so the screen reaches any depth of copy
 *  without this file mirroring the translation tree. One self-referential proxy rather than a
 *  fresh one per access: handing back a new object each time lets an introspecting caller
 *  allocate forever. */
const LL_STUB: unknown = new Proxy(() => "", { get: () => LL_STUB })
const I18N = { LL: LL_STUB }

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => I18N,
}))

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

const PENDING_TEST_ID = "send-wallet-list-pending"

const route = {
  params: {
    paymentDestination: { createPaymentDetail: mockCreatePaymentDetail },
  },
} as never

/** The same route, with the caller naming the wallet it judged able to pay. */
const routeAskingFor = (sendingWalletId: string) =>
  ({
    params: {
      paymentDestination: { createPaymentDetail: mockCreatePaymentDetail },
      sendingWalletId,
    },
  }) as never

/** The amount sheet reads safe-area insets, so the tree needs a provider with real metrics
 *  rather than the live measurement a test cannot take. */
const SCREEN_FRAME = { x: 0, y: 0, width: 390, height: 844 }
const INSETS = { top: 47, left: 0, right: 0, bottom: 34 }

const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaProvider initialMetrics={{ frame: SCREEN_FRAME, insets: INSETS }}>
    <ThemeProvider theme={theme}>{children}</ThemeProvider>
  </SafeAreaProvider>
)

const renderScreen = () =>
  render(
    <Wrapper>
      <SendBitcoinDetailsScreen route={route} />
    </Wrapper>,
  )

describe("SendBitcoinDetailsScreen region gate", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockCreatePaymentDetail.mockReturnValue({
      canSetAmount: false,
      paymentType: "lightning",
      destination: "lnbc1sendbitcoindetailsscreenspec",
      sendingWalletDescriptor: { id: BTC_WALLET.id, currency: "BTC" },
      unitOfAccountAmount: { amount: 1000, currency: "BTC", currencyCode: "BTC" },
      convertMoneyAmount: jest.fn(),
      setConvertMoneyAmount: jest.fn(),
    })
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
  })

  /**
   * The screen chooses its sending wallet once and never revisits it, so choosing before the
   * region has answered is what left a restricted user sending from the dollar wallet the
   * verdict had just withdrawn.
   */
  it("does not choose a sending wallet while the region is still resolving", () => {
    mockSendWallets.mockReturnValue(PENDING_WALLETS)

    renderScreen()

    expect(mockCreatePaymentDetail).not.toHaveBeenCalled()
  })

  /** Holding is not blanking: the wait has to be visible, or the user stares at an empty
   *  screen for as long as the country takes. */
  it("shows a loader while the region is still resolving", () => {
    mockSendWallets.mockReturnValue(PENDING_WALLETS)

    const { getByTestId } = renderScreen()

    expect(getByTestId(PENDING_TEST_ID)).toBeTruthy()
  })

  it("chooses the sending wallet once the region resolves", () => {
    renderScreen()

    expect(mockCreatePaymentDetail).toHaveBeenCalledWith(
      expect.objectContaining({
        sendingWalletDescriptor: { id: BTC_WALLET.id, currency: "BTC" },
      }),
    )
  })

  /** The whole point of the hold: the wallet the screen commits to is the one that survived
   *  the verdict, not the one that was on offer before it. */
  it("never seeds from the dollar wallet the restriction withdrew", () => {
    mockSendWallets.mockReturnValue(PENDING_WALLETS)
    const { rerender } = renderScreen()

    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    rerender(
      <Wrapper>
        <SendBitcoinDetailsScreen route={route} />
      </Wrapper>,
    )

    expect(mockCreatePaymentDetail).toHaveBeenCalledTimes(1)
    expect(mockCreatePaymentDetail).not.toHaveBeenCalledWith(
      expect.objectContaining({
        sendingWalletDescriptor: { id: USD_WALLET.id, currency: "USD" },
      }),
    )
  })

  /** A caller that judged which wallet can pay names it, and the screen seeds from that
   *  one rather than from the flow's default, as long as the flow still offers it. */
  it("seeds from the wallet the caller asked for when the flow offers it", () => {
    mockSendWallets.mockReturnValue({ ...PENDING_WALLETS, loading: false })
    const requested = routeAskingFor(BTC_WALLET.id)

    render(
      <Wrapper>
        <SendBitcoinDetailsScreen route={requested} />
      </Wrapper>,
    )

    expect(mockCreatePaymentDetail).toHaveBeenCalledWith(
      expect.objectContaining({
        sendingWalletDescriptor: { id: BTC_WALLET.id, currency: "BTC" },
      }),
    )
  })

  /** A wallet the flow no longer offers, the dollar wallet a restriction withdrew, is not
   *  brought back by naming it: the default stands. */
  it("falls back to the default when the wallet asked for is not offered", () => {
    const requested = routeAskingFor(USD_WALLET.id)

    render(
      <Wrapper>
        <SendBitcoinDetailsScreen route={requested} />
      </Wrapper>,
    )

    expect(mockCreatePaymentDetail).toHaveBeenCalledWith(
      expect.objectContaining({
        sendingWalletDescriptor: { id: BTC_WALLET.id, currency: "BTC" },
      }),
    )
  })

  it("stops showing the loader once the region resolves", () => {
    const { queryByTestId } = renderScreen()

    expect(queryByTestId(PENDING_TEST_ID)).toBeNull()
  })
})

describe("SendBitcoinDetailsScreen when a rate arrives after an amount was typed in sats", () => {
  /** One BTC is 100,000 USD here, so a sat is a tenth of a US cent. */
  const satsOnly = createPriceConverters(
    satsOnlyPriceOfCurrencyInCurrency,
    SATS_DISPLAY_CURRENCY,
  ).convertMoneyAmount
  const inUsd = createPriceConverters(
    priceOfCurrencyInCurrencyFromRates(0.1, 1) ?? satsOnlyPriceOfCurrencyInCurrency,
    "USD",
  ).convertMoneyAmount

  const lastOnAmountChange = () => {
    const { calls } = mockUseNumberPad.mock
    return calls[calls.length - 1][0].onAmountChange
  }

  /** The keypad replaced AmountInput, so the settled unit of account is the amount the
   *  screen last handed to setAmount. */
  const amountsSet: MoneyAmount<WalletOrDisplayCurrency>[] = []
  const wrapDetail = (
    detail: ReturnType<typeof createNoAmountLightningPaymentDetails>,
  ): ReturnType<typeof createNoAmountLightningPaymentDetails> => {
    const setAmount = detail.setAmount?.bind(detail)
    if (!setAmount) return detail
    // The spread widens the union, so the wrapped detail is cast back once here.
    return {
      ...detail,
      setAmount: (
        amount: MoneyAmount<WalletOrDisplayCurrency>,
        isSendingMax?: boolean,
      ) => {
        amountsSet.push(amount)
        return wrapDetail(setAmount(amount, isSendingMax))
      },
    } as typeof detail
  }

  beforeEach(() => {
    amountsSet.length = 0
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        wrapDetail(
          createNoAmountLightningPaymentDetails({
            paymentRequest: "lnbc1noamount",
            unitOfAccountAmount: toBtcMoneyAmount(0),
            convertMoneyAmount,
            sendingWalletDescriptor,
          }),
        ),
    )
    PRICE_CONVERSION.convertMoneyAmount = satsOnly
    PRICE_CONVERSION.displayCurrency = SATS_DISPLAY_CURRENCY
    DISPLAY_CURRENCY.zeroDisplayAmount = toDisplayAmount({
      amount: 0,
      currencyCode: SATS_DISPLAY_CURRENCY,
    })
  })

  afterEach(() => {
    PRICE_CONVERSION.convertMoneyAmount = CONVERT_MONEY_AMOUNT
    PRICE_CONVERSION.displayCurrency = "USD"
    DISPLAY_CURRENCY.zeroDisplayAmount = toDisplayAmount({
      amount: 0,
      currencyCode: "USD",
    })
  })

  it("keeps the amount, what it settles to, and the way forward", () => {
    const { rerender } = renderScreen()
    act(() => {
      lastOnAmountChange()(
        toDisplayAmount({ amount: 1000, currencyCode: SATS_DISPLAY_CURRENCY }),
      )
    })
    expect(screen.UNSAFE_getByType(GaloyPrimaryButton).props.disabled).toBe(false)

    PRICE_CONVERSION.convertMoneyAmount = inUsd
    PRICE_CONVERSION.displayCurrency = "USD"
    rerender(
      <Wrapper>
        <SendBitcoinDetailsScreen route={route} />
      </Wrapper>,
    )

    expect(amountsSet[amountsSet.length - 1]).toEqual(toBtcMoneyAmount(1000))
    expect(screen.UNSAFE_getByType(GaloyPrimaryButton).props.disabled).toBe(false)
  })
})

/** A short phone spaces the fields, the keypad and the CTA an even 10 apart. */
describe("SendBitcoinDetailsScreen spacing", () => {
  const styleOf = (testID: string) =>
    StyleSheet.flatten(screen.getByTestId(testID).props.style) ?? {}
  const aboveCta = () =>
    StyleSheet.flatten(screen.UNSAFE_getByType(GaloyPrimaryButton).props.containerStyle)
      ?.marginTop
  const gaps = () => ({
    blocks: StyleSheet.flatten(
      screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle,
    )?.rowGap,
    fields: styleOf("send-amount-fields").rowGap,
    abovePad: styleOf("send-amount-keypad").paddingTop,
    aboveCta: aboveCta(),
  })

  const noAmountInvoice = () =>
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createNoAmountLightningPaymentDetails({
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    noAmountInvoice()
  })

  afterEach(() => {
    mockIsSmallDevice = false
    FEE_TIER_OPTIONS.isOnchain = false
  })

  it("keeps 14 between blocks and fields, 14 above the keypad and 20 above the CTA", () => {
    renderScreen()

    expect(gaps()).toEqual({ blocks: 14, fields: 14, abovePad: 14, aboveCta: 20 })
  })

  it("sets every gap to 10 on a small device", () => {
    mockIsSmallDevice = true
    renderScreen()

    expect(gaps()).toEqual({ blocks: 10, fields: 10, abovePad: 10, aboveCta: 10 })
  })

  /** On-chain adds the fee tiers above the note: the tallest amount step. */
  it("spaces the on-chain fee tiers 10 apart with the other fields on a small device", () => {
    mockIsSmallDevice = true
    FEE_TIER_OPTIONS.isOnchain = true
    renderScreen()

    expect(
      within(screen.getByTestId("send-amount-fields")).UNSAFE_getByType(FeeTierSelector),
    ).toBeTruthy()
    expect(gaps()).toEqual({ blocks: 10, fields: 10, abovePad: 10, aboveCta: 10 })
  })

  /** A fixed-amount invoice has no keypad; the CTA still sits 10 under the fields. */
  it("keeps the CTA 10 under the fields when a fixed amount leaves no keypad", () => {
    mockIsSmallDevice = true
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createAmountLightningPaymentDetails({
          paymentRequest: "lnbc1fixed",
          paymentRequestAmount: toBtcMoneyAmount(1000),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
    renderScreen()

    expect(screen.queryByTestId("send-amount-keypad")).toBeNull()
    expect(styleOf("send-amount-fields").rowGap).toBe(10)
    expect(aboveCta()).toBe(10)
  })
})

/** The route draws only a back arrow over the top of the screen (HeaderBackOverlay), so the
 *  screen starts at the window's top and the hero rises into the header's band
 *  (blink-wip#2354). */
describe("SendBitcoinDetailsScreen under its back arrow", () => {
  const renderUnderHeader = (headerHeight?: number) =>
    render(
      <Wrapper>
        <HeaderHeightContext.Provider value={headerHeight}>
          <SendBitcoinDetailsScreen route={route} />
        </HeaderHeightContext.Provider>
      </Wrapper>,
    )

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createNoAmountLightningPaymentDetails({
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
  })

  const scrollTop = () =>
    StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.style)?.marginTop

  it("starts the scroll 20 above the foot of the header's band", () => {
    renderUnderHeader(47 + 56)

    expect(scrollTop()).toBe(47 + 56 - 20)
  })

  it("starts it at the screen's top where no header is drawn", () => {
    renderUnderHeader(undefined)

    expect(scrollTop()).toBe(0)
  })

  /** The screen is no longer pushed down by a header, so the keyboard is measured from
   *  the window's top: no offset of either kind, which Screen takes as 0. */
  it("offsets the keyboard from the window's top", () => {
    renderUnderHeader(47 + 56)

    const { keyboardOffset, keyboardVerticalOffset } =
      screen.UNSAFE_getByType(Screen).props
    expect(keyboardOffset).toBeUndefined()
    expect(keyboardVerticalOffset).toBeUndefined()
  })
})

/** The note sits above the wallet card: Transaction priority (on-chain only), note,
 *  wallet, keypad (blink-wip#2354). */
describe("SendBitcoinDetailsScreen field order", () => {
  const FIELDS = [
    "fee-tier-dropdown",
    "note-input",
    "send-wallet-summary",
    "currency-keyboard",
  ]

  type Node = { props?: { testID?: string }; children?: Array<Node | string> | null }

  /** The fields in the order the screen lays them out, top to bottom. */
  const fieldOrder = () => {
    const seen: string[] = []
    const walk = (node: Node | string | null | undefined) => {
      if (!node || typeof node === "string") return
      const id = node.props?.testID
      if (id && FIELDS.includes(id) && !seen.includes(id)) seen.push(id)
      node.children?.forEach(walk)
    }
    const tree = screen.toJSON() as Node | Node[] | null
    ;(Array.isArray(tree) ? tree : [tree]).forEach(walk)
    return seen
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createNoAmountLightningPaymentDetails({
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
  })

  afterEach(() => {
    FEE_TIER_OPTIONS.isOnchain = false
  })

  it("puts the priority and the note above the wallet card on an on-chain send", () => {
    FEE_TIER_OPTIONS.isOnchain = true
    renderScreen()

    expect(fieldOrder()).toEqual(FIELDS)
  })

  it("puts the note above the wallet card where there is no priority to pick", () => {
    renderScreen()

    expect(fieldOrder()).toEqual([
      "note-input",
      "send-wallet-summary",
      "currency-keyboard",
    ])
  })
})

/** Errors sit in a slot under the amount, above the slider: empty by default, one line high,
 *  and the only gap between the two, so a one-line error moves nothing (blink-wip#2354). */
describe("SendBitcoinDetailsScreen error slot", () => {
  type Node = { props?: { testID?: string }; children?: Array<Node | string> | null }

  const ORDER = ["send-hero", "send-extra-info", AMOUNT_SLIDER_TEST_ID, "note-input"]

  /** The amount block and the first field, in the order the screen lays them out. */
  const order = () => {
    const seen: string[] = []
    const walk = (node: Node | string | null | undefined) => {
      if (!node || typeof node === "string") return
      const id = node.props?.testID
      if (id && ORDER.includes(id) && !seen.includes(id)) seen.push(id)
      node.children?.forEach(walk)
    }
    const tree = screen.toJSON() as Node | Node[] | null
    ;(Array.isArray(tree) ? tree : [tree]).forEach(walk)
    return seen
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createNoAmountLightningPaymentDetails({
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
  })

  it("puts the error between the amount and the slider, above the fields", () => {
    renderScreen()

    expect(order()).toEqual(ORDER)
  })

  it("holds one 24-high line flush between the amount and the slider", () => {
    renderScreen()

    /** The nearest native view above a node, past the components that wrap it. */
    const viewAbove = (node: ReactTestInstance | null) => {
      let parent = node?.parent ?? null
      while (parent && (parent.type as string) !== "View") parent = parent.parent
      return parent
    }
    const slot = viewAbove(screen.getByTestId("send-extra-info"))
    const amount = viewAbove(slot)

    expect(StyleSheet.flatten(slot?.props.style)).toMatchObject({ minHeight: 24 })
    expect(StyleSheet.flatten(amount?.props.style).rowGap).toBe(0)
  })
})

/** A tap on the destination copies what the caption reads, as review's tap does: a
 *  username goes with its host, so it pastes as an address (blink-wip#2354). */
describe("SendBitcoinDetailsScreen destination copy", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSendWallets.mockReturnValue(RESTRICTED_WALLETS)
  })

  /** The hero stands in as a bare view; the tap is the one the screen hands it. */
  const tapCaption = () => {
    let hero: ReactTestInstance | null = screen.getByTestId("send-hero")
    while (hero && !hero.props.onCaptionPress) hero = hero.parent
    act(() => hero?.props.onCaptionPress())
  }

  it("copies a username with the instance's host", () => {
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createIntraledgerPaymentDetails({
          handle: "alice",
          recipientWalletId: "recipient-wallet",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
    renderScreen()

    tapCaption()

    expect(CLIPBOARD.copyToClipboard).toHaveBeenCalledWith(
      expect.objectContaining({ content: "alice@blink.sv" }),
    )
  })

  it("copies an invoice whole", () => {
    mockCreatePaymentDetail.mockImplementation(
      ({ convertMoneyAmount, sendingWalletDescriptor }) =>
        createNoAmountLightningPaymentDetails({
          paymentRequest: "lnbc1noamount",
          unitOfAccountAmount: toBtcMoneyAmount(0),
          convertMoneyAmount,
          sendingWalletDescriptor,
        }),
    )
    renderScreen()

    tapCaption()

    expect(CLIPBOARD.copyToClipboard).toHaveBeenCalledWith(
      expect.objectContaining({ content: "lnbc1noamount" }),
    )
  })
})
