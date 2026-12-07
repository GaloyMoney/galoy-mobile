import React from "react"
import { it } from "@jest/globals"
import ReactNativeHapticFeedback from "react-native-haptic-feedback"
import {
  AccessibilityInfo,
  AppState,
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Text,
} from "react-native"
import { LNURLPaySuccessAction, Satoshis } from "lnurl-pay"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react-native"

import { SCRIM_TEST_ID } from "@app/components/bottom-sheet"
import { DisplayCurrency, toBtcMoneyAmount, toUsdMoneyAmount } from "@app/types/amounts"
import { ActiveWalletStatus } from "@app/types/wallet"
import * as InitialAccessibilityFocus from "@app/hooks/use-initial-accessibility-focus"
import { INITIAL_FOCUS_DELAY_MS } from "@app/hooks/use-initial-accessibility-focus"
import { ConvertAmountAdjustment } from "@app/types/payment"
import { PreferredAmountCurrency } from "@app/store/persistent-state/preferred-amount-currency"
import { PayoutSpeed, WalletCurrency } from "@app/graphql/generated"
import { IDEMPOTENCY_KEY_UNAVAILABLE } from "@app/screens/send-bitcoin-screen/use-send-payment"
import { SendAttemptRefusal } from "@app/screens/send-bitcoin-screen/send-attempt"
import { HideAmountContextProvider } from "@app/graphql/hide-amount-context"
import * as PaymentDetails from "@app/screens/send-bitcoin-screen/payment-details/intraledger"
import {
  ConvertMoneyAmount,
  GetFeeParams,
  PaymentDetail,
  SendPaymentMutationParams,
} from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import * as PaymentDetailsLightning from "@app/screens/send-bitcoin-screen/payment-details/lightning"
import * as PriceConversion from "@app/hooks/use-price-conversion"
import * as PaymentDetailsOnchain from "@app/screens/send-bitcoin-screen/payment-details/onchain"
import { createSelfCustodialSparkPaymentDetails } from "@app/self-custodial/payment-details/spark"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { i18nObject } from "@app/i18n/i18n-util"
import SendBitcoinConfirmationScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-confirmation-screen"
import { SendBitcoinConfirmationGated } from "@app/screens/send-bitcoin-screen/send-bitcoin-confirmation-gated"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"
import {
  MAX_SEND_ALL_REQUOTES,
  SendAllErrorCode,
} from "@app/screens/send-bitcoin-screen/send-all-error"
import type { useNonCustodialConversionLimits } from "@app/self-custodial/hooks/use-non-custodial-conversion-limits"
import * as colors from "@app/rne-theme/colors"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { RouteProp } from "@react-navigation/native"
import { light } from "@app/rne-theme/colors"
import { fonts } from "@app/rne-theme/fonts"
import { haptics } from "@app/utils/haptics"
import { INFO_SECTION_OUTLINE_TEST_ID } from "@app/components/card-screen/info-section"
import { FeeTierOption } from "@app/types/fee-tiers"
import {
  SEND_HERO_CAPTION_TEST_ID,
  SEND_HERO_PRIMARY_TEST_ID,
  SEND_HERO_SECONDARY_TEST_ID,
  SendHero,
} from "@app/screens/send-bitcoin-screen/send-hero"
import {
  SENT_HOLD_MS,
  SENT_TIMELINE_MS,
} from "@app/screens/send-bitcoin-screen/review/use-sent-transition"

import { flushEffects } from "../helpers/flush-effects"
import { surfaceColor } from "../helpers/surface-color"
import { waitForStableRender } from "../helpers/wait-for-stable-render"
import { ContextForScreen } from "./helper"

const Intraledger = ({
  route,
}: {
  route: RouteProp<RootStackParamList, "sendBitcoinConfirmation">
}) => <SendBitcoinConfirmationScreen route={route} />

const LightningLnURL = ({
  route,
}: {
  route: RouteProp<RootStackParamList, "sendBitcoinConfirmation">
}) => <SendBitcoinConfirmationScreen route={route} />

const mockUpdatePersistentState = jest.fn()

jest.mock("@app/store/persistent-state", () => ({
  ...jest.requireActual("@app/store/persistent-state"),
  usePersistentStateContext: () => ({
    persistentState: {
      schemaVersion: 12,
      galoyInstance: { id: "Main" },
      galoyAuthToken: "",
    },
    updateState: mockUpdatePersistentState,
    resetState: jest.fn(),
  }),
}))

jest.mock("@app/self-custodial/components/payment-offline-notice", () => ({
  PaymentOfflineNotice: () => {
    const { Text: RnText } = jest.requireActual("react-native")
    return <RnText testID="payment-offline-notice">offline</RnText>
  },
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

/** The currency the sender last swapped the amount-entry keypad to; unset leads with the
 *  display currency. */
const mockPreferredAmountCurrency: { current?: string } = {}

jest.mock("@app/hooks/use-preferred-amount-currency", () => ({
  usePreferredAmountCurrency: () => ({
    preferredAmountCurrency: mockPreferredAmountCurrency.current,
    savePreferredAmountCurrency: jest.fn(),
  }),
}))

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useSendBitcoinConfirmationScreenQuery: jest.fn(() => ({
    data: {
      me: {
        id: "mocked-user-id",
        defaultAccount: {
          id: "mocked-account-id",
          wallets: [
            {
              id: "btc-wallet-id",
              balance: 500000,
              walletCurrency: "BTC",
            },
            {
              id: "usd-wallet-id",
              balance: 10000,
              walletCurrency: "USD",
            },
          ],
        },
      },
    },
  })),
}))

const btcSendingWalletDescriptor = {
  currency: WalletCurrency.Usd,
  id: "testwallet",
}

const convertMoneyAmountMock: ConvertMoneyAmount = (amount, currency) => {
  return {
    amount: amount.amount,
    currency,
    currencyCode: currency === DisplayCurrency ? "NGN" : currency,
  }
}

const testAmount = toUsdMoneyAmount(100)

const defaultParams: PaymentDetails.CreateIntraledgerPaymentDetailsParams<WalletCurrency> =
  {
    handle: "test",
    recipientWalletId: "testid",
    convertMoneyAmount: convertMoneyAmountMock,
    sendingWalletDescriptor: btcSendingWalletDescriptor,
    unitOfAccountAmount: testAmount,
  }

const { createIntraledgerPaymentDetails } = PaymentDetails
const paymentDetail = createIntraledgerPaymentDetails(defaultParams)

const route = {
  key: "sendBitcoinConfirmationScreen",
  name: "sendBitcoinConfirmation",
  params: {
    paymentDetail,
  },
} as const

const successActionMessageMock = {
  tag: "message",
  message: "Thank you for your support.",
  description: null,
  url: null,
  ciphertext: null,
  iv: null,
  decipher: () => null,
}

const lnUrlMock = {
  callback: "https://example.com/lnurl/callback",
  metadata: [["text/plain", "Pay to user@example.com"]],
  min: 1000 as Satoshis,
  max: 1000000 as Satoshis,
  fixed: false,
  metadataHash: "",
  identifier: "user@example.com",
  description: "Payment for services",
  image: "https://example.com/image.png",
  commentAllowed: 0,
  rawData: {},
}

const defaultLightningParams: PaymentDetailsLightning.CreateLnurlPaymentDetailsParams<WalletCurrency> =
  {
    lnurl: "lnurl1dp68gurn8ghj7mr...",
    lnurlParams: lnUrlMock,
    paymentRequest: "lnbc1m1psh8d8zpp5qk3z7t...",
    paymentRequestAmount: {
      currency: "BTC",
      currencyCode: "BTC",
      amount: 10000,
    },
    unitOfAccountAmount: {
      currency: "USD",
      amount: 5.0,
      currencyCode: "USD",
    },
    successAction: successActionMessageMock,
    convertMoneyAmount: convertMoneyAmountMock,
    sendingWalletDescriptor: btcSendingWalletDescriptor,
    isMerchant: false,
  }

/** A custodial LNURL send-all (blink-wip#2048 SA8) of 10,000 sats: no invoice of its own,
 *  since invoice #2 comes with the quote. */
const lnurlSendAllDetail = () =>
  PaymentDetailsLightning.createLnurlPaymentDetails({
    ...defaultLightningParams,
    paymentRequest: undefined,
    paymentRequestAmount: undefined,
    successAction: undefined,
    unitOfAccountAmount: toBtcMoneyAmount(10_000),
    // This file's `btcSendingWalletDescriptor` is a Dollar wallet; send-all is Bitcoin only.
    sendingWalletDescriptor: { currency: WalletCurrency.Btc, id: "btc-wallet-id" },
  }).setAmount?.(toBtcMoneyAmount(10_000), true) as PaymentDetail<WalletCurrency>

const mockRequestInvoice = jest.fn()
jest.mock("lnurl-pay", () => ({
  ...jest.requireActual("lnurl-pay"),
  requestInvoiceWithServiceParams: (...args: unknown[]) => mockRequestInvoice(...args),
}))

const saveLnAddressContactMock = jest.fn(({ isMerchant }) => {
  if (isMerchant) {
    return Promise.resolve({ saved: false })
  }
  return Promise.resolve({ saved: true, handle: "user@example.com" })
})
jest.mock("@app/screens/send-bitcoin-screen/use-save-lnaddress-contact", () => ({
  useSaveLnAddressContact: () => saveLnAddressContactMock,
}))

const sendPaymentMock = jest.fn()
const mockUseSendPayment = jest.fn()
// Spread the real module: the screen also imports IDEMPOTENCY_KEY_UNAVAILABLE from here,
// and a wholesale mock would make that constant undefined, silently disabling the
// comparison the error-mapping test exercises.
jest.mock("@app/screens/send-bitcoin-screen/use-send-payment", () => ({
  ...jest.requireActual("@app/screens/send-bitcoin-screen/use-send-payment"),
  useSendPayment: (...args: unknown[]) => mockUseSendPayment(...args),
}))

const mockToastShow = jest.fn()
jest.mock("@app/utils/toast", () => ({
  toastShow: (...args: unknown[]) => mockToastShow(...args),
}))

const mockUseFee = jest.fn()
jest.mock("@app/screens/send-bitcoin-screen/use-fee", () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockUseFee(...args),
}))

const mockUseSendBalances = jest.fn()
jest.mock("@app/screens/send-bitcoin-screen/hooks/use-send-wallets", () => ({
  ...jest.requireActual("@app/screens/send-bitcoin-screen/hooks/use-send-wallets"),
  useSendBalances: () => mockUseSendBalances(),
}))

type ConversionLimitsResult = ReturnType<typeof useNonCustodialConversionLimits>

const defaultConversionLimits: ConversionLimitsResult = {
  limits: { minFromAmount: 800, minToAmount: null },
  loading: false,
  error: null,
}
const mockUseNonCustodialConversionLimits = jest.fn(
  (): ConversionLimitsResult => defaultConversionLimits,
)
jest.mock("@app/self-custodial/hooks/use-non-custodial-conversion-limits", () => ({
  useNonCustodialConversionLimits: () =>
    mockUseNonCustodialConversionLimits() ?? defaultConversionLimits,
}))

const useActiveWalletMock = jest.fn(() => ({
  isSelfCustodial: false,
  isReady: true,
  needsBackendAuth: false,
  wallets: [],
  status: "ready",
  accountType: "Custodial",
}))
jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => useActiveWalletMock(),
}))

type BeforeRemoveListener = (event: {
  data: { action: { type: string } }
  preventDefault: () => void
}) => void

const navigationDispatchMock = jest.fn()

/** Sent measures the screen before it plays, and jest's native views never answer a
 *  measurement on their own. Answering them lets Sent play, so the test can open the
 *  receipt the way a sender does instead of waiting out the hold. */
const answerMeasurements = () =>
  screen.UNSAFE_root.findAll((node) =>
    jest.isMockFunction(node.instance?.measureInWindow),
  ).forEach((node) =>
    node.instance.measureInWindow.mockImplementation(
      (callback: (x: number, y: number, width: number, height: number) => void) =>
        callback(0, 0, 360, 780),
    ),
  )

/** Receipt and Close sit over the slot the slider left. They take presses and focus
 *  only once they start to fade in, not while still invisible. */
const sentActions = () =>
  screen.getByTestId("sent-actions", { includeHiddenElements: true })

const waitForSentActions = () =>
  waitFor(() => {
    expect(sentActions().props.pointerEvents).toBe("auto")
  })

const pressSentAction = async (label: string) => {
  await waitForSentActions()
  await act(async () => {
    fireEvent.press(screen.getByText(label))
  })
}

/** Sent plays only while the app is in front, and React Native's jest mock never reports
 *  "active", so the sender is put in front of review for the slide and the tap. */
const slideAndOpenReceipt = async () => {
  const appState = AppState as { currentState: unknown }
  const previousState = appState.currentState
  appState.currentState = "active"
  try {
    answerMeasurements()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    await pressSentAction(i18nObject("en").SendBitcoinConfirmationScreen.receipt())
  } finally {
    appState.currentState = previousState
  }
}

/** The screen's text in render order. `JSON.stringify` can't be used on the tree: review
 *  hands a view a `forwardedRef` prop, and the instance it points at refers back up the
 *  tree. */
const renderedTexts = (): string[] => {
  const texts: string[] = []
  const walk = (node: unknown): void => {
    if (node === null || node === undefined) return
    if (typeof node === "string") {
      texts.push(node)
      return
    }
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    walk((node as { children?: unknown }).children)
  }
  walk(screen.toJSON())
  return texts
}

const textPosition = (prefix: string) =>
  renderedTexts().findIndex((text) => text.startsWith(prefix))
const navigationGoBackMock = jest.fn()
const mockNavigate = jest.fn()
const navigationPopToTopMock = jest.fn()
const navigationSetOptionsMock = jest.fn()
const mockBeforeRemoveListeners: BeforeRemoveListener[] = []
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    dispatch: navigationDispatchMock,
    navigate: (...args: unknown[]) => mockNavigate(...args),
    goBack: navigationGoBackMock,
    popToTop: navigationPopToTopMock,
    setOptions: navigationSetOptionsMock,
    isFocused: () => true,
    addListener: (event: string, listener: BeforeRemoveListener) => {
      if (event !== "beforeRemove") return () => undefined
      mockBeforeRemoveListeners.push(listener)
      return () =>
        mockBeforeRemoveListeners.splice(mockBeforeRemoveListeners.indexOf(listener), 1)
    },
  }),
  useFocusEffect: (callback: () => undefined | (() => void)) => {
    const { useEffect } = jest.requireActual("react")
    useEffect(callback, [callback])
  },
}))

// The placeholder renders bare Views without a testID; stub it so the specs
// can query for it. hideAmount defaults to false, so the other specs in this
// file never render it.
jest.mock("@app/components/hidden-balance-placeholder/hidden-balance-placeholder", () => {
  const { View } = jest.requireActual("react-native")
  const MockHiddenBalancePlaceholder = () => <View testID="hidden-balance-placeholder" />
  return { HiddenBalancePlaceholder: MockHiddenBalancePlaceholder }
})

let mockIsSmallDevice = false
jest.mock("@app/hooks/use-is-small-device", () => ({
  useIsSmallDevice: () => mockIsSmallDevice,
}))

const copyToClipboardMock = jest.fn()
jest.mock("@app/hooks/use-clipboard", () => ({
  useClipboard: () => ({ copyToClipboard: copyToClipboardMock }),
}))

const mockSliderProps = jest.fn()
jest.mock("@app/components/atomic/galoy-slider-button/galoy-slider-button", () => {
  type Props = {
    onSwipe: () => void
    testID?: string
    initialText?: string
    disabledText?: string
    disabled?: boolean
    handleRef?: React.Ref<React.ElementRef<typeof TouchableOpacity>>
  }

  /**
   * `disabled` is wired to the prop as well as to accessibilityState: without it a press
   * still fires onSwipe, so a regression that disabled the slider outright would slip
   * past every case that swipes and only be caught by the ones that read the state.
   */
  const MockGaloySliderButton = (props: Props) => {
    mockSliderProps(props)
    const {
      onSwipe,
      testID = "slider",
      initialText = "Slide",
      disabledText,
      disabled = false,
      handleRef,
    } = props
    return (
      <TouchableOpacity
        ref={handleRef}
        testID={testID}
        onPress={onSwipe}
        disabled={disabled}
        accessibilityState={{ disabled }}
      >
        <Text>{disabled ? disabledText ?? initialText : initialText}</Text>
      </TouchableOpacity>
    )
  }

  return { __esModule: true, default: MockGaloySliderButton }
})

const lastSliderProps = () => mockSliderProps.mock.calls.at(-1)?.[0]

/**
 * Every describe in this file renders the screen, so the mocks that render reads are
 * defaulted here rather than inside the one describe that happens to run first. Left
 * there, the later describes only worked because the first one's values leaked into
 * them: none of them could be run on its own, and a case that re-pointed a mock changed
 * what its neighbours saw.
 */
beforeEach(() => {
  jest.clearAllMocks()
  loadLocale("en")

  mockUseNonCustodialConversionLimits.mockReturnValue(defaultConversionLimits)
  useActiveWalletMock.mockReturnValue({
    isSelfCustodial: false,
    isReady: true,
    needsBackendAuth: false,
    wallets: [],
    status: "ready",
    accountType: "Custodial",
  })
  mockUseSendPayment.mockReturnValue({
    loading: false,
    hasAttemptedSend: false,
    sendPayment: sendPaymentMock,
  })
  mockUseFee.mockReturnValue({
    status: "set",
    amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
  })
  mockUseSendBalances.mockReturnValue({
    btcWallet: {
      id: "btc-wallet-id",
      balance: 500000,
      walletCurrency: WalletCurrency.Btc,
    },
    usdWallet: {
      id: "usd-wallet-id",
      balance: 10000,
      walletCurrency: WalletCurrency.Usd,
    },
  })
})

/**
 * A settled fee reads like "₦0 ($0.00)", and both halves of that shape are load-bearing.
 * The ₦ symbol arrives with the currency list; the whole-number NGN amount arrives only
 * once the realtime price has, because until then useDisplayCurrency assumes the minor
 * unit is significant and prints "₦0.00" instead. The dust check reads that same price,
 * so matching this is what proves its verdict is final rather than still `pending`.
 */
const settledFeeMatcher = /₦[\d,]+ \(/

/**
 * Scoped by label rather than read off `.children`, so the assertion survives the fee
 * cell gaining a nested element such as the max-fee marker.
 */
const feeRow = () => within(screen.getByTestId("Successful Fee"))

/**
 * waitFor's own default is 1s, well under the 20s testTimeout this repo raised for
 * CPU-starved runners (issue #3815). Left at the default, a slow runner would fail
 * inside the helper rather than at the assertion the case is actually about.
 */
const SETTLE_TIMEOUT_MS = 10_000

/**
 * Render and wait until the display-currency conversion has landed.
 *
 * That conversion is the screen's last async read: until it arrives the fee cell shows a
 * sync-issue notice rather than an amount, and the dust check reports `pending`. Waiting
 * on the converted fee is therefore the one signal that every row has settled, which is
 * what lets a case assert an absence ("no warning", "no second placeholder") and have it
 * mean "never" rather than "not yet".
 */
const renderSettled = async (ui: React.ReactElement): Promise<void> => {
  render(ui)

  await waitFor(
    () => {
      expect(feeRow().getByText(settledFeeMatcher)).toBeTruthy()
    },
    { timeout: SETTLE_TIMEOUT_MS },
  )
}

const ERROR_SHEET_TEST_ID = "review-error-msg-bottom-sheet"

/** The error message sheet on review, or null while it is closed. */
const errorSheet = () => screen.queryByTestId(ERROR_SHEET_TEST_ID)

/** A failure shows twice while its sheet is open: inline under Details, and in the sheet
 *  on top of it (ruling 2026-09-17). */
const expectInlineAndInSheet = (text: string | RegExp) => {
  expect(screen.getAllByText(text)).toHaveLength(2)
  expect(within(screen.getByTestId(ERROR_SHEET_TEST_ID)).getByText(text)).toBeTruthy()
}

/** "Change amount" pops back to amount entry with a fresh `resetAmountAt`, never `goBack`. */
const expectChangeAmountDispatched = () => {
  expect(navigationDispatchMock).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "POP_TO",
      payload: expect.objectContaining({
        name: "sendBitcoinDetails",
        params: { resetAmountAt: expect.any(Number) },
      }),
    }),
  )
  expect(navigationGoBackMock).not.toHaveBeenCalled()
}

describe("SendBitcoinConfirmationScreen", () => {
  let LL: ReturnType<typeof i18nObject>

  beforeEach(() => {
    LL = i18nObject("en")
  })

  it("Send Screen Confirmation - Intraledger Payment", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    expect(feeRow().getByText("₦0 ($0.00)")).toBeTruthy()
  })

  it("paints the review fields static", async () => {
    const note = "Dinner split"
    const routeWithNote = {
      ...route,
      params: {
        paymentDetail: createIntraledgerPaymentDetails({
          ...defaultParams,
          senderSpecifiedMemo: note,
        }),
      },
    } as const

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={routeWithNote} />
      </ContextForScreen>,
    )

    // One value per card, so dropping the static style from any one of them fails here:
    // the file-level guard only counts the style, not the cards that use it.
    const from = screen.getByTestId(`${WalletCurrency.Usd} Wallet Balance`)
    const fee = screen.getByTestId("Successful Fee")
    for (const value of [from, screen.getByText(note), fee]) {
      expect(surfaceColor(value)).toBe(light.surfaceStatic)
    }
  })

  /** As on amount entry: no Destination field, the destination is the hero's caption,
   *  and a tap on it copies it (blink-wip#2354). */
  it("reads the destination in the hero and copies it on a tap", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    const caption = screen.getByTestId(SEND_HERO_CAPTION_TEST_ID)
    expect(caption.props.children).toBe("test@blink.sv")
    expect(screen.queryByText(LL.SendBitcoinConfirmationScreen.sending())).toBeNull()
    expect(
      screen.queryByText(LL.SendBitcoinScreen.destination(), { exact: false }),
    ).toBeNull()

    copyToClipboardMock.mockClear()
    fireEvent.press(caption)

    expect(copyToClipboardMock).toHaveBeenCalledWith({
      content: "test@blink.sv",
      message: LL.SendBitcoinConfirmationScreen.copiedDestination(),
    })
  })

  /** The type the Destination field carried in its title moves into the details card,
   *  between Fee and Note. */
  it("shows the payment type as a row of the details card", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    const labels = screen
      .getAllByText(
        new RegExp(
          `^(${LL.SendBitcoinConfirmationScreen.feeLabel()}|${LL.common.type()})$`,
        ),
      )
      .map((label) => label.props.children)
    expect(labels).toEqual([
      LL.SendBitcoinConfirmationScreen.feeLabel(),
      LL.common.type(),
    ])
    expect(screen.getByText(LL.common.intraledger())).toBeTruthy()
  })

  /** The card's labels read as captions, regular in textSecondary, and its values stay
   *  bold in the text colour (blink-wip#2354). */
  it("draws the details card's labels regular in textSecondary", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    for (const label of [LL.SendBitcoinConfirmationScreen.feeLabel(), LL.common.type()]) {
      expect(StyleSheet.flatten(screen.getByText(label).props.style)).toEqual(
        expect.objectContaining({ fontFamily: fonts.regular, color: light.grey1 }),
      )
    }
    expect(
      StyleSheet.flatten(screen.getByText(LL.common.intraledger()).props.style),
    ).toEqual(expect.objectContaining({ fontFamily: fonts.bold, color: light.black }))
  })

  it("Send Screen Confirmation - Lightning lnurl Payment", async () => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)

    const route = {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: {
        paymentDetail: paymentDetailLightning,
      },
    } as const

    const lnurl = "lnurl1dp68gurn8ghj7mr..."

    await renderSettled(
      <ContextForScreen>
        <LightningLnURL route={route} />
      </ContextForScreen>,
    )

    expect(screen.getByText(lnurl)).toBeTruthy()
    expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("₦100")
    expect(screen.getByTestId("slider")).toBeTruthy()
    expect(screen.getByText(LL.SendBitcoinConfirmationScreen.slideToSend())).toBeTruthy()
  })

  it("Calls saveLnAddressContact when LNURL payment is SUCCESS", async () => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)
    const routeLnurl = {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: paymentDetailLightning },
    } as const

    sendPaymentMock.mockResolvedValueOnce({
      status: "SUCCESS",
      extraInfo: { preimage: "preimagetest" },
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={routeLnurl} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(sendPaymentMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: defaultLightningParams.lnurl,
      isMerchant: false,
    })
  })

  it("Call saveLnAddressContact when LNURL payment is PENDING", async () => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)
    const routeLnurl = {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: paymentDetailLightning },
    } as const

    sendPaymentMock.mockResolvedValueOnce({
      status: "PENDING",
      extraInfo: {},
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={routeLnurl} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(sendPaymentMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: defaultLightningParams.lnurl,
      isMerchant: false,
    })
  })

  describe("a pending payment", () => {
    const sendPending = async () => {
      const { createLnurlPaymentDetails } = PaymentDetailsLightning
      sendPaymentMock.mockResolvedValueOnce({ status: "PENDING", extraInfo: {} })

      render(
        <ContextForScreen>
          <LightningLnURL
            route={{
              key: "sendBitcoinConfirmationScreen",
              name: "sendBitcoinConfirmation",
              params: {
                paymentDetail: createLnurlPaymentDetails(defaultLightningParams),
              },
            }}
          />
        </ContextForScreen>,
      )

      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })
    }

    beforeEach(() => {
      ;(ReactNativeHapticFeedback.trigger as jest.Mock).mockClear()
      navigationDispatchMock.mockClear()
    })

    it("plays no success haptic, since it may still fail", async () => {
      await sendPending()

      expect(ReactNativeHapticFeedback.trigger).not.toHaveBeenCalledWith(
        "notificationSuccess",
        expect.anything(),
      )
      expect(navigationDispatchMock).toHaveBeenCalled()
    })

    const resetRoutes = () => {
      const reducer = navigationDispatchMock.mock.calls
        .map(([action]) => action)
        .find((action) => typeof action === "function")
      if (!reducer) throw new Error("no reset was dispatched")
      return (
        reducer({ key: "root", index: 2, routes: [] }) as {
          payload: { routes: Array<{ name: string; params?: unknown }> }
        }
      ).payload.routes
    }

    it("goes straight to the pending screen over Home, with no Sent and no receipt", async () => {
      await sendPending()

      expect(
        screen.queryByText(i18nObject("en").SendBitcoinConfirmationScreen.receipt()),
      ).toBeNull()
      expect(screen.getByTestId(SEND_HERO_CAPTION_TEST_ID).props.children).toBe(
        PaymentDetailsLightning.createLnurlPaymentDetails(defaultLightningParams)
          .destination,
      )
      expect(navigationDispatchMock).toHaveBeenCalledTimes(1)
      expect(resetRoutes().map(({ name }) => name)).toEqual([
        "Primary",
        "sendBitcoinPending",
      ])
      expect(resetRoutes()[1].params).toMatchObject({
        paymentType: "lnurl",
        receipt: { status: "PENDING", paymentType: "lnurl" },
      })
    })

    /** An earlier attempt of the same on-chain send that a retry finds unconfirmed comes
     *  back PENDING with no estimate: it gets the pending screen, told the rail. */
    it("tells the pending screen an on-chain send found unconfirmed is on-chain", async () => {
      sendPaymentMock.mockResolvedValueOnce({ status: "PENDING" })

      render(
        <ContextForScreen>
          <LightningLnURL
            route={{
              key: "sendBitcoinConfirmationScreen",
              name: "sendBitcoinConfirmation",
              params: {
                paymentDetail:
                  PaymentDetailsOnchain.createAmountOnchainPaymentDetails<WalletCurrency>(
                    {
                      address:
                        "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297",
                      destinationSpecifiedAmount: toBtcMoneyAmount(10000),
                      convertMoneyAmount: convertMoneyAmountMock,
                      sendingWalletDescriptor: btcSendingWalletDescriptor,
                    },
                  ),
              },
            }}
          />
        </ContextForScreen>,
      )

      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })

      const routes = resetRoutes()
      expect(routes.map(({ name }) => name)).toEqual(["Primary", "sendBitcoinPending"])
      expect(routes[1].params).toMatchObject({ paymentType: "onchain" })
      // An on-chain send is not followed: only a send to an invoice is.
      expect(routes[1].params).not.toHaveProperty("watch.paymentRequest")
    })

    it("keeps the receipt's mempool countdown for a send queued for the mempool", async () => {
      const { createLnurlPaymentDetails } = PaymentDetailsLightning
      sendPaymentMock.mockResolvedValueOnce({
        status: "PENDING",
        extraInfo: { arrivalAtMempoolEstimate: 1_700_000_000 },
      })

      render(
        <ContextForScreen>
          <LightningLnURL
            route={{
              key: "sendBitcoinConfirmationScreen",
              name: "sendBitcoinConfirmation",
              params: {
                paymentDetail: createLnurlPaymentDetails(defaultLightningParams),
              },
            }}
          />
        </ContextForScreen>,
      )

      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })

      const routes = resetRoutes()
      expect(routes.map(({ name }) => name)).toEqual(["Primary", "sendBitcoinCompleted"])
      expect(routes[1].params).toMatchObject({
        status: "PENDING",
        arrivalAtMempoolEstimate: 1_700_000_000,
      })
    })

    it("still reaches its outcome when saving the contact fails", async () => {
      saveLnAddressContactMock.mockRejectedValueOnce(new Error("contact boom"))

      await sendPending()

      expect(sendPaymentMock).toHaveBeenCalledTimes(1)
      expect(navigationDispatchMock).toHaveBeenCalled()
      expect(screen.queryByText("contact boom")).toBeNull()
    })
  })

  it("Calls saveLnAddressContact when the active wallet is self-custodial (hook routes internally)", async () => {
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: true,
      isReady: true,
      needsBackendAuth: false,
      wallets: [],
      status: "ready",
      accountType: "SelfCustodial",
    })

    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)
    const routeLnurl = {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: paymentDetailLightning },
    } as const

    sendPaymentMock.mockResolvedValueOnce({
      status: "SUCCESS",
      extraInfo: { preimage: "preimagetest" },
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={routeLnurl} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(sendPaymentMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: defaultLightningParams.lnurl,
      isMerchant: false,
    })
  })

  it("Does not call saveLnAddressContact when LNURL payment is to a merchant", async () => {
    const merchantParams = {
      ...defaultLightningParams,
      isMerchant: true,
    }

    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    const paymentDetailMerchant = createLnurlPaymentDetails(merchantParams)
    const routeMerchant = {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: paymentDetailMerchant },
    } as const

    sendPaymentMock.mockResolvedValueOnce({
      status: "SUCCESS",
      extraInfo: { preimage: "preimagetest" },
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={routeMerchant} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(sendPaymentMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: merchantParams.lnurl,
      isMerchant: true,
    })
  })

  describe("successAction precedence on completion-screen navigation", () => {
    const findCompletedRouteParams = () => {
      const reducerCalls = navigationDispatchMock.mock.calls
        .map(([reducer]) => reducer)
        .filter(
          (reducer): reducer is (state: unknown) => unknown =>
            typeof reducer === "function",
        )
      for (const reducer of reducerCalls) {
        const action = reducer({ index: 0, routes: [] }) as {
          payload?: { routes?: Array<{ name: string; params?: unknown }> }
          routes?: Array<{ name: string; params?: unknown }>
        }
        const routes = action.payload?.routes ?? action.routes ?? []
        const completed = routes.find((r) => r.name === "sendBitcoinCompleted")
        if (completed)
          return completed.params as {
            successAction?: unknown
            note?: unknown
            destination?: unknown
            paymentType?: unknown
          }
      }
      throw new Error("sendBitcoinCompleted route was not dispatched")
    }

    it("forwards extraInfo.successAction to the completed screen when present", async () => {
      const extraInfoSuccessAction = {
        tag: "message",
        message: "extra-info wins",
        description: null,
        url: null,
        ciphertext: null,
        iv: null,
        decipher: () => null,
      }
      const { createLnurlPaymentDetails } = PaymentDetailsLightning
      const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)
      const routeLnurl = {
        key: "sendBitcoinConfirmationScreen",
        name: "sendBitcoinConfirmation",
        params: { paymentDetail: paymentDetailLightning },
      } as const

      sendPaymentMock.mockResolvedValueOnce({
        status: "SUCCESS",
        extraInfo: { preimage: "p", successAction: extraInfoSuccessAction },
      })

      render(
        <ContextForScreen>
          <LightningLnURL route={routeLnurl} />
        </ContextForScreen>,
      )

      await slideAndOpenReceipt()

      const params = findCompletedRouteParams()
      expect(params.successAction).toEqual(extraInfoSuccessAction)
    })

    it("falls back to paymentDetail.successAction when extraInfo.successAction is undefined", async () => {
      const { createLnurlPaymentDetails } = PaymentDetailsLightning
      const paymentDetailLightning = createLnurlPaymentDetails(defaultLightningParams)
      const routeLnurl = {
        key: "sendBitcoinConfirmationScreen",
        name: "sendBitcoinConfirmation",
        params: { paymentDetail: paymentDetailLightning },
      } as const

      sendPaymentMock.mockResolvedValueOnce({
        status: "SUCCESS",
        extraInfo: { preimage: "p" },
      })

      render(
        <ContextForScreen>
          <LightningLnURL route={routeLnurl} />
        </ContextForScreen>,
      )

      await slideAndOpenReceipt()

      const params = findCompletedRouteParams()
      expect(params.successAction).toEqual(successActionMessageMock)
    })

    it("forwards the payment memo as the note to the completed screen", async () => {
      const memo = "Dinner split with Alice"
      const { createLnurlPaymentDetails } = PaymentDetailsLightning
      const paymentDetailWithMemo = {
        ...createLnurlPaymentDetails(defaultLightningParams),
        memo,
      }
      const routeWithMemo = {
        key: "sendBitcoinConfirmationScreen",
        name: "sendBitcoinConfirmation",
        params: { paymentDetail: paymentDetailWithMemo },
      } as const

      sendPaymentMock.mockResolvedValueOnce({
        status: "SUCCESS",
        extraInfo: { preimage: "p" },
      })

      render(
        <ContextForScreen>
          <LightningLnURL route={routeWithMemo} />
        </ContextForScreen>,
      )

      await slideAndOpenReceipt()

      const params = findCompletedRouteParams()
      expect(params.note).toBe(memo)
    })

    // The receipt decides how to print a recipient (receipt-destination.ts), so every
    // rail hands it the destination untouched.
    it.each([
      {
        rail: "an on-chain",
        build: () =>
          PaymentDetailsOnchain.createAmountOnchainPaymentDetails<WalletCurrency>({
            address: "bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297",
            destinationSpecifiedAmount: toBtcMoneyAmount(10000),
            convertMoneyAmount: convertMoneyAmountMock,
            sendingWalletDescriptor: btcSendingWalletDescriptor,
          }),
      },
      {
        rail: "an LNURL",
        build: () =>
          PaymentDetailsLightning.createLnurlPaymentDetails({
            ...defaultLightningParams,
            lnurl:
              "LNURL1DP68GURN8GHJ7CN5VDCXZ7FWV4UXZMTSD3JJUCM0D5H5Y4ZR9A25JNZW24FYCTMSV9UJ76F0XAYXKVJ3D5U4SCF52F6YCAELVD6HYUN9DE3HJ0242DZZVCTDDA6KUAPAX5S4RG46",
          }),
      },
      {
        rail: "a Spark",
        build: () =>
          createSelfCustodialSparkPaymentDetails<WalletCurrency>({
            sdk: {} as never,
            address: `sp1${"pgss9qzk8dxs7ehvlwrjr3qyrmsy".repeat(3)}`,
            unitOfAccountAmount: toBtcMoneyAmount(1000),
            convertMoneyAmount: convertMoneyAmountMock,
            sendingWalletDescriptor: btcSendingWalletDescriptor,
          }),
      },
      {
        rail: "a Lightning invoice",
        build: () =>
          PaymentDetailsLightning.createAmountLightningPaymentDetails<WalletCurrency>({
            paymentRequest: `lnbc10u1p${"5qk3z7tpp5qk3z7t".repeat(5)}`,
            paymentRequestAmount: toBtcMoneyAmount(1000),
            convertMoneyAmount: convertMoneyAmountMock,
            sendingWalletDescriptor: btcSendingWalletDescriptor,
          }),
      },
    ])("passes $rail recipient to the receipt untouched", async ({ build }) => {
      const paymentDetail = build()
      const route = {
        key: "sendBitcoinConfirmationScreen",
        name: "sendBitcoinConfirmation",
        params: { paymentDetail },
      } as const

      sendPaymentMock.mockResolvedValueOnce({
        status: "SUCCESS",
        extraInfo: { preimage: "p" },
      })

      render(
        <ContextForScreen>
          <SendBitcoinConfirmationScreen route={route} />
        </ContextForScreen>,
      )

      await slideAndOpenReceipt()

      const params = findCompletedRouteParams()
      expect(params.destination).toBe(paymentDetail.destination)
      expect(params.paymentType).toBe(paymentDetail.paymentType)
    })
  })
})

// 1 BTC at $20,000 → 50 sats per USD cent.
const SATS_PER_USD_CENT = 50

const usdBtcConvert: ConvertMoneyAmount = (amount, currency) => {
  if (amount.currency === currency) {
    return { amount: amount.amount, currency, currencyCode: currency }
  }
  if (amount.currency === WalletCurrency.Btc && currency === WalletCurrency.Usd) {
    return {
      amount: Math.floor(amount.amount / SATS_PER_USD_CENT),
      currency,
      currencyCode: currency,
    }
  }
  if (amount.currency === WalletCurrency.Usd && currency === WalletCurrency.Btc) {
    return {
      amount: amount.amount * SATS_PER_USD_CENT,
      currency,
      currencyCode: currency,
    }
  }
  return {
    amount: amount.amount,
    currency,
    currencyCode: currency === DisplayCurrency ? "NGN" : (currency as string),
  }
}

const buildUsdSettlementRoute = (
  unitOfAccountUsdCents: number,
  overrides?: { isSendingMax?: boolean; isFeeIncluded?: boolean },
) => {
  const usdDescriptor = { currency: WalletCurrency.Usd, id: "usd-wallet-id" } as const
  const params: PaymentDetails.CreateIntraledgerPaymentDetailsParams<WalletCurrency> = {
    handle: "test",
    recipientWalletId: "testid",
    convertMoneyAmount: usdBtcConvert,
    sendingWalletDescriptor: usdDescriptor,
    unitOfAccountAmount: toUsdMoneyAmount(unitOfAccountUsdCents),
  }
  const detail = PaymentDetails.createIntraledgerPaymentDetails(params)
  const merged = overrides ? { ...detail, ...overrides } : detail
  return {
    key: "sendBitcoinConfirmationScreen",
    name: "sendBitcoinConfirmation",
    params: { paymentDetail: merged },
  } as const
}

const buildBtcSettlementRoute = (unitOfAccountSats: number) => {
  const btcDescriptor = { currency: WalletCurrency.Btc, id: "btc-wallet-id" } as const
  const params: PaymentDetails.CreateIntraledgerPaymentDetailsParams<WalletCurrency> = {
    handle: "test",
    recipientWalletId: "testid",
    convertMoneyAmount: usdBtcConvert,
    sendingWalletDescriptor: btcDescriptor,
    unitOfAccountAmount: toBtcMoneyAmount(unitOfAccountSats),
  }
  return {
    key: "sendBitcoinConfirmationScreen",
    name: "sendBitcoinConfirmation",
    params: { paymentDetail: PaymentDetails.createIntraledgerPaymentDetails(params) },
  } as const
}

describe("SendBitcoinConfirmationScreen — screen reader focus on open", () => {
  // react-native's jest mocks: no screen reader by default, and no focus sent.
  const isScreenReaderEnabled = jest.mocked(AccessibilityInfo.isScreenReaderEnabled)
  const sendAccessibilityEvent = jest.mocked(AccessibilityInfo.sendAccessibilityEvent)

  afterEach(() => {
    isScreenReaderEnabled.mockResolvedValue(false)
  })

  it("lands on the slide-to-send handle, the step review leads to", async () => {
    isScreenReaderEnabled.mockResolvedValue(true)
    sendAccessibilityEvent.mockClear()

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, INITIAL_FOCUS_DELAY_MS + 50)
        }),
    )

    const focused = sendAccessibilityEvent.mock.calls.map(
      ([node, event]) =>
        event === "focus" &&
        (node as unknown as { props: { testID?: string } }).props.testID,
    )
    expect(focused).toEqual(["slider"])
  })
})

describe("SendBitcoinConfirmationScreen — fee-currency conversion", () => {
  beforeEach(() => {
    // Balance: $10.00 = 1000 cents.
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 0,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  it("USD($9.99) settlement + BTC(50 sats) fee at $10.00 balance — does not show amountExceed", async () => {
    // 50 sats / 50 = 1 cent. Total = 999 + 1 = 1000 ≤ 1000 (balance) → valid.
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 50, currency: WalletCurrency.Btc, currencyCode: "BTC" },
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(999)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(/exceeds your balance/i)).toBeNull()
  })

  it("USD($9.99) settlement + BTC(500 sats) fee at $10.00 balance — renders amountExceed", async () => {
    // 500 sats / 50 = 10 cents. Total = 999 + 10 = 1009 > 1000 (balance) → invalid.
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 500, currency: WalletCurrency.Btc, currencyCode: "BTC" },
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(999)} />
      </ContextForScreen>,
    )

    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 10)
        }),
    )

    expectInlineAndInSheet(/exceeds your balance/i)
  })
})

describe("SendBitcoinConfirmationScreen — USD remainder sweep warning", () => {
  const usdRemainderSweepMatcher = /will be converted to Bitcoin\. USD minimum:/i

  beforeEach(() => {
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 0,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  it("renders the warning when fee quote reports IncreasedToAvoidDust and user is not draining balance", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    await flushEffects()

    expectInlineAndInSheet(usdRemainderSweepMatcher)
  })

  it("does NOT render the warning when there is no amountAdjustment in the fee quote", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(usdRemainderSweepMatcher)).toBeNull()
  })

  it("does NOT render the warning when the user is already draining the full USD balance", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(1000)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(usdRemainderSweepMatcher)).toBeNull()
  })

  it("does NOT render the warning for FlooredToMin (benign SDK floor)", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.FlooredToMin,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(usdRemainderSweepMatcher)).toBeNull()
  })

  it("does NOT render the warning for a BTC source wallet even when the fee quote reports IncreasedToAvoidDust (false-positive guard)", async () => {
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 1_000_000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Btc, currencyCode: "BTC" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildBtcSettlementRoute(200)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(usdRemainderSweepMatcher)).toBeNull()
  })

  it("disables the slider until the dust check resolves, so the user cannot sweep unwarned", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })

    render(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    /**
     * Read before settling on purpose: the price conversion the dust check needs has not
     * landed yet, so the warning cannot be computed and the screen has to fail closed
     * rather than offer a swipe it is unable to warn about. The second read proves the
     * gate is that pending state and not a permanent condition of this input.
     */
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)

    // The banner and the R5 notice sheet both carry the text.
    await waitFor(
      () => {
        expect(screen.getAllByText(usdRemainderSweepMatcher).length).toBeGreaterThan(0)
      },
      { timeout: SETTLE_TIMEOUT_MS },
    )

    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
  })

  it("keeps the slider disabled when the conversion limits cannot be read, rather than sending unwarned", async () => {
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: null,
      loading: false,
      error: new Error("conversion limits unavailable"),
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(usdRemainderSweepMatcher)).toBeNull()
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })
})

describe("SendBitcoinConfirmationScreen — skipBalanceCheck matrix", () => {
  beforeEach(() => {
    // Settlement $11.00 (1100 cents) is always over the $10.00 (1000 cents) balance.
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 0,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
  })

  it("(isSendingMax=false, hasAttemptedSend=false) over balance — slider disabled + amountExceed shown", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(1100)} />
      </ContextForScreen>,
    )

    await act(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 10)
        }),
    )

    expectInlineAndInSheet(/exceeds your balance/i)
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })

  it("(isSendingMax=true, hasAttemptedSend=false) over balance — slider enabled + no error", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(1100, { isSendingMax: true })} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(/exceeds your balance/i)).toBeNull()
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
  })

  it("(isSendingMax=true, fee taken out) over balance — still checked, since the balance may have dropped", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger
          route={buildUsdSettlementRoute(1100, {
            isSendingMax: true,
            isFeeIncluded: true,
          })}
        />
      </ContextForScreen>,
    )

    expectInlineAndInSheet(/exceeds your balance/i)
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })

  /** blink-wip#2048 SA8: core sends a custodial Lightning send-all only when the balance is
   *  the quote's amount plus fee, so a balance that dropped since the slide is its call. */
  it("(custodial Lightning send-all) under the slide's balance — no error, core checks the quote", async () => {
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 6_000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: { id: "usd-wallet-id", balance: 0, walletCurrency: WalletCurrency.Usd },
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: toBtcMoneyAmount(80),
      quotedAmount: toBtcMoneyAmount(5_920),
    })
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })

    await renderSettled(
      <ContextForScreen>
        <LightningLnURL
          route={{
            key: "sendBitcoinConfirmationScreen",
            name: "sendBitcoinConfirmation",
            params: { paymentDetail: lnurlSendAllDetail() },
          }}
        />
      </ContextForScreen>,
    )

    expect(screen.queryByText(/exceeds your balance/i)).toBeNull()
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
    // Review reads what goes out off the quote (5,920 sats, ₦59.20 here), not the balance
    // the slider read less the fee (9,920 sats).
    expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("₦59")
  })

  it("(isSendingMax=false, hasAttemptedSend=true) over balance — no error, and a retry is still offered", async () => {
    // hasAttemptedSend is sticky: it suppresses the balance check because the backend may
    // already have debited the wallet. It no longer gates the slider — whether another
    // attempt is allowed is expressed solely by sendPayment, so an ambiguous failure can
    // be retried under the same idempotency key.
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: true,
      sendPayment: sendPaymentMock,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(1100)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(/exceeds your balance/i)).toBeNull()
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
  })

  it("(hasAttemptedSend=true, sendPayment withheld) over balance — slider disabled + no error", async () => {
    // The hook withholds sendPayment while a send is in flight or terminally settled.
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: true,
      sendPayment: undefined,
    })

    await renderSettled(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(1100)} />
      </ContextForScreen>,
    )

    expect(screen.queryByText(/exceeds your balance/i)).toBeNull()
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })

  it("disables the slider when the fee quote errors so the user cannot sweep unwarned (C1)", async () => {
    mockUseFee.mockReturnValue({ status: "error" })

    const view = render(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    await waitForStableRender(view)

    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })

  it("disables the slider while the fee quote is loading", async () => {
    mockUseFee.mockReturnValue({ status: "loading" })

    const view = render(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    await waitForStableRender(view)

    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(true)
  })

  it("keeps the slider enabled on a fee error that still carries an amount (max-fee fallback, #559)", async () => {
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseFee.mockReturnValue({
      status: "error",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })

    const view = render(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )

    await waitForStableRender(view)

    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
  })
})

// A failed self-custodial quote used to render only the generic "Unable to calculate fee"
// with the slider disabled, naming no cause. The classified SDK code now picks the message.
describe("SendBitcoinConfirmationScreen — fee error messages", () => {
  const genericFeeError = /Unable to calculate fee/i
  const insufficientFunds = /Not enough funds to cover the amount and network fees/i

  /** The fee row's matches. A failed quote also dims the slider to the generic string. */
  const inFeeRow = (matcher: RegExp) => {
    const inSlider = within(screen.getByTestId("slider")).queryAllByText(matcher)
    return screen.queryAllByText(matcher).filter((node) => !inSlider.includes(node))
  }

  const renderWithFee = async (fee: Record<string, unknown>) => {
    mockUseFee.mockReturnValue(fee)
    const view = render(
      <ContextForScreen>
        <Intraledger route={buildUsdSettlementRoute(200)} />
      </ContextForScreen>,
    )
    await waitForStableRender(view)
  }

  it("names the cause when the quote carries a classified self-custodial code", async () => {
    await renderWithFee({
      status: "error",
      errors: [
        {
          __typename: "GraphQLApplicationError",
          message: SelfCustodialErrorCode.InsufficientFunds,
        },
      ],
    })

    expectInlineAndInSheet(insufficientFunds)
    expect(inFeeRow(genericFeeError)).toHaveLength(0)
  })

  it("translates the network-error code too", async () => {
    await renderWithFee({
      status: "error",
      errors: [
        {
          __typename: "GraphQLApplicationError",
          message: SelfCustodialErrorCode.NetworkError,
        },
      ],
    })

    expectInlineAndInSheet(/Network connection problem/i)
  })

  it("falls back to the generic string when the quote carries no code", async () => {
    await renderWithFee({ status: "error" })

    expect(inFeeRow(genericFeeError)).toHaveLength(1)
  })

  // Custodial errors are raw GraphQL text, not something to put in front of a user, and
  // useTranslateSdkError passes unknown input straight through — hence the code guard.
  it("keeps the generic string for a custodial GraphQL error message", async () => {
    await renderWithFee({
      status: "error",
      errors: [
        {
          __typename: "GraphQLApplicationError",
          message: "Unbalanced transaction: ledger entry rejected",
        },
      ],
    })

    expect(inFeeRow(genericFeeError)).toHaveLength(1)
    expect(screen.queryByText(/Unbalanced transaction/i)).toBeNull()
  })

  it("shows no fee error at all once the quote succeeds", async () => {
    await renderWithFee({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })

    expect(inFeeRow(genericFeeError)).toHaveLength(0)
    expect(screen.queryByText(insufficientFunds)).toBeNull()
  })
})

describe("SendBitcoinConfirmationScreen — 409 idempotency conflict recovery", () => {
  const conflictError = Object.assign(
    new Error("HTTP fetch failed from 'galoy': 409: Conflict"),
    { statusCode: 409 },
  )

  const buildLnurlRoute = () => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    return {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: createLnurlPaymentDetails(defaultLightningParams) },
    } as const
  }

  const findCompletedRouteParams = () => {
    const reducerCalls = navigationDispatchMock.mock.calls
      .map(([reducer]) => reducer)
      .filter(
        (reducer): reducer is (state: unknown) => unknown =>
          typeof reducer === "function",
      )
    for (const reducer of reducerCalls) {
      const action = reducer({ index: 0, routes: [] }) as {
        payload?: { routes?: Array<{ name: string; params?: unknown }> }
        routes?: Array<{ name: string; params?: unknown }>
      }
      const routes = action.payload?.routes ?? action.routes ?? []
      const completed = routes.find((r) => r.name === "sendBitcoinCompleted")
      if (completed)
        return completed.params as {
          status?: unknown
          createdAt?: unknown
          successAction?: unknown
        }
    }
    throw new Error("sendBitcoinCompleted route was not dispatched")
  }

  let LL: ReturnType<typeof i18nObject>

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    LL = i18nObject("en")
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  /** blink-wip#2048 SA8: an LNURL send-all pays invoice #2 from its quote. Answered with
   *  a 409, the send looks for its own payment, and reports it found without the success
   *  action the mutation's answer would have carried. */
  it("takes an LNURL send-all's success action from its quote when the send finds its payment", async () => {
    const paymentDetail = lnurlSendAllDetail()
    const secondSuccessAction = {
      tag: "message",
      message: "Thanks for invoice #2",
    } as LNURLPaySuccessAction
    mockRequestInvoice
      .mockResolvedValueOnce({
        invoice: "lnbc-invoice-1",
        hasValidAmount: true,
        successAction: { tag: "message", message: "invoice #1" } as LNURLPaySuccessAction,
      })
      .mockResolvedValueOnce({
        invoice: "lnbc-invoice-2",
        hasValidAmount: true,
        successAction: secondSuccessAction,
      })
    await paymentDetail.getFee?.({
      lnInvoiceSendAllFeeProbe: jest.fn().mockResolvedValue({
        data: { lnInvoiceSendAllFeeProbe: { errors: [], amount: 9_920, fee: 80 } },
      }),
      walletBalanceSats: jest.fn().mockResolvedValue(10_000),
    } as unknown as GetFeeParams)
    // The real send answers with a 409; the hook's guard then finds its payment.
    sendPaymentMock.mockImplementationOnce(async () => {
      await paymentDetail
        .sendPaymentMutation?.({
          lnInvoicePaymentSendAll: jest.fn().mockRejectedValue(conflictError),
        } as unknown as SendPaymentMutationParams)
        .catch(() => undefined)
      return { status: "SUCCESS", transaction: { createdAt: 1700000000 } }
    })

    render(
      <ContextForScreen>
        <LightningLnURL
          route={{
            key: "sendBitcoinConfirmationScreen",
            name: "sendBitcoinConfirmation",
            params: { paymentDetail },
          }}
        />
      </ContextForScreen>,
    )

    await slideAndOpenReceipt()

    const params = findCompletedRouteParams()
    expect(params.status).toBe("SUCCESS")
    expect(params.createdAt).toBe(1700000000)
    expect(params.successAction).toEqual(secondSuccessAction)
  })

  it("keeps the slider busy for as long as the send runs, a look for its payment included", async () => {
    mockUseSendPayment.mockReturnValue({
      loading: true,
      hasAttemptedSend: true,
      sendPayment: sendPaymentMock,
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    expect(mockSliderProps.mock.calls.at(-1)?.[0].isLoading).toBe(true)
    expect(
      screen.queryByText(LL.SendBitcoinConfirmationScreen.paymentMayStillLand()),
    ).toBeNull()
  })

  it("says a payment the backend holds under the key may still land, when the send found none yet", async () => {
    sendPaymentMock.mockRejectedValueOnce(conflictError)

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
    expect(navigationDispatchMock).not.toHaveBeenCalled()
  })

  it("says the same of a 409 to a Blink user", async () => {
    sendPaymentMock.mockRejectedValueOnce(conflictError)

    render(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
    expect(navigationDispatchMock).not.toHaveBeenCalled()
  })

  it("shows fixed copy for a non-conflict throw, never the raw error", async () => {
    sendPaymentMock.mockRejectedValueOnce(new Error("insufficient balance"))

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
    expect(screen.queryByText("insufficient balance")).toBeNull()
  })

  it("shows a generic error when the CSPRNG cannot mint an idempotency key", async () => {
    // The hook rejects with a sentinel rather than a raw Nitro string; the screen must
    // translate it instead of showing the user "idempotency-key-unavailable".
    sendPaymentMock.mockRejectedValueOnce(new Error(IDEMPOTENCY_KEY_UNAVAILABLE))

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(screen.queryByText(IDEMPOTENCY_KEY_UNAVAILABLE)).toBeNull()
  })

  it("keeps the slider armed after an ambiguous throw, so the user can retry", async () => {
    // A non-409 throw is the ambiguous case: the request may have landed. The hook
    // reopens sendPayment under the same key (pinned in the hook spec); the screen's half
    // of the contract is that the slider is gated by sendPayment alone, never by
    // hasAttemptedSend, so a second swipe actually fires.
    sendPaymentMock
      .mockRejectedValueOnce(new Error("network died"))
      .mockResolvedValueOnce({ status: "SUCCESS", extraInfo: {} })

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(sendPaymentMock).toHaveBeenCalledTimes(2)
  })
})

describe("SendBitcoinConfirmationScreen — haptics", () => {
  const lnurlRoute = () =>
    ({
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: {
        paymentDetail:
          PaymentDetailsLightning.createLnurlPaymentDetails(defaultLightningParams),
      },
    }) as const

  const slide = async () => {
    render(
      <ContextForScreen>
        <LightningLnURL route={lnurlRoute()} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  /** This spec runs the real haptics helper, since other tests read the native calls it
   *  makes, so these tests watch the helper rather than replace it. */
  beforeEach(() => {
    jest.spyOn(haptics, "success")
    jest.spyOn(haptics, "error")
  })

  afterEach(() => {
    jest.mocked(haptics.success).mockRestore()
    jest.mocked(haptics.error).mockRestore()
  })

  it("plays success once a send completes", async () => {
    sendPaymentMock.mockResolvedValueOnce({ status: "SUCCESS" })

    await slide()

    expect(haptics.success).toHaveBeenCalledTimes(1)
    expect(haptics.error).not.toHaveBeenCalled()
  })

  /** Pending is not a landed payment: it opens the receipt without Sent or its success. */
  it("stays silent when the send comes back PENDING", async () => {
    sendPaymentMock.mockResolvedValueOnce({ status: "PENDING" })

    await slide()

    expect(haptics.success).not.toHaveBeenCalled()
    expect(haptics.error).not.toHaveBeenCalled()
  })

  it.each(["ALREADY_PAID", "FAILURE"])(
    "plays error once when the send comes back %s",
    async (status) => {
      sendPaymentMock.mockResolvedValueOnce({ status })

      await slide()

      expect(haptics.error).toHaveBeenCalledTimes(1)
      expect(haptics.success).not.toHaveBeenCalled()
    },
  )

  it("plays error once when a repeated attempt cannot be confirmed as settled", async () => {
    sendPaymentMock.mockRejectedValueOnce(
      Object.assign(new Error("409: Conflict"), { statusCode: 409 }),
    )

    await slide()

    expect(haptics.error).toHaveBeenCalledTimes(1)
    expect(haptics.success).not.toHaveBeenCalled()
  })
})

/** blink-wip#2048 E4: a send-all quoted again at the slide that moved since review sends
 *  nothing; review quotes it again and a toast asks the sender to look. */
describe("SendBitcoinConfirmationScreen — a send-all whose quote moved", () => {
  type SendingWallet = { currency: WalletCurrency; id: string }
  const bitcoinWallet: SendingWallet = {
    currency: WalletCurrency.Btc,
    id: "btc-wallet-id",
  }
  const dollarWallet: SendingWallet = {
    currency: WalletCurrency.Usd,
    id: "usd-wallet-id",
  }
  const lnurlRoute = (sendingWalletDescriptor = bitcoinWallet) =>
    ({
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: {
        paymentDetail: PaymentDetailsLightning.createLnurlPaymentDetails({
          ...defaultLightningParams,
          sendingWalletDescriptor,
        }),
      },
    }) as const

  /** The real hook's contract: the attempt is sticky until the screen forgets it. */
  let hasAttemptedSend = false
  const forgetAttemptMock = jest.fn(() => {
    hasAttemptedSend = false
  })
  const quoteMoved = () => {
    hasAttemptedSend = true
    return Promise.resolve({ status: "FAILURE", errorsMessage: "sc_quote_moved" })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockBeforeRemoveListeners.length = 0
    loadLocale("en")
    hasAttemptedSend = false
    mockUseSendPayment.mockImplementation(() => ({
      loading: false,
      hasAttemptedSend,
      forgetAttempt: forgetAttemptMock,
      sendPayment: sendPaymentMock,
    }))
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  afterEach(() => {
    mockUseSendPayment.mockReset()
    sendPaymentMock.mockReset()
  })

  const renderAndSlide = async (sendingWalletDescriptor = bitcoinWallet) => {
    render(
      <ContextForScreen>
        <LightningLnURL route={lnurlRoute(sendingWalletDescriptor)} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  const priceMovedSheet = () => screen.queryByTestId("review-price-moved-bottom-sheet")

  /** blink-wip#2426 R5: a dollar send stopped because the price moved says so in a sheet,
   *  with nothing sent, and review quotes it again without the toast on top. */
  it("tells a dollar sender in a sheet that the price changed, with no toast", async () => {
    sendPaymentMock.mockImplementationOnce(quoteMoved)
    await renderAndSlide(dollarWallet)

    const LL = i18nObject("en")
    const sheet = priceMovedSheet()
    expect(sheet).toBeTruthy()
    expect(
      within(sheet!).getByText(LL.SendBitcoinConfirmationScreen.priceMovedTitle()),
    ).toBeTruthy()
    expect(
      within(sheet!).getByText(LL.SendBitcoinConfirmationScreen.priceMovedBody()),
    ).toBeTruthy()
    expect(forgetAttemptMock).toHaveBeenCalledTimes(1)
    expect(mockUseFee.mock.calls[mockUseFee.mock.calls.length - 1][1]).toBe(1)
    expect(mockToastShow).not.toHaveBeenCalled()
    expect(errorSheet()).toBeNull()
  })

  /** blink-mobile#4476 review: the USDB a send-all would spend moved, not the price. */
  it("tells a dollar sender whose balance moved so in the toast, not the price sheet", async () => {
    sendPaymentMock.mockImplementationOnce(() => {
      hasAttemptedSend = true
      return Promise.resolve({ status: "FAILURE", errorsMessage: "sc_balance_moved" })
    })
    await renderAndSlide(dollarWallet)

    expect(priceMovedSheet()).toBeNull()
    expect(forgetAttemptMock).toHaveBeenCalledTimes(1)
    expect(mockUseFee.mock.calls[mockUseFee.mock.calls.length - 1][1]).toBe(1)
    const { message } = mockToastShow.mock.calls[0][0]
    expect(message(i18nObject("en"))).toBe(
      i18nObject("en").SendBitcoinConfirmationScreen.balanceUpdated(),
    )
    expect(errorSheet()).toBeNull()
  })

  it("closes the price sheet on its action, so the sender can slide again", async () => {
    sendPaymentMock.mockImplementationOnce(quoteMoved)
    await renderAndSlide(dollarWallet)

    await act(async () => {
      fireEvent.press(
        within(priceMovedSheet()!).getByText(
          i18nObject("en").SendBitcoinConfirmationScreen.priceMovedAction(),
        ),
      )
    })

    expect(priceMovedSheet()).toBeNull()
  })

  const unpaidConversionSheet = () =>
    screen.queryByTestId("review-unpaid-conversion-bottom-sheet")
  const convertedNotSent = (code: string) => () => {
    hasAttemptedSend = true
    return Promise.resolve({ status: "FAILURE", errorsMessage: code })
  }
  /** The unpaid sheet's own window, which says when it has gone. */
  const unpaidConversionWindow = () =>
    screen
      .UNSAFE_getAllByType(Modal)
      .find(
        (modal) =>
          modal.findAll(
            (node) => node.props.testID === "review-unpaid-conversion-bottom-sheet",
          ).length > 0,
      )

  /** blink-wip#2426 R6: the dollars were converted and nothing was paid. */
  it("tells a dollar sender their dollars are now bitcoin, offering to convert them back", async () => {
    sendPaymentMock.mockImplementationOnce(convertedNotSent("sc_converted_not_sent"))
    await renderAndSlide(dollarWallet)

    const LL = i18nObject("en").SendBitcoinConfirmationScreen
    const sheet = unpaidConversionSheet()
    expect(sheet).toBeTruthy()
    expect(within(sheet!).getByText(LL.unpaidConversionTitle())).toBeTruthy()
    expect(within(sheet!).getByText(LL.unpaidConversionBody())).toBeTruthy()
    expect(errorSheet()).toBeNull()
    expect(forgetAttemptMock).not.toHaveBeenCalled()
  })

  /** blink-mobile#4476 review: review stays under Transfer, and so would its sheet. React
   *  Native can't present Transfer while the sheet's window is still leaving. */
  it("closes the sheet first, and opens Transfer once it has gone", async () => {
    sendPaymentMock.mockImplementationOnce(convertedNotSent("sc_converted_not_sent"))
    await renderAndSlide(dollarWallet)
    const sheetWindow = unpaidConversionWindow()!

    await act(async () => {
      fireEvent.press(
        within(unpaidConversionSheet()!).getByText(
          i18nObject("en").SendBitcoinConfirmationScreen.convertToDollars(),
        ),
      )
    })

    expect(sheetWindow.props.visible).toBe(false)
    expect(mockNavigate).not.toHaveBeenCalled()

    act(() => sheetWindow.props.onDismiss())
    act(() => sheetWindow.props.onDismiss())

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith("conversionDetails")
  })

  it("opens nothing when the sheet goes without Transfer asked for", async () => {
    sendPaymentMock.mockImplementationOnce(convertedNotSent("sc_converted_not_sent"))
    await renderAndSlide(dollarWallet)

    act(() => unpaidConversionWindow()!.props.onDismiss())

    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("tells them the dollars are being converted back when stable balance is on", async () => {
    sendPaymentMock.mockImplementationOnce(
      convertedNotSent("sc_converted_not_sent_converting_back"),
    )
    await renderAndSlide(dollarWallet)

    const LL = i18nObject("en")
    const sheet = unpaidConversionSheet()
    expect(
      within(sheet!).getByText(
        LL.SendBitcoinConfirmationScreen.unpaidConversionConvertingBackBody(),
      ),
    ).toBeTruthy()
    expect(
      within(sheet!).queryByText(LL.SendBitcoinConfirmationScreen.convertToDollars()),
    ).toBeNull()
    expect(within(sheet!).getByText(LL.common.okay())).toBeTruthy()
  })

  it("holds back the high-fee warning while the price sheet is open", async () => {
    // As the high-fee test below: a balance that covers the new quote's fee.
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
    mockUseFee.mockImplementation((_getFee: unknown, round: number) => ({
      status: "set",
      amount: {
        amount: round > 0 ? 5000 : 1,
        currency: WalletCurrency.Usd,
        currencyCode: "USD",
      },
    }))
    sendPaymentMock.mockImplementationOnce(quoteMoved)
    await renderAndSlide(dollarWallet)
    await flushEffects()

    expect(priceMovedSheet()).toBeTruthy()
    expect(screen.queryByTestId("high-fee-sheet")).toBeNull()
  })

  const pressBack = (type: string) => {
    const preventDefault = jest.fn()
    mockBeforeRemoveListeners.forEach((listener) =>
      listener({ data: { action: { type } }, preventDefault }),
    )
    return preventDefault
  }

  it("leaves back to amount entry, since nothing went out", async () => {
    sendPaymentMock.mockImplementationOnce(quoteMoved)
    await renderAndSlide()

    expect(forgetAttemptMock).toHaveBeenCalledTimes(1)
    for (const type of ["GO_BACK", "POP"]) {
      expect(pressBack(type)).not.toHaveBeenCalled()
    }
    expect(navigationDispatchMock).not.toHaveBeenCalled()
  })

  /** The next send to the destination looks for this attempt before it goes out. */
  it("leaves back to amount entry after a failure that may have gone out too", async () => {
    sendPaymentMock.mockImplementationOnce(() => {
      hasAttemptedSend = true
      return Promise.resolve({ status: "FAILURE", errorsMessage: "route not found" })
    })
    await renderAndSlide()

    expect(forgetAttemptMock).not.toHaveBeenCalled()
    expect(pressBack("GO_BACK")).not.toHaveBeenCalled()
  })

  it("warns of a high fee on the new quote", async () => {
    // $100.00 to the Lightning address: half of it in fees is a high fee. The balance
    // covers it, since the balance check is back on and low funds would win.
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
    mockUseFee.mockImplementation((_getFee: unknown, round: number) => ({
      status: "set",
      amount: {
        amount: round > 0 ? 5000 : 1,
        currency: WalletCurrency.Usd,
        currencyCode: "USD",
      },
    }))
    sendPaymentMock.mockImplementationOnce(quoteMoved)
    await renderAndSlide()
    await flushEffects()

    expect(screen.queryByTestId("high-fee-sheet")).toBeTruthy()
  })

  it("quotes it again with a toast, and opens no error sheet", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: "sc_quote_moved",
    })
    render(
      <ContextForScreen>
        <LightningLnURL route={lnurlRoute()} />
      </ContextForScreen>,
    )
    const roundsBefore = mockUseFee.mock.calls.map(([, round]) => round)

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(roundsBefore.every((round) => round === 0)).toBe(true)
    expect(mockUseFee.mock.calls[mockUseFee.mock.calls.length - 1][1]).toBe(1)
    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({ type: "warning" }),
    )
    const { message } = mockToastShow.mock.calls[0][0]
    expect(message(i18nObject("en"))).toBe(
      i18nObject("en").SendBitcoinConfirmationScreen.priceUpdated(),
    )
    expect(errorSheet()).toBeNull()
  })

  const balanceMoved = () => {
    hasAttemptedSend = true
    return Promise.resolve({
      status: "FAILURE",
      errorsMessage: SendAllErrorCode.RequoteRequired,
    })
  }

  it("quotes a custodial send-all again when its balance moved, saying so", async () => {
    sendPaymentMock.mockImplementationOnce(balanceMoved)
    await renderAndSlide()

    expect(forgetAttemptMock).toHaveBeenCalledTimes(1)
    expect(mockUseFee.mock.calls[mockUseFee.mock.calls.length - 1][1]).toBe(1)
    const { message } = mockToastShow.mock.calls[0][0]
    expect(message(i18nObject("en"))).toBe(
      i18nObject("en").SendBitcoinConfirmationScreen.balanceUpdated(),
    )
    expect(errorSheet()).toBeNull()
  })

  const feeRefused = () => {
    hasAttemptedSend = true
    return Promise.resolve({
      status: "FAILURE",
      errorsMessage: SendAllErrorCode.InvalidFee,
    })
  }

  it("quotes a custodial send-all again when core refused its fee, saying the fee changed", async () => {
    sendPaymentMock.mockImplementationOnce(feeRefused)
    await renderAndSlide()

    expect(mockUseFee.mock.calls[mockUseFee.mock.calls.length - 1][1]).toBe(1)
    const { message } = mockToastShow.mock.calls[0][0]
    expect(message(i18nObject("en"))).toBe(
      i18nObject("en").SendBitcoinConfirmationScreen.feeUpdated(),
    )
  })

  it("names no balance change once a refused fee stops being quoted again", async () => {
    sendPaymentMock.mockImplementation(feeRefused)
    await renderAndSlide()
    for (let slide = 1; slide <= MAX_SEND_ALL_REQUOTES; slide += 1) {
      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })
    }

    expectInlineAndInSheet(
      i18nObject("en").SendBitcoinConfirmationScreen.sendAllFeeChanged(),
    )
    expect(
      screen.queryByText(
        i18nObject("en").SendBitcoinConfirmationScreen.sendAllKeepsMoving(),
      ),
    ).toBeNull()
  })

  it("stops quoting a custodial send-all again after two tries and shows why", async () => {
    sendPaymentMock.mockImplementation(balanceMoved)
    await renderAndSlide()
    for (let slide = 1; slide <= MAX_SEND_ALL_REQUOTES; slide += 1) {
      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })
    }

    expect(sendPaymentMock).toHaveBeenCalledTimes(MAX_SEND_ALL_REQUOTES + 1)
    // Nothing went out on any of them, the last one included.
    expect(forgetAttemptMock).toHaveBeenCalledTimes(MAX_SEND_ALL_REQUOTES + 1)
    expect(mockToastShow).toHaveBeenCalledTimes(MAX_SEND_ALL_REQUOTES)
    expectInlineAndInSheet(
      i18nObject("en").SendBitcoinConfirmationScreen.sendAllKeepsMoving(),
    )
    // Nothing went out, so a new payment may be started.
    expect(
      within(screen.getByTestId(ERROR_SHEET_TEST_ID)).getByText(
        i18nObject("en").SendBitcoinConfirmationScreen.tryAgain(),
      ),
    ).toBeTruthy()
  })
})

describe("SendBitcoinConfirmationScreen — back around a send attempt", () => {
  const buildLnurlRoute = () => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    return {
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: { paymentDetail: createLnurlPaymentDetails(defaultLightningParams) },
    } as const
  }

  /** What a sender's back does: the header arrow, the hardware back or the swipe. */
  const pressBack = (type = "GO_BACK") => {
    const preventDefault = jest.fn()
    mockBeforeRemoveListeners.forEach((listener) =>
      listener({ data: { action: { type } }, preventDefault }),
    )
    return preventDefault
  }

  /** Home is the Home tab: `Primary` with Home selected, not whichever tab the send
   *  started from. */
  const wentHome = () =>
    navigationDispatchMock.mock.calls.some(([action]) => {
      const { type, payload } = action as {
        type?: string
        payload?: { name?: string; params?: { screen?: string } }
      }
      return (
        type === "POP_TO" &&
        payload?.name === "Primary" &&
        payload.params?.screen === "Home"
      )
    })

  /** The real hook's contract: once the mutation fires, hasAttemptedSend stays true,
   *  and loading holds for as long as the send runs. */
  let hasAttemptedSend = false
  let isSending = false

  beforeEach(() => {
    jest.clearAllMocks()
    mockBeforeRemoveListeners.length = 0
    loadLocale("en")
    hasAttemptedSend = false
    isSending = false
    mockUseSendPayment.mockImplementation(() => ({
      loading: isSending,
      hasAttemptedSend,
      sendPayment: sendPaymentMock,
    }))
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  afterEach(() => {
    mockUseSendPayment.mockReset()
    sendPaymentMock.mockReset()
  })

  it("leaves back alone before the first slide", () => {
    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )

    expect(pressBack()).not.toHaveBeenCalled()
    expect(wentHome()).toBe(false)
  })

  const attempts = [
    ["a send that threw", () => Promise.reject(new Error("network died"))],
    [
      "a send that answered FAILURE",
      () => Promise.resolve({ status: "FAILURE", errorsMessage: "route not found" }),
    ],
  ] as const

  /** A new amount or wallet to the same destination looks for this attempt before it
   *  goes out, so back may lead to amount entry again once the send has an outcome. */
  attempts.forEach(([name, outcome]) => {
    ;["GO_BACK", "POP"].forEach((type) => {
      it(`lets ${type} return to amount entry after ${name}`, async () => {
        sendPaymentMock.mockImplementationOnce(() => {
          hasAttemptedSend = true
          return outcome()
        })

        render(
          <ContextForScreen>
            <LightningLnURL route={buildLnurlRoute()} />
          </ContextForScreen>,
        )
        await act(async () => {
          fireEvent.press(screen.getByTestId("slider"))
        })

        expect(pressBack(type)).not.toHaveBeenCalled()
        expect(wentHome()).toBe(false)
        expect(navigationSetOptionsMock).not.toHaveBeenCalledWith({
          gestureEnabled: false,
        })
      })
    })
  })
  ;["GO_BACK", "POP"].forEach((type) => {
    it(`sends ${type} Home while the send is in flight, whose outcome isn't known yet`, () => {
      hasAttemptedSend = true
      isSending = true

      render(
        <ContextForScreen>
          <LightningLnURL route={buildLnurlRoute()} />
        </ContextForScreen>,
      )

      expect(pressBack(type)).toHaveBeenCalled()
      expect(wentHome()).toBe(true)
      expect(navigationSetOptionsMock).toHaveBeenCalledWith({ gestureEnabled: false })
    })
  })

  it("leaves back to Sent's own hold once the payment lands, not Home", async () => {
    sendPaymentMock.mockImplementationOnce(() => {
      hasAttemptedSend = true
      return Promise.resolve({ status: "SUCCESS", extraInfo: {} })
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(pressBack()).toHaveBeenCalled()
    expect(wentHome()).toBe(false)
  })

  it("still lets the sender slide again on review, under the same payment", async () => {
    sendPaymentMock.mockImplementationOnce(() => {
      hasAttemptedSend = true
      return Promise.reject(new Error("network died"))
    })

    render(
      <ContextForScreen>
        <LightningLnURL route={buildLnurlRoute()} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

    expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)
  })
})

// The confirmation screen is a resting screen, not a picker: nothing on it
// has to be compared against a balance, so hide-balance applies here the way
// it does on the home screen. The amount being authorised stays readable.
describe("hide balance", () => {
  const renderSettledWithHideAmount = (hideAmount: boolean) =>
    renderSettled(
      <ContextForScreen>
        <HideAmountContextProvider value={{ hideAmount, toggleHideAmount: jest.fn() }}>
          <Intraledger route={route} />
        </HideAmountContextProvider>
      </ContextForScreen>,
    )

  it("masks the From balance while hide-balance is on", async () => {
    await renderSettledWithHideAmount(true)

    /**
     * Exactly one placeholder: the From block. A second would mean the amount or fee
     * field had been masked too, which is not the intent. Counted on the settled tree so
     * that a placeholder leaking in once the display currency resolves still fails here.
     */
    expect(screen.queryAllByTestId("hidden-balance-placeholder")).toHaveLength(1)
  })

  it("leaves the amount and fee readable while hide-balance is on", async () => {
    await renderSettledWithHideAmount(true)

    expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("₦1")
    expect(screen.getByTestId(SEND_HERO_SECONDARY_TEST_ID).props.children).toBe("$1.00")
    expect(feeRow().getByText("₦0 ($0.00)")).toBeTruthy()
  })

  it("shows the From balance when balances are visible", async () => {
    await renderSettledWithHideAmount(false)

    expect(screen.queryAllByTestId("hidden-balance-placeholder")).toHaveLength(0)
  })
})

describe("SendBitcoinConfirmationScreen — slide to send", () => {
  let LL: ReturnType<typeof i18nObject>
  const actualUsePriceConversion = PriceConversion.usePriceConversion
  let priceSpy: jest.SpyInstance

  afterEach(() => {
    priceSpy.mockRestore()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockUseNonCustodialConversionLimits.mockReturnValue(defaultConversionLimits)
    // A price that is there from the first render: through MockLink it sometimes lands
    // after the flush, and the dust check reads pending or not depending on the race.
    priceSpy = jest
      .spyOn(PriceConversion, "usePriceConversion")
      .mockImplementation(() => ({
        ...actualUsePriceConversion(),
        convertMoneyAmount: convertMoneyAmountMock,
        priceStatus: PriceConversion.PriceStatus.Ready,
      }))
    loadLocale("en")
    LL = i18nObject("en")
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  const renderRoute = async (
    paymentRoute: ReturnType<
      typeof buildUsdSettlementRoute | typeof buildBtcSettlementRoute
    >,
  ) => {
    render(
      <ContextForScreen>
        <Intraledger route={paymentRoute} />
      </ContextForScreen>,
    )
    await flushEffects()
  }

  it("reads 'Slide to send' once the fee has resolved", async () => {
    await renderRoute(buildUsdSettlementRoute(200))

    expect(screen.getByText(LL.SendBitcoinConfirmationScreen.slideToSend())).toBeTruthy()
    expect(lastSliderProps().disabled).toBe(false)
  })

  it("reads 'Calculating fee…' while the fee quote is loading", async () => {
    mockUseFee.mockReturnValue({ status: "loading" })

    await renderRoute(buildUsdSettlementRoute(200))

    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.calculatingFee()),
    ).toBeTruthy()
    expect(lastSliderProps().disabled).toBe(true)
  })

  it("says the fee failed, not that it is calculating, when the quote failed without an amount", async () => {
    mockUseFee.mockReturnValue({ status: "error" })

    await renderRoute(buildUsdSettlementRoute(200))

    expect(lastSliderProps().disabled).toBe(true)
    expect(lastSliderProps().disabledText).toBe(LL.common.feeError())
    expect(
      screen.queryByText(LL.SendBitcoinConfirmationScreen.calculatingFee()),
    ).toBeNull()
  })

  it("reads 'Calculating fee…' while the dust check is pending", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: null,
      loading: true,
      error: null,
    })

    await renderRoute(buildUsdSettlementRoute(200))

    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.calculatingFee()),
    ).toBeTruthy()
    expect(lastSliderProps().disabled).toBe(true)
  })

  it("stays disabled without claiming to calculate when the dust check is blocked (N1 deferred)", async () => {
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
      amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
    })
    mockUseNonCustodialConversionLimits.mockReturnValue({
      limits: null,
      loading: false,
      error: new Error("limits failed"),
    })

    await renderRoute(buildUsdSettlementRoute(200))

    expect(lastSliderProps().disabled).toBe(true)
    expect(lastSliderProps().disabledText).toBeUndefined()
    expect(screen.getByText(LL.SendBitcoinConfirmationScreen.slideToSend())).toBeTruthy()
  })

  it("does not claim to calculate when the amount is over balance", async () => {
    await renderRoute(buildUsdSettlementRoute(11000))

    expect(lastSliderProps().disabled).toBe(true)
    expect(
      screen.queryByText(LL.SendBitcoinConfirmationScreen.calculatingFee()),
    ).toBeNull()
  })

  it("uses the Dollar accent for a Dollar send", async () => {
    await renderRoute(buildUsdSettlementRoute(200))

    expect(lastSliderProps().accentColor).toBe(colors.dark.success)
  })

  it("uses the primary accent for a Bitcoin send", async () => {
    await renderRoute(buildBtcSettlementRoute(1000))

    expect([colors.light.primary, colors.dark.primary]).toContain(
      lastSliderProps().accentColor,
    )
  })

  it("rotates the send progress labels in the ticket's order", async () => {
    await renderRoute(buildUsdSettlementRoute(200))

    const progress = LL.SendBitcoinConfirmationScreen.sendProgress
    expect(lastSliderProps().busyLabels).toEqual([
      progress.reviewing(),
      progress.signing(),
      progress.findingRoute(),
      progress.broadcasting(),
      progress.checkingDelivery(),
      progress.almostThere(),
      progress.anyTimeNow(),
      progress.hangTight(),
      progress.stillOnItsWay(),
    ])
  })
})

describe("SendBitcoinConfirmationScreen — review layout", () => {
  let LL: ReturnType<typeof i18nObject>

  const btcBalance = (balance: number) =>
    mockUseSendBalances.mockReturnValue({
      btcWallet: { id: "btc-wallet-id", balance, walletCurrency: WalletCurrency.Btc },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })

  const btcFee = (amount: number) =>
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount, currency: WalletCurrency.Btc, currencyCode: "BTC" },
    })

  /** An on-chain send built on the intraledger detail: review only reads these fields. */
  const buildOnchainRoute = (
    sats: number,
    extra: { payoutSpeed?: PayoutSpeed; feeTier?: FeeTierOption } = {},
  ) => {
    const base = buildBtcSettlementRoute(sats)
    return {
      ...base,
      params: {
        paymentDetail: {
          ...base.params.paymentDetail,
          paymentType: "onchain",
          destination: "bc1q6pwejxkd0gfr2m7fvs4yh3nh5ul7zc8smg9fq4aw",
          ...extra,
        },
      },
    } as unknown as ReturnType<typeof buildBtcSettlementRoute>
  }

  const renderReview = async (
    paymentRoute: ReturnType<typeof buildBtcSettlementRoute>,
    hideAmount = false,
    toggleHideAmount = jest.fn(),
  ) => {
    const view = render(
      <ContextForScreen>
        <HideAmountContextProvider value={{ hideAmount, toggleHideAmount }}>
          <Intraledger route={paymentRoute} />
        </HideAmountContextProvider>
      </ContextForScreen>,
    )
    // One flush did not always reach the price query, so the hero still read the
    // currency fallback on a loaded machine. Wait for the price, then for the tree to
    // go quiet.
    await waitFor(() =>
      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).not.toBe(
        LL.common.currencySyncIssue(),
      ),
    )
    await waitForStableRender(view)
  }

  const outlineColor = () => {
    const outline = screen.queryByTestId(INFO_SECTION_OUTLINE_TEST_ID)
    return outline ? StyleSheet.flatten(outline.props.style).borderColor : undefined
  }

  beforeEach(() => {
    jest.clearAllMocks()
    mockUseNonCustodialConversionLimits.mockReturnValue(defaultConversionLimits)
    loadLocale("en")
    LL = i18nObject("en")
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    btcBalance(500000)
    btcFee(0)
  })

  describe("sections", () => {
    /** The destination reads in the hero, with no field of its own; the details card
     *  comes before the wallet card, and neither has a title (blink-wip#2354). */
    it("renders the hero, the details card and the wallet card in that order", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      const balance = screen.getByTestId(`${WalletCurrency.Btc} Wallet Balance`).props
        .children as string
      const positions = [
        "test@blink.sv",
        LL.SendBitcoinConfirmationScreen.feeLabel(),
        balance,
      ].map(textPosition)

      expect(positions.every((position) => position >= 0)).toBe(true)
      expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    })

    it("draws the details and wallet cards without titles", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      expect(screen.queryByText(LL.SendBitcoinConfirmationScreen.details())).toBeNull()
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.fromBalance()),
      ).toBeNull()
    })

    /** As drawn: the hero at the top, the cards at the bottom with the free space between,
     *  and 20 from the wallet card to the CTA (10 here, 10 on the slider's container). */
    it("sits the cards at the bottom, 20 above the CTA", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      const content = StyleSheet.flatten(
        screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle,
      )
      expect(content).toEqual(
        expect.objectContaining({
          flexGrow: 1,
          justifyContent: "space-between",
          paddingBottom: 10,
        }),
      )
    })

    /** A short phone spaces the hero, the cards and the CTA an even 10, as amount entry
     *  does: nothing under the cards, so the slider's own 10 is the whole gap above it. */
    describe("spacing", () => {
      const gaps = () => {
        const content = StyleSheet.flatten(
          screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle,
        )
        let cards: number | undefined
        let at = screen.getByTestId(`${WalletCurrency.Btc} Wallet Balance`).parent
        for (; at && cards === undefined; at = at.parent) {
          cards = StyleSheet.flatten(at.props.style)?.rowGap
        }
        return { blocks: content.rowGap, cards, underCards: content.paddingBottom }
      }

      afterEach(() => {
        mockIsSmallDevice = false
      })

      it("keeps 14 between blocks and cards and 10 under the cards", async () => {
        await renderReview(buildBtcSettlementRoute(1000))

        expect(gaps()).toEqual({ blocks: 14, cards: 14, underCards: 10 })
      })

      it("sets the gaps to 10 and drops the one under the cards on a small device", async () => {
        mockIsSmallDevice = true
        await renderReview(buildBtcSettlementRoute(1000))

        expect(gaps()).toEqual({ blocks: 10, cards: 10, underCards: 0 })
      })
    })

    it("shows the same amounts in the hero that it hands to the completed screen", async () => {
      sendPaymentMock.mockResolvedValueOnce({ status: "SUCCESS" })
      await renderReview(buildBtcSettlementRoute(1000))

      const primary = screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children
      const secondary = screen.getByTestId(SEND_HERO_SECONDARY_TEST_ID).props.children

      await slideAndOpenReceipt()

      const reducer = navigationDispatchMock.mock.calls
        .map(([action]) => action)
        .find((action) => typeof action === "function")
      const reset = reducer({ index: 0, routes: [] }) as {
        payload: { routes: { name: string; params: Record<string, unknown> }[] }
      }
      const completed = reset.payload.routes.find(
        (entry) => entry.name === "sendBitcoinCompleted",
      )
      expect(completed?.params.currencyAmount).toBe(primary)
      expect(completed?.params.satAmount).toBe(secondary)
    })

    it("copies the destination as the hero shows it", async () => {
      await renderReview(buildBtcSettlementRoute(1000))
      const caption = screen.getByTestId(SEND_HERO_CAPTION_TEST_ID)
      const shown = caption.props.children

      fireEvent.press(caption)

      expect(shown).toMatch(/^test@/)
      expect(copyToClipboardMock).toHaveBeenCalledWith(
        expect.objectContaining({ content: shown }),
      )
    })

    it("paints the Details card on the static grey7 surface", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      const feeLabel = screen.getByText(LL.SendBitcoinConfirmationScreen.feeLabel())
      let node = feeLabel.parent
      let background: string | undefined
      while (node && !background) {
        background = StyleSheet.flatten(node.props.style)?.backgroundColor
        node = node.parent
      }
      expect(background).toBe(colors.light.grey7)
    })
  })

  describe("Details rows", () => {
    it("shows a spinner in the Fee row while the fee loads", async () => {
      mockUseFee.mockReturnValue({ status: "loading" })
      await renderReview(buildBtcSettlementRoute(1000))

      expect(
        screen.getByTestId(`${LL.SendBitcoinConfirmationScreen.feeLabel()} loading`),
      ).toBeTruthy()
      expect(screen.queryByTestId("Successful Fee")).toBeNull()
    })

    it("shows the fee error in the slot under the amount, not in the Fee row, and outlines the card red when the quote fails", async () => {
      mockUseFee.mockReturnValue({ status: "error" })
      await renderReview(buildBtcSettlementRoute(1000))

      expect(textPosition(LL.common.feeError())).toBeLessThan(
        textPosition(LL.SendBitcoinConfirmationScreen.feeLabel()),
      )
      expect(screen.getByText("—")).toBeTruthy()
      expect(outlineColor()).toBe(colors.light.error)
    })

    it("marks a maximum fee with * and explains it in the slot under the amount, in grey", async () => {
      mockUseFee.mockReturnValue({
        status: "error",
        amount: { amount: 10, currency: WalletCurrency.Btc, currencyCode: "BTC" },
      })
      await renderReview(buildBtcSettlementRoute(1000))

      expect(screen.getByText(/ \*$/)).toBeTruthy()
      const footnote = screen.getByText(
        `*${LL.SendBitcoinConfirmationScreen.maxFeeSelected()}`,
      )
      expect(StyleSheet.flatten(footnote.props.style).color).toBe(colors.light.grey2)
      expect(outlineColor()).toBeUndefined()
    })

    it("adds a Note row only when the payment carries a note", async () => {
      const base = buildBtcSettlementRoute(1000)
      await renderReview({
        ...base,
        params: { paymentDetail: { ...base.params.paymentDetail, memo: "Dinner" } },
      })

      expect(screen.getByText(LL.common.note())).toBeTruthy()
      expect(screen.getByText("Dinner")).toBeTruthy()
    })

    it("has no Note row without a note", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      expect(screen.queryByText(LL.common.note())).toBeNull()
    })

    it("shows the custodial payout speed as the Transaction priority on-chain", async () => {
      await renderReview(buildOnchainRoute(1000, { payoutSpeed: PayoutSpeed.Slow }))

      expect(screen.getByText(LL.SendBitcoinScreen.feeTier())).toBeTruthy()
      expect(screen.getByText(`${LL.SendBitcoinScreen.slow()} ~ 24h`)).toBeTruthy()
    })

    it("gives custodial Standard the payout queue's ~ 4h, not the mempool ~ 30m", async () => {
      await renderReview(buildOnchainRoute(1000, { payoutSpeed: PayoutSpeed.Medium }))

      expect(screen.getByText(`${LL.SendBitcoinScreen.medium()} ~ 4h`)).toBeTruthy()
      expect(screen.queryByText(`${LL.SendBitcoinScreen.medium()} ~ 30m`)).toBeNull()
    })

    it("shows the self-custodial fee tier as the Transaction priority on-chain", async () => {
      await renderReview(buildOnchainRoute(1000, { feeTier: FeeTierOption.Medium }))

      expect(screen.getByText(`${LL.SendBitcoinScreen.medium()} ~ 30m`)).toBeTruthy()
    })

    it("has no Transaction priority row off-chain", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      expect(screen.queryByText(LL.SendBitcoinScreen.feeTier())).toBeNull()
    })
  })

  describe("notices in the slot under the amount", () => {
    /** The slot's view: the nearest one above a notice that holds the slot's height. */
    const slotOf = (node: ReturnType<typeof screen.getByText>) => {
      let at: typeof node | null = node
      while (at && StyleSheet.flatten(at.props.style)?.minHeight !== 24) at = at.parent
      if (!at) throw new Error("the notice is not in the slot")
      return at
    }

    /** One line, 5 under the amount, above the cards, as drawn (blink-wip#2354); its
     *  actions follow the line inside it, so they never move the cards. */
    it("holds the line and its action above the details card, 5 under the amount", async () => {
      btcBalance(1050)
      btcFee(100)
      await renderReview(buildBtcSettlementRoute(1000))

      const [message] = screen.getAllByText(/Total exceeds your balance/)
      const [chip] = screen.getAllByText(LL.SendBitcoinConfirmationScreen.changeAmount())
      const slot = slotOf(message)

      expect(StyleSheet.flatten(slot.props.style)).toEqual(
        expect.objectContaining({ marginTop: 5, minHeight: 24 }),
      )
      expect(slotOf(chip)).toBe(slot)
      expect(textPosition("Total exceeds your balance")).toBeLessThan(
        textPosition(LL.SendBitcoinConfirmationScreen.feeLabel()),
      )
    })

    it("shows a blocking error ahead of the high-fee advice", async () => {
      btcBalance(1050)
      btcFee(100)
      await renderReview(buildOnchainRoute(1000, { payoutSpeed: PayoutSpeed.Fast }))

      expect(screen.getAllByText(/Total exceeds your balance/).length).toBeGreaterThan(0)
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.lightningRecommended()),
      ).toBeNull()
    })

    it("outlines the card red, explains the shortfall and offers Change amount when the total exceeds the balance", async () => {
      btcBalance(1050)
      btcFee(100)
      await renderReview(buildBtcSettlementRoute(1000))

      expect(outlineColor()).toBe(colors.light.error)
      expectInlineAndInSheet(/Total exceeds your balance/)
      expect(lastSliderProps().disabled).toBe(true)

      // The inline chip comes first; the sheet on top offers the same action.
      const [chip] = screen.getAllByText(LL.SendBitcoinConfirmationScreen.changeAmount())
      fireEvent.press(chip)
      expectChangeAmountDispatched()
    })

    it("outlines the card in the warning colour and wraps the high-fee advice on-chain", async () => {
      btcFee(100)
      await renderReview(buildOnchainRoute(1000, { payoutSpeed: PayoutSpeed.Fast }))

      expect(outlineColor()).toBe(colors.light.warning)
      const advice = screen.getByText(
        LL.SendBitcoinConfirmationScreen.lightningRecommended(),
      )
      expect(advice.props.numberOfLines).toBeUndefined()
      expect(lastSliderProps().disabled).toBe(false)
    })

    it("lets the blocking low-funds error win over the high-fee advice", async () => {
      btcBalance(1050)
      btcFee(100)
      await renderReview(buildOnchainRoute(1000, { payoutSpeed: PayoutSpeed.Fast }))

      expect(outlineColor()).toBe(colors.light.error)
      expectInlineAndInSheet(/Total exceeds your balance/)
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.lightningRecommended()),
      ).toBeNull()
    })

    it("shows a send failure under the card without outlining it or offering Change amount", async () => {
      sendPaymentMock.mockRejectedValueOnce(new Error("route not found"))
      await renderReview(buildBtcSettlementRoute(1000))

      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })

      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
      expect(outlineColor()).toBeUndefined()
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
      ).toBeNull()
    })

    it("offers Change amount when the fee quote fails because the amount is below the minimum", async () => {
      mockUseFee.mockReturnValue({
        status: "error",
        errors: [
          {
            __typename: "GraphQLApplicationError",
            message: SelfCustodialErrorCode.BelowMinimum,
          },
        ],
      })
      await renderReview(buildBtcSettlementRoute(1000))

      expectInlineAndInSheet(LL.SelfCustodialError.belowMinimum())
      // The inline link and the sheet's button are the same action.
      const [inlineLink] = screen.getAllByText(
        LL.SendBitcoinConfirmationScreen.changeAmount(),
      )
      fireEvent.press(inlineLink)
      expectChangeAmountDispatched()
    })

    it("does not offer Change amount for a below-minimum fee quote once a send was attempted", async () => {
      mockUseSendPayment.mockReturnValue({
        loading: false,
        hasAttemptedSend: true,
        sendPayment: sendPaymentMock,
      })
      mockUseFee.mockReturnValue({
        status: "error",
        errors: [
          {
            __typename: "GraphQLApplicationError",
            message: SelfCustodialErrorCode.BelowMinimum,
          },
        ],
      })
      await renderReview(buildBtcSettlementRoute(1000))

      expect(
        screen.getAllByText(LL.SelfCustodialError.belowMinimum()).length,
      ).toBeGreaterThan(0)
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
      ).toBeNull()
    })

    it("does not offer Change amount when the fee quote fails on the network", async () => {
      mockUseFee.mockReturnValue({
        status: "error",
        errors: [
          {
            __typename: "GraphQLApplicationError",
            message: SelfCustodialErrorCode.NetworkError,
          },
        ],
      })
      await renderReview(buildBtcSettlementRoute(1000))

      expectInlineAndInSheet(LL.SelfCustodialError.networkError())
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
      ).toBeNull()
    })

    it("does not offer Change amount when a send fails, whatever the server text says", async () => {
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: "Cannot transfer more than $1000.00 in 24 hours",
      })
      await renderReview(buildBtcSettlementRoute(1000))

      await act(async () => {
        fireEvent.press(screen.getByTestId("slider"))
      })

      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.somethingWentWrong())
      expect(screen.queryByText(/Cannot transfer more than/)).toBeNull()
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
      ).toBeNull()
    })

    /** An amount code on a send is the SDK's word that nothing went out, read partly
     *  from its error text: not certain enough to offer a way to build a new payment. */
    it.each([
      [
        "answers FAILURE",
        () =>
          sendPaymentMock.mockResolvedValueOnce({
            status: "FAILURE",
            errorsMessage: SelfCustodialErrorCode.InsufficientFunds,
          }),
        () => LL.SelfCustodialError.insufficientFunds(),
      ],
      [
        "throws",
        () =>
          sendPaymentMock.mockRejectedValueOnce(
            new Error(SelfCustodialErrorCode.InsufficientFunds),
          ),
        () => LL.SelfCustodialError.insufficientFunds(),
      ],
    ])(
      "does not offer Change amount when a send %s with an amount code",
      async (_, failSend, shownError) => {
        failSend()
        await renderReview(buildBtcSettlementRoute(1000))

        await act(async () => {
          fireEvent.press(screen.getByTestId("slider"))
        })

        // Inline and in the error sheet.
        expect(screen.getAllByText(shownError()).length).toBeGreaterThan(0)
        expect(
          screen.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
        ).toBeNull()
      },
    )
  })

  describe("a fee taken out of the amount", () => {
    const feeIncludedRoute = (sats: number) => {
      const base = buildOnchainRoute(sats)
      return {
        ...base,
        params: {
          paymentDetail: { ...base.params.paymentDetail, isFeeIncluded: true },
        },
      } as unknown as ReturnType<typeof buildBtcSettlementRoute>
    }

    afterEach(() => {
      mockPreferredAmountCurrency.current = undefined
    })

    it("leads with what the recipient gets: the amount less the fee", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(100)
      await renderReview(feeIncludedRoute(1000))

      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("900 SAT")
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.feeExceedsAmount()),
      ).toBeNull()
    })

    describe("bounce on a send-all", () => {
      const sendAllRoute = (sats: number) => {
        const base = feeIncludedRoute(sats)
        return {
          ...base,
          params: {
            paymentDetail: { ...base.params.paymentDetail, isSendingMax: true },
          },
        } as unknown as ReturnType<typeof buildBtcSettlementRoute>
      }
      const isAmountBounced = () =>
        screen.UNSAFE_getByType(SendHero).props.isAmountBounced

      it("bounces the amount, since review's is the balance picked less the fee", async () => {
        btcFee(100)
        await renderReview(sendAllRoute(1000))

        expect(isAmountBounced()).toBe(true)
      })

      it("holds still while the fee is out, when review still shows the balance", async () => {
        mockUseFee.mockReturnValue({ status: "loading" })
        await renderReview(sendAllRoute(1000))

        expect(isAmountBounced()).toBe(false)
      })

      it("holds still when the fee takes nothing out", async () => {
        btcFee(0)
        await renderReview(sendAllRoute(1000))

        expect(isAmountBounced()).toBe(false)
      })

      it("holds still on a fee-included amount the sender typed", async () => {
        btcFee(100)
        await renderReview(feeIncludedRoute(1000))

        expect(isAmountBounced()).toBe(false)
      })
    })

    it("holds the send, says why and offers Change amount when the fee taken out would leave the recipient nothing", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(1200)
      await renderReview(feeIncludedRoute(1000))

      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("0 SAT")
      expect(lastSliderProps().disabled).toBe(true)
      expect(outlineColor()).toBe(colors.light.error)
      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.feeExceedsAmount())

      const [chip] = screen.getAllByText(LL.SendBitcoinConfirmationScreen.changeAmount())
      fireEvent.press(chip)
      expectChangeAmountDispatched()
    })

    it("holds the send when the fee taken out is exactly the amount", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(1000)
      await renderReview(feeIncludedRoute(1000))

      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("0 SAT")
      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.feeExceedsAmount())
    })

    it("never blames the fee for a fee paid on top of the amount", async () => {
      btcFee(1200)
      await renderReview(buildOnchainRoute(1000))

      expect(screen.getByTestId("Successful Fee")).toBeTruthy()
      expect(
        screen.queryByText(LL.SendBitcoinConfirmationScreen.feeExceedsAmount()),
      ).toBeNull()
    })

    /** blink-wip#2048 SR2: the send is prepared again at the slide, so the fee, and with
     *  it what arrives, can move off review's quote. The receipt keeps what went out. */
    it("shows Sent and hands the receipt what the SDK says went out", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(100)
      sendPaymentMock.mockResolvedValueOnce({
        status: "SUCCESS",
        extraInfo: { settled: { amountSats: 880, feeSats: 120 } },
      })
      await renderReview(feeIncludedRoute(1000))
      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("900 SAT")

      await slideAndOpenReceipt()

      expect(screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children).toBe("880 SAT")
      const reducer = navigationDispatchMock.mock.calls
        .map(([action]) => action)
        .find((action) => typeof action === "function")
      const reset = reducer({ index: 0, routes: [] }) as {
        payload: { routes: { name: string; params: Record<string, unknown> }[] }
      }
      const completed = reset.payload.routes.find(
        (entry) => entry.name === "sendBitcoinCompleted",
      )
      expect(
        `${completed?.params.currencyAmount} ${completed?.params.satAmount}`,
      ).toContain("880")
      expect(
        `${completed?.params.currencyFeeAmount} ${completed?.params.satFeeAmount}`,
      ).toContain("120")
    })

    it("keeps the slider off until the fee it takes out is quoted", async () => {
      // A max-fee estimate leaves the slider on for a fee paid on top; one taken out of
      // the amount has to be the real quote.
      mockUseFee.mockReturnValue({
        status: "error",
        amount: { amount: 100, currency: WalletCurrency.Btc, currencyCode: "BTC" },
      })
      await renderReview(feeIncludedRoute(1000))

      expect(lastSliderProps().disabled).toBe(true)
    })
  })

  describe("amount currency", () => {
    const heroLines = () => [
      screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children,
      screen.queryByTestId(SEND_HERO_SECONDARY_TEST_ID)?.props.children,
    ]
    const feeRow = () =>
      [screen.getByTestId("Successful Fee").props.children].flat().join("")

    afterEach(() => {
      mockPreferredAmountCurrency.current = undefined
    })

    it("leads the hero and Fee row with the display currency by default", async () => {
      btcFee(50)
      await renderReview(buildBtcSettlementRoute(1000))

      expect(heroLines()).toEqual(["₦10", "1,000 SAT"])
      expect(feeRow()).toBe("~ ₦1 (50 SAT)")
    })

    it("writes a free Blink-to-Blink send's fee as exact, with no ~", async () => {
      btcFee(0)
      await renderReview(buildBtcSettlementRoute(1000))

      expect(feeRow()).toBe("₦0 (0 SAT)")
    })

    it("leads the hero and Fee row with sats when the sender typed in sats", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(50)
      await renderReview(buildBtcSettlementRoute(1000))

      expect(heroLines()).toEqual(["1,000 SAT", "₦10"])
      expect(feeRow()).toBe("50 SAT (~ ₦1)")
    })

    it("leads a dollar wallet's fee charged in sats with its dollars, marked ~, and the sats", async () => {
      mockUseSendBalances.mockReturnValue({
        btcWallet: {
          id: "btc-wallet-id",
          balance: 0,
          walletCurrency: WalletCurrency.Btc,
        },
        usdWallet: {
          id: "usd-wallet-id",
          balance: 10000,
          walletCurrency: WalletCurrency.Usd,
        },
      })
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(50)
      await renderReview(buildUsdSettlementRoute(999))

      expect(heroLines()).toEqual(["$9.99", "₦10"])
      expect(feeRow()).toBe("~ $0.01 (50 SAT)")
    })

    it("leads a fixed amount with the display currency whatever the sender last typed in", async () => {
      mockPreferredAmountCurrency.current = PreferredAmountCurrency.Default
      btcFee(50)
      const base = buildBtcSettlementRoute(1000)
      await renderReview({
        ...base,
        params: {
          paymentDetail: { ...base.params.paymentDetail, canSetAmount: false },
        },
      } as unknown as ReturnType<typeof buildBtcSettlementRoute>)

      expect(heroLines()).toEqual(["₦10", "1,000 SAT"])
      expect(feeRow()).toBe("~ ₦1 (50 SAT)")
    })
  })

  describe("hidden balance", () => {
    it("reveals the From Balance on a tap without touching the hide-balance setting", async () => {
      const toggleHideAmount = jest.fn()
      await renderReview(buildBtcSettlementRoute(1000), true, toggleHideAmount)
      expect(screen.getByTestId("hidden-balance-placeholder")).toBeTruthy()

      fireEvent.press(screen.getByTestId("choose-wallet-to-send-from"))

      expect(screen.queryByTestId("hidden-balance-placeholder")).toBeNull()
      expect(screen.getByTestId(`${WalletCurrency.Btc} Wallet Balance`)).toBeTruthy()
      expect(toggleHideAmount).not.toHaveBeenCalled()
    })

    it("offers no tap on the wallet card while balances are visible", async () => {
      await renderReview(buildBtcSettlementRoute(1000))

      expect(
        screen.getByTestId("choose-wallet-to-send-from").props.accessibilityState
          ?.disabled,
      ).toBe(true)
    })
  })
})

describe("SendBitcoinConfirmationScreen — error message sheet", () => {
  let LL: ReturnType<typeof i18nObject>

  const lnurlRoute = () =>
    ({
      key: "sendBitcoinConfirmationScreen",
      name: "sendBitcoinConfirmation",
      params: {
        paymentDetail:
          PaymentDetailsLightning.createLnurlPaymentDetails(defaultLightningParams),
      },
    }) as const

  const asSelfCustodial = () =>
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: true,
      isReady: true,
      needsBackendAuth: false,
      wallets: [],
      status: "ready",
      accountType: "SelfCustodial",
    })

  const failFee = (message: string) =>
    mockUseFee.mockReturnValue({
      status: "error",
      errors: [{ __typename: "GraphQLApplicationError", message }],
    })

  const renderReview = async (
    paymentRoute: Parameters<typeof Intraledger>[0]["route"],
  ) => {
    render(
      <ContextForScreen>
        <Intraledger route={paymentRoute} />
      </ContextForScreen>,
    )
    await flushEffects()
  }

  const slide = () =>
    act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })

  const sheetButton = (label: string) =>
    within(screen.getByTestId(ERROR_SHEET_TEST_ID)).getByText(label)

  /** Runs the reducer "Try again" dispatched against a stack and returns the route names. */
  const startOverRoutes = (routeNames: string[]) => {
    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    const action = reducer({
      index: routeNames.length - 1,
      routes: routeNames.map((name) => ({ key: `${name}-key`, name })),
    }) as { type: string; payload: { routes: { name: string; key?: string }[] } }
    expect(action.type).toBe("RESET")
    return action.payload.routes
  }

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    LL = i18nObject("en")
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: false,
      isReady: true,
      needsBackendAuth: false,
      wallets: [],
      status: "ready",
      accountType: "Custodial",
    })
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 10000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  it("stays closed while nothing has failed", async () => {
    await renderReview(route)

    expect(errorSheet()).toBeNull()
  })

  describe("fee quote (R2)", () => {
    it("opens titled 'A small problem' with Try again when a new amount can't fix it", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.Generic)
      await renderReview(route)

      const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
      expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()
      expectInlineAndInSheet(LL.SelfCustodialError.generic())
      expect(sheet.getByText(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeTruthy()
      expect(
        sheet.queryByText(LL.SendBitcoinConfirmationScreen.changeAmount()),
      ).toBeNull()
    })

    it("offers Change amount when the amount is the problem", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.InsufficientFunds)
      await renderReview(route)

      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.changeAmount()))
      expectChangeAmountDispatched()
    })

    it("offers Try again instead when the invoice fixes the amount", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.InsufficientFunds)
      const fixedAmountRoute = {
        ...route,
        params: { paymentDetail: { ...paymentDetail, canSetAmount: false } },
      } as unknown as typeof route
      await renderReview(fixedAmountRoute)

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeTruthy()
    })

    it("opens no sheet for a custodial fee error, which carries raw server text", async () => {
      mockUseFee.mockReturnValue({
        status: "error",
        errors: [
          { __typename: "GraphQLApplicationError", message: "Unable to find a route" },
        ],
      })
      await renderReview(route)

      // The slider names the failure too, so the error shows more than once.
      expect(screen.getAllByText(LL.common.feeError()).length).toBeGreaterThan(0)
      expect(errorSheet()).toBeNull()
    })

    /** blink-wip#2048 SA8: a custodial send-all quote fails with its own code. */
    it.each([
      [SendAllErrorCode.Disabled, "sendAllUnavailable"],
      [SendAllErrorCode.InvoiceAmountTooLow, "sendAllAddressCantReceive"],
    ] as const)(
      "names a custodial send-all refused with %s, offering Change amount",
      async (code, copy) => {
        failFee(code)
        await renderReview(route)

        const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
        expect(sheet.getByText(LL.SendBitcoinConfirmationScreen[copy]())).toBeTruthy()
        fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.changeAmount()))
        expectChangeAmountDispatched()
      },
    )
  })

  describe("Try again", () => {
    it("replaces the send flow with a new destination screen", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.Generic)
      await renderReview(route)

      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain()))

      const routes = startOverRoutes([
        "Primary",
        "sendBitcoinDestination",
        "sendBitcoinDetails",
        "sendBitcoinConfirmation",
      ])
      expect(routes.map(({ name }) => name)).toEqual([
        "Primary",
        "sendBitcoinDestination",
      ])
      // A fresh screen, not the old one popped back to with what was entered.
      expect(routes[1].key).toBeUndefined()
    })

    it("adds a destination screen when the send was reached by scanning", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.Generic)
      await renderReview(route)

      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain()))

      expect(
        startOverRoutes(["Primary", "sendBitcoinDetails", "sendBitcoinConfirmation"]).map(
          ({ name }) => name,
        ),
      ).toEqual(["Primary", "sendBitcoinDestination"])
    })
  })

  describe("send failures", () => {
    it("goes Home for an invoice that is already paid (S3)", async () => {
      sendPaymentMock.mockResolvedValueOnce({ status: "ALREADY_PAID" })
      await renderReview(route)
      await slide()

      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.invoiceAlreadyPaid())
      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.home()))
      expect(navigationDispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "POP_TO",
          payload: expect.objectContaining({
            name: "Primary",
            params: { screen: "Home" },
          }),
        }),
      )
    })

    it("goes Home for a custodial failure, never building a second payment (S4)", async () => {
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: "Unable to find a route for payment.",
      })
      await renderReview(route)
      await slide()

      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.somethingWentWrong())
      expect(screen.queryByText(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeNull()
      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.home()))
      expect(navigationDispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "POP_TO",
          payload: expect.objectContaining({
            name: "Primary",
            params: { screen: "Home" },
          }),
        }),
      )
    })

    it("goes Home for a self-custodial generic failure on every rail, the Lightning address included (S10, N21)", async () => {
      asSelfCustodial()
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.Generic,
      })
      const bitcoinToLightningAddress = {
        ...lnurlRoute(),
        params: {
          paymentDetail:
            PaymentDetailsLightning.createLnurlPaymentDetails<WalletCurrency>({
              ...defaultLightningParams,
              sendingWalletDescriptor: {
                id: "btc-wallet-id",
                currency: WalletCurrency.Btc,
              },
            }),
        },
      } as ReturnType<typeof lnurlRoute>
      render(
        <ContextForScreen>
          <LightningLnURL route={bitcoinToLightningAddress} />
        </ContextForScreen>,
      )
      await flushEffects()
      await slide()

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
      expect(
        within(screen.getByTestId(ERROR_SHEET_TEST_ID)).queryByText(
          LL.SendBitcoinConfirmationScreen.tryAgain(),
        ),
      ).toBeNull()
    })

    it("goes Home for a custodial send that threw, since it may have landed (S9, N21)", async () => {
      sendPaymentMock.mockRejectedValueOnce(new Error("network died"))
      await renderReview(route)
      await slide()

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
    })

    it("goes Home for a self-custodial send that threw, since it may have landed (S9)", async () => {
      asSelfCustodial()
      sendPaymentMock.mockRejectedValueOnce(new Error("network died"))
      await renderReview(route)
      await slide()

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
    })

    /** On a send, an SDK code is its word that nothing went out, read partly from its
     *  error text: not proof enough to offer a new payment, so the way out is Home. The
     *  copy still names the cause. */
    it("goes Home when a self-custodial send is rejected for its details (S10 invalidInput)", async () => {
      asSelfCustodial()
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.InvalidInput,
      })
      await renderReview(route)
      await slide()

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
      expect(
        within(screen.getByTestId(ERROR_SHEET_TEST_ID)).queryByText(
          LL.SendBitcoinConfirmationScreen.tryAgain(),
        ),
      ).toBeNull()
    })

    it("offers Try again when no idempotency key could be made, since nothing was sent (S8)", async () => {
      asSelfCustodial()
      sendPaymentMock.mockRejectedValueOnce(new Error(IDEMPOTENCY_KEY_UNAVAILABLE))
      await renderReview(route)
      await slide()

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeTruthy()
    })

    it("goes Home when a self-custodial send is rejected for the amount, naming the cause (S10)", async () => {
      asSelfCustodial()
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.InsufficientFunds,
      })
      await renderReview(route)
      await slide()

      expectInlineAndInSheet(LL.SelfCustodialError.insufficientFunds())
      expect(
        within(screen.getByTestId(ERROR_SHEET_TEST_ID)).queryByText(
          LL.SendBitcoinConfirmationScreen.changeAmount(),
        ),
      ).toBeNull()
      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.home()))
      expect(navigationDispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "POP_TO",
          payload: expect.objectContaining({
            name: "Primary",
            params: { screen: "Home" },
          }),
        }),
      )
    })
  })

  describe("total over the balance (R4)", () => {
    it("opens with Change amount when the total exceeds the balance", async () => {
      await renderReview(buildUsdSettlementRoute(20000))

      expectInlineAndInSheet(/Total exceeds your balance/)
      const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
      expect(sheet.getByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeTruthy()

      fireEvent.press(sheetButton(LL.SendBitcoinConfirmationScreen.changeAmount()))
      expectChangeAmountDispatched()
    })

    it("offers Try again instead when the invoice fixes the amount", async () => {
      const overBalance = buildUsdSettlementRoute(20000)
      const fixedAmountRoute = {
        ...overBalance,
        params: {
          paymentDetail: { ...overBalance.params.paymentDetail, canSetAmount: false },
        },
      } as unknown as typeof overBalance
      await renderReview(fixedAmountRoute)

      expect(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeTruthy()
    })

    it("gives way to a send failure", async () => {
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: "route not found",
      })
      mockUseSendPayment.mockReturnValue({
        loading: false,
        hasAttemptedSend: false,
        sendPayment: sendPaymentMock,
      })
      await renderReview(route)
      await slide()

      expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.somethingWentWrong())
      expect(screen.queryByText(/Total exceeds your balance/)).toBeNull()
    })
  })

  /** The sheet owns the buzz: one error haptic per failure, never one more for the inline
   *  error under it. */
  describe("error haptic", () => {
    const errorBuzzes = () =>
      (ReactNativeHapticFeedback.trigger as jest.Mock).mock.calls.filter(
        ([type]) => type === "notificationError",
      ).length

    it("buzzes once as a failed send opens the sheet", async () => {
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: "route not found",
      })
      await renderReview(route)
      await slide()

      expect(errorSheet()).toBeTruthy()
      expect(errorBuzzes()).toBe(1)
    })

    it("buzzes once for a send that threw, since it may have landed", async () => {
      sendPaymentMock.mockRejectedValueOnce(new Error("network died"))
      await renderReview(route)
      await slide()

      expect(errorBuzzes()).toBe(1)
    })

    it("buzzes once for a custodial fee failure, which opens no sheet", async () => {
      failFee("Unable to find a route")
      await renderReview(route)

      expect(errorSheet()).toBeNull()
      expect(errorBuzzes()).toBe(1)
    })

    it("buzzes once when the total is over the balance and the fee probe failed too", async () => {
      failFee("Insufficient balance")
      await renderReview(buildUsdSettlementRoute(20000))

      expectInlineAndInSheet(/Total exceeds your balance/)
      expect(errorBuzzes()).toBe(1)
    })
  })

  describe("USD dust sweep notice (R5)", () => {
    const sweep = /will be converted to Bitcoin\. USD minimum:/i

    const usdBalance = (cents: number) =>
      mockUseSendBalances.mockReturnValue({
        btcWallet: {
          id: "btc-wallet-id",
          balance: 0,
          walletCurrency: WalletCurrency.Btc,
        },
        usdWallet: {
          id: "usd-wallet-id",
          balance: cents,
          walletCurrency: WalletCurrency.Usd,
        },
      })

    beforeEach(() => {
      usdBalance(1000)
      mockUseFee.mockReturnValue({
        status: "set",
        amount: { amount: 0, currency: WalletCurrency.Usd, currencyCode: "USD" },
        amountAdjustment: ConvertAmountAdjustment.IncreasedToAvoidDust,
      })
    })

    it("opens titled 'Before you send' with OK, over the banner", async () => {
      await renderReview(buildUsdSettlementRoute(200))

      expectInlineAndInSheet(sweep)
      const sheet = within(screen.getByTestId(ERROR_SHEET_TEST_ID))
      expect(
        sheet.getByText(LL.SendBitcoinConfirmationScreen.dustSweepSheetTitle()),
      ).toBeTruthy()
      expect(sheet.queryByText(LL.SendBitcoinScreen.problemSheetTitle())).toBeNull()
      expect(sheet.getByText(LL.common.okay())).toBeTruthy()
    })

    it("opens without the error haptic: it is a notice, not a failure", async () => {
      ;(ReactNativeHapticFeedback.trigger as jest.Mock).mockClear()
      await renderReview(buildUsdSettlementRoute(200))

      expect(errorSheet()).toBeTruthy()
      expect(ReactNativeHapticFeedback.trigger).not.toHaveBeenCalledWith(
        "notificationError",
        expect.anything(),
      )
    })

    it("closes on OK without leaving review, and the slider stays free to send", async () => {
      await renderReview(buildUsdSettlementRoute(200))

      await act(async () => {
        fireEvent.press(sheetButton(LL.common.okay()))
      })
      await flushEffects()

      expect(errorSheet()).toBeNull()
      expect(screen.getByText(sweep)).toBeTruthy()
      expect(navigationDispatchMock).not.toHaveBeenCalled()
      expect(lastSliderProps().disabled).toBe(false)
    })

    it("stays closed once dismissed when the amounts in it change", async () => {
      await renderReview(buildUsdSettlementRoute(200))
      await act(async () => {
        fireEvent.press(sheetButton(LL.common.okay()))
      })

      usdBalance(1100)
      screen.rerender(
        <ContextForScreen>
          <Intraledger route={buildUsdSettlementRoute(200)} />
        </ContextForScreen>,
      )
      await flushEffects()

      expect(screen.getByText(sweep)).toBeTruthy()
      expect(errorSheet()).toBeNull()
    })
  })

  describe("closing", () => {
    it("only hides the sheet on close: the inline error stays and the same payment can be retried", async () => {
      sendPaymentMock.mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: "route not found",
      })
      await renderReview(route)
      await slide()
      expect(errorSheet()).toBeTruthy()

      // The scrim behind the sheet is the close control.
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }),
        )
      })

      expect(errorSheet()).toBeNull()
      expect(
        screen.getByText(LL.SendBitcoinConfirmationScreen.somethingWentWrong()),
      ).toBeTruthy()
      expect(screen.getByTestId("slider").props.accessibilityState.disabled).toBe(false)

      await slide()
      expect(sendPaymentMock).toHaveBeenCalledTimes(2)
    })

    it("stays closed while the same fee failure holds", async () => {
      asSelfCustodial()
      failFee(SelfCustodialErrorCode.Generic)
      await renderReview(route)

      await act(async () => {
        fireEvent.press(
          screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }),
        )
      })
      await flushEffects()

      expect(errorSheet()).toBeNull()
      expect(screen.getByText(LL.SelfCustodialError.generic())).toBeTruthy()
    })
  })

  describe("back once the sheet is closed", () => {
    let hasAttemptedSend = false

    beforeEach(() => {
      mockBeforeRemoveListeners.length = 0
      hasAttemptedSend = false
      mockUseSendPayment.mockImplementation(() => ({
        loading: false,
        hasAttemptedSend,
        sendPayment: sendPaymentMock,
      }))
    })

    afterEach(() => {
      mockUseSendPayment.mockReset()
      sendPaymentMock.mockReset()
    })

    const outcomes = [
      ["a send that threw", () => Promise.reject(new Error("network died"))],
      [
        "an unclassified FAILURE",
        () => Promise.resolve({ status: "FAILURE", errorsMessage: "route not found" }),
      ],
    ] as const

    outcomes.forEach(([name, outcome]) => {
      /** The sheet still offers Home; back, a new amount to the destination, can no
       *  longer pay twice, since that send looks for this attempt first. */
      it(`offers Home on the sheet, and back to amount entry once closed, after ${name}`, async () => {
        sendPaymentMock.mockImplementationOnce(() => {
          hasAttemptedSend = true
          return outcome()
        })
        await renderReview(lnurlRoute())
        await slide()
        expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()

        await act(async () => {
          fireEvent.press(
            screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }),
          )
        })
        expect(errorSheet()).toBeNull()

        for (const type of ["GO_BACK", "POP"]) {
          const preventDefault = jest.fn()
          mockBeforeRemoveListeners.forEach((listener) =>
            listener({ data: { action: { type } }, preventDefault }),
          )
          expect(preventDefault).not.toHaveBeenCalled()
        }
        expect(navigationDispatchMock).not.toHaveBeenCalledWith(
          expect.objectContaining({ type: "POP_TO" }),
        )
      })
    })
  })
})

describe("SendBitcoinConfirmationScreen — high-fee sheet (blink-wip#1323)", () => {
  const HIGH_FEE_SHEET_TEST_ID = "high-fee-sheet"
  let LL: ReturnType<typeof i18nObject>

  /** $100.00 to a Lightning address, settled in cents. */
  const lightningRoute = {
    key: "sendBitcoinConfirmationScreen",
    name: "sendBitcoinConfirmation",
    params: {
      paymentDetail:
        PaymentDetailsLightning.createLnurlPaymentDetails(defaultLightningParams),
    },
  } as const

  const onchainRoute = {
    ...lightningRoute,
    params: {
      paymentDetail: { ...lightningRoute.params.paymentDetail, paymentType: "onchain" },
    },
  } as unknown as typeof lightningRoute

  const quoteFee = (cents: number) =>
    mockUseFee.mockReturnValue({
      status: "set",
      amount: { amount: cents, currency: WalletCurrency.Usd, currencyCode: "USD" },
    })

  const renderReview = async (paymentRoute = lightningRoute) => {
    render(
      <ContextForScreen>
        <Intraledger route={paymentRoute as never} />
      </ContextForScreen>,
    )
    await flushEffects()
  }

  const highFeeSheet = () => screen.queryByTestId(HIGH_FEE_SHEET_TEST_ID)
  const sheetButton = (label: string) =>
    within(screen.getByTestId(HIGH_FEE_SHEET_TEST_ID)).getByText(label)

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    LL = i18nObject("en")
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: false,
      isReady: true,
      needsBackendAuth: false,
      wallets: [],
      status: "ready",
      accountType: "Custodial",
    })
    mockUseSendPayment.mockReturnValue({
      loading: false,
      hasAttemptedSend: false,
      sendPayment: sendPaymentMock,
    })
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 500000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 1000000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
  })

  it("opens once a Lightning fee of half the amount lands", async () => {
    quoteFee(5000)
    await renderReview()

    expect(highFeeSheet()).toBeTruthy()
    expect(sheetButton(LL.SendBitcoinScreen.highFeeSheet.title())).toBeTruthy()
    expect(sheetButton(LL.SendBitcoinScreen.highFeeSheet.acceptFee())).toBeTruthy()
  })

  it("opens on a self-custodial Lightning send too", async () => {
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: true,
      isReady: true,
      needsBackendAuth: false,
      wallets: [],
      status: "ready",
      accountType: "SelfCustodial",
    })
    quoteFee(5000)
    await renderReview()

    expect(highFeeSheet()).toBeTruthy()
  })

  it("opens once the fee is just over a quarter of the amount", async () => {
    quoteFee(2501)
    await renderReview()

    expect(highFeeSheet()).toBeTruthy()
  })

  it("stays closed while the fee is a quarter of the amount", async () => {
    // $25.00 of $100.00 is not "more than 25%".
    quoteFee(2500)
    await renderReview()

    expect(highFeeSheet()).toBeNull()
  })

  it("leaves an on-chain send alone, since amount entry already warned", async () => {
    quoteFee(5000)
    await renderReview(onchainRoute)

    expect(highFeeSheet()).toBeNull()
  })

  it("closes on Accept and leaves the slider free to send", async () => {
    quoteFee(5000)
    await renderReview()

    await act(async () => {
      fireEvent.press(sheetButton(LL.SendBitcoinScreen.highFeeSheet.acceptFee()))
    })
    await flushEffects()

    expect(highFeeSheet()).toBeNull()
    expect(lastSliderProps()?.disabled).toBe(false)
  })

  it("starts the send over on Cancel payment", async () => {
    quoteFee(5000)
    await renderReview()

    fireEvent.press(sheetButton(LL.SendBitcoinScreen.highFeeSheet.cancelPayment()))

    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    const action = reducer({
      index: 2,
      routes: ["Primary", "sendBitcoinDetails", "sendBitcoinConfirmation"].map(
        (name) => ({ key: `${name}-key`, name }),
      ),
    })
    expect(action.payload.routes.map(({ name }: { name: string }) => name)).toEqual([
      "Primary",
      "sendBitcoinDestination",
    ])
  })

  it("gives way to what blocks the send", async () => {
    // $100.00 plus a $50.00 fee is more than the wallet holds.
    mockUseSendBalances.mockReturnValue({
      btcWallet: {
        id: "btc-wallet-id",
        balance: 12000,
        walletCurrency: WalletCurrency.Btc,
      },
      usdWallet: {
        id: "usd-wallet-id",
        balance: 12000,
        walletCurrency: WalletCurrency.Usd,
      },
    })
    quoteFee(5000)
    await renderReview()

    expect(highFeeSheet()).toBeNull()
  })
})

describe("SendBitcoinConfirmationScreen — Sent and the screen reader", () => {
  let LL: ReturnType<typeof i18nObject>
  /** React Native's jest mock leaves `currentState` a function, never "active". */
  const mockedAppState = AppState as { currentState: unknown }
  const originalAppState = mockedAppState.currentState

  beforeEach(() => {
    LL = i18nObject("en")
    // Sent only plays where it can be seen; elsewhere it waits for the sender to return.
    mockedAppState.currentState = "active"
    jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {})
    jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear()
  })

  afterEach(() => {
    mockedAppState.currentState = originalAppState
    jest.restoreAllMocks()
  })

  /** Review turns into Sent in place: no new screen takes focus, and what dissolved is
   *  only invisible. */
  it("speaks Sent with the amount, and keeps a screen reader off what dissolved", async () => {
    sendPaymentMock.mockResolvedValueOnce({ status: "SUCCESS" })
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )
    const amount = screen.getByTestId(SEND_HERO_PRIMARY_TEST_ID).props.children

    answerMeasurements()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.receipt(), {
        includeHiddenElements: true,
      }),
    ).toBeTruthy()
    // The announcement goes out on the next tick.
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
    })

    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      LL.SendBitcoinConfirmationScreen.sentAnnouncement({ amount }),
    )
    expect(screen.queryByTestId("slider")).toBeNull()
    expect(screen.getByTestId("slider", { includeHiddenElements: true })).toBeTruthy()
  })
})

describe("SendBitcoinConfirmationScreen — Sent", () => {
  let LL: ReturnType<typeof i18nObject>
  /** React Native's jest mock leaves `currentState` a function, never "active". */
  const mockedAppState = AppState as { currentState: unknown }
  const originalAppState = mockedAppState.currentState

  beforeEach(() => {
    LL = i18nObject("en")
    mockedAppState.currentState = "active"
    sendPaymentMock.mockResolvedValue({ status: "SUCCESS" })
  })

  afterEach(() => {
    mockedAppState.currentState = originalAppState
    jest.restoreAllMocks()
  })

  const renderReview = () =>
    renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

  const slide = async () => {
    answerMeasurements()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  /** The view that takes `goneWhenSent`: the first one above the node that sets either
   *  screen reader's hiding prop. */
  const hidingWrapper = (node: ReturnType<typeof screen.getByTestId>) => {
    let at: typeof node | null = node
    while (at && at.props.importantForAccessibility === undefined) at = at.parent
    if (!at) throw new Error("no view above the node hides it from a screen reader")
    return at
  }

  /** The three things that dissolve into Sent: the back row, the details and the slider. */
  const dissolvingWrappers = () => [
    hidingWrapper(screen.getByLabelText("Go back", { includeHiddenElements: true })),
    hidingWrapper(
      screen.getByText(LL.SendBitcoinConfirmationScreen.feeLabel(), {
        includeHiddenElements: true,
      }),
    ),
    hidingWrapper(screen.getByTestId("slider", { includeHiddenElements: true })),
  ]

  const completedReset = () => {
    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    if (!reducer) throw new Error("no reset was dispatched")
    return reducer({ key: "root", index: 2, routes: [] }) as {
      type: string
      payload: { index: number; routes: Array<{ name: string; params?: unknown }> }
    }
  }

  it("keeps the back row, the details and the slider reachable on review", async () => {
    await renderReview()

    const wrappers = dissolvingWrappers()
    expect(wrappers).toHaveLength(3)
    wrappers.forEach((wrapper) => {
      expect(wrapper.props.accessibilityElementsHidden).toBe(false)
      expect(wrapper.props.importantForAccessibility).toBe("auto")
      expect(wrapper.props.pointerEvents).toBe("auto")
    })
  })

  /** VoiceOver reads `accessibilityElementsHidden`, TalkBack `importantForAccessibility`:
   *  each is checked by name, so dropping either one fails. */
  it("hides the back row, the details and the slider from both screen readers once sent", async () => {
    await renderReview()

    await slide()

    dissolvingWrappers().forEach((wrapper) => {
      expect(wrapper.props.accessibilityElementsHidden).toBe(true)
      expect(wrapper.props.importantForAccessibility).toBe("no-hide-descendants")
      expect(wrapper.props.pointerEvents).toBe("none")
    })
  })

  it("leaves the hero and the actions reachable once sent", async () => {
    await renderReview()

    await slide()
    await waitForSentActions()

    expect(screen.getByLabelText(LL.SendBitcoinConfirmationScreen.sent())).toBeTruthy()
    expect(screen.getByText(LL.SendBitcoinConfirmationScreen.receipt())).toBeTruthy()
    expect(screen.getByText(LL.common.close())).toBeTruthy()
  })

  it("shows no actions before the payment lands", async () => {
    await renderReview()

    expect(screen.queryByText(LL.SendBitcoinConfirmationScreen.receipt())).toBeNull()
    expect(screen.getByTestId(SEND_HERO_CAPTION_TEST_ID).props.children).toBe(
      "test@blink.sv",
    )
  })

  it("reads Sent in the hero and stays on review", async () => {
    await renderReview()

    await slide()

    expect(screen.getByTestId(SEND_HERO_CAPTION_TEST_ID).props.children).toBe(
      LL.SendBitcoinConfirmationScreen.sent(),
    )
    expect(navigationDispatchMock).not.toHaveBeenCalled()
    expect(navigationPopToTopMock).not.toHaveBeenCalled()
  })

  /** They mount with Sent but stay invisible for the first half second; a second touch
   *  near the slider must not open the receipt or leave before they appear. */
  it("keeps Receipt and Close out of reach until they start to appear", async () => {
    await renderReview()
    await slide()

    expect(sentActions().props.pointerEvents).toBe("none")
    expect(sentActions().props.accessibilityElementsHidden).toBe(true)
    expect(sentActions().props.importantForAccessibility).toBe("no-hide-descendants")
    await act(async () => {
      fireEvent.press(
        screen.getByText(LL.SendBitcoinConfirmationScreen.receipt(), {
          includeHiddenElements: true,
        }),
      )
      fireEvent.press(
        screen.getByText(LL.common.close(), { includeHiddenElements: true }),
      )
    })
    expect(navigationDispatchMock).not.toHaveBeenCalled()
    expect(navigationPopToTopMock).not.toHaveBeenCalled()

    await waitForSentActions()
    expect(sentActions().props.accessibilityElementsHidden).toBe(false)
    expect(sentActions().props.importantForAccessibility).toBe("auto")
    await pressSentAction(LL.SendBitcoinConfirmationScreen.receipt())
    expect(navigationDispatchMock).toHaveBeenCalledTimes(1)
  })

  /** The slider is hidden once Sent plays, so a return to review (the lock screen
   *  lifting) must not send screen reader focus to it. */
  it("stops aiming screen reader focus at the slider once sent", async () => {
    const focusTarget = jest.spyOn(
      InitialAccessibilityFocus,
      "useInitialAccessibilityFocus",
    )
    await renderReview()
    expect(focusTarget.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ current: expect.anything() }),
    )

    await slide()

    expect(focusTarget.mock.calls.at(-1)?.[0]).toBeUndefined()
  })

  it("buzzes as Sent starts, before anything navigates", async () => {
    await renderReview()

    await slide()

    expect(ReactNativeHapticFeedback.trigger).toHaveBeenCalledWith(
      "notificationSuccess",
      {
        ignoreAndroidSystemSettings: true,
      },
    )
    expect(navigationDispatchMock).not.toHaveBeenCalled()
  })

  it("opens the receipt from Receipt, over Home, skipping its success icon", async () => {
    await renderReview()
    await slide()

    await pressSentAction(LL.SendBitcoinConfirmationScreen.receipt())

    const reset = completedReset()
    expect(reset.type).toBe("RESET")
    expect(reset.payload.routes.map(({ name }) => name)).toEqual([
      "Primary",
      "sendBitcoinCompleted",
    ])
    expect(reset.payload.index).toBe(1)
    expect(reset.payload.routes[1].params).toMatchObject({
      status: "SUCCESS",
      hasShownSuccess: true,
    })
  })

  it("goes home from Close, with no receipt", async () => {
    await renderReview()
    await slide()

    await pressSentAction(LL.common.close())

    /** The Home tab by name: `popToTop` would keep the tab the send started from. */
    expect(navigationDispatchMock).toHaveBeenCalledTimes(1)
    expect(navigationDispatchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "POP_TO",
        payload: expect.objectContaining({
          name: "Primary",
          params: { screen: "Home" },
        }),
      }),
    )
    expect(navigationPopToTopMock).not.toHaveBeenCalled()
  })

  /** The hold's own timing is the hook's spec; this is that its end opens the receipt. */
  it("opens the receipt by itself once Sent has held", async () => {
    const setTimeoutSpy = jest.spyOn(global, "setTimeout")
    await renderReview()
    await slide()

    const hold = setTimeoutSpy.mock.calls.find(
      ([, delay]) =>
        typeof delay === "number" &&
        delay > SENT_HOLD_MS &&
        delay <= SENT_TIMELINE_MS + SENT_HOLD_MS,
    )
    expect(hold).toBeDefined()
    expect(navigationDispatchMock).not.toHaveBeenCalled()

    await act(async () => {
      ;(hold?.[0] as () => void)()
    })

    expect(completedReset().payload.routes.map(({ name }) => name)).toEqual([
      "Primary",
      "sendBitcoinCompleted",
    ])
  })
})

describe("a settled self-custodial send under the offline gate", () => {
  let LL: ReturnType<typeof i18nObject>
  const mockedAppState = AppState as { currentState: unknown }
  const originalAppState = mockedAppState.currentState

  const selfCustodialWallet = (status: ActiveWalletStatus) => ({
    isSelfCustodial: true,
    isReady: status === ActiveWalletStatus.Ready,
    needsBackendAuth: false,
    wallets: [],
    status,
    accountType: "self-custodial",
  })

  beforeEach(() => {
    LL = i18nObject("en")
    mockedAppState.currentState = "active"
    sendPaymentMock.mockResolvedValue({ status: "SUCCESS" })
    useActiveWalletMock.mockReturnValue(selfCustodialWallet(ActiveWalletStatus.Ready))
  })

  afterEach(() => {
    mockedAppState.currentState = originalAppState
    jest.restoreAllMocks()
  })

  const renderGated = async () => {
    const view = render(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={route} />
      </ContextForScreen>,
    )
    await waitFor(
      () => {
        expect(feeRow().getByText(settledFeeMatcher)).toBeTruthy()
      },
      { timeout: SETTLE_TIMEOUT_MS },
    )
    return view
  }

  const slide = async () => {
    answerMeasurements()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  const goOffline = (view: { rerender: (ui: React.ReactElement) => void }) => {
    useActiveWalletMock.mockReturnValue(selfCustodialWallet(ActiveWalletStatus.Offline))
    view.rerender(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={route} />
      </ContextForScreen>,
    )
  }

  it("still shows the offline notice before the payment lands", () => {
    useActiveWalletMock.mockReturnValue(selfCustodialWallet(ActiveWalletStatus.Offline))

    render(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={route} />
      </ContextForScreen>,
    )

    expect(screen.getByTestId("payment-offline-notice")).toBeTruthy()
    expect(screen.queryByTestId("slider")).toBeNull()
  })

  it("keeps Sent, and still opens the receipt, when the wallet goes offline during the hold", async () => {
    const view = await renderGated()
    await slide()
    goOffline(view)

    expect(screen.queryByTestId("payment-offline-notice")).toBeNull()
    expect(screen.getByTestId(SEND_HERO_CAPTION_TEST_ID).props.children).toBe(
      LL.SendBitcoinConfirmationScreen.sent(),
    )
    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.receipt(), {
        includeHiddenElements: true,
      }),
    ).toBeTruthy()

    await pressSentAction(LL.SendBitcoinConfirmationScreen.receipt())

    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    const reset = reducer({ key: "root", index: 2, routes: [] }) as {
      payload: { routes: Array<{ name: string; params?: { status?: string } }> }
    }
    expect(reset.payload.routes.map(({ name }) => name)).toEqual([
      "Primary",
      "sendBitcoinCompleted",
    ])
    expect(reset.payload.routes[1].params).toMatchObject({ status: "SUCCESS" })
  })

  /** The gate can win the race: the refresh marks the wallet offline while the send is
   *  still answering. The payment landed either way, so the receipt opens, with its own
   *  success icon, since Sent never played. */
  it("opens the receipt with its success icon when the gate dropped review before success", async () => {
    let answer: (result: { status: string }) => void = () => {}
    sendPaymentMock.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const view = await renderGated()
    answerMeasurements()
    act(() => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    goOffline(view)
    expect(screen.getByTestId("payment-offline-notice")).toBeTruthy()

    await act(async () => {
      answer({ status: "SUCCESS" })
    })

    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    const reset = reducer({ key: "root", index: 2, routes: [] }) as {
      payload: { routes: Array<{ name: string; params?: { hasShownSuccess?: boolean } }> }
    }
    expect(reset.payload.routes.map(({ name }) => name)).toEqual([
      "Primary",
      "sendBitcoinCompleted",
    ])
    expect(reset.payload.routes[1].params).toMatchObject({
      status: "SUCCESS",
      hasShownSuccess: false,
    })
  })

  /** A Lightning-address send whose answer comes after review has gone, either because
   *  the gate dropped it or because the sender left. */
  const lnurlRoute = {
    key: "sendBitcoinConfirmationScreen",
    name: "sendBitcoinConfirmation",
    params: {
      paymentDetail:
        PaymentDetailsLightning.createLnurlPaymentDetails(defaultLightningParams),
    },
  } as const

  const renderLnurlInFlight = async () => {
    let answer: (result: { status: string }) => void = () => {}
    sendPaymentMock.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const view = render(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={lnurlRoute} />
      </ContextForScreen>,
    )
    answerMeasurements()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    expect(sendPaymentMock).toHaveBeenCalledTimes(1)
    return { view, answer: (result: { status: string }) => answer(result) }
  }

  it("saves the Lightning address when the gate dropped review before success", async () => {
    const { view, answer } = await renderLnurlInFlight()
    useActiveWalletMock.mockReturnValue(selfCustodialWallet(ActiveWalletStatus.Offline))
    view.rerender(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={lnurlRoute} />
      </ContextForScreen>,
    )
    expect(screen.getByTestId("payment-offline-notice")).toBeTruthy()

    await act(async () => {
      answer({ status: "SUCCESS" })
    })

    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: defaultLightningParams.lnurl,
      isMerchant: false,
    })
    expect(navigationDispatchMock).toHaveBeenCalledTimes(1)
  })

  /** Back stays open while the send is answering. Once the sender has left, a late
   *  success must not reset the stack under whatever they opened next. */
  it("leaves navigation alone, and still saves the Lightning address, when the sender left before success", async () => {
    const { view, answer } = await renderLnurlInFlight()
    view.unmount()

    await act(async () => {
      answer({ status: "SUCCESS" })
    })

    expect(navigationDispatchMock).not.toHaveBeenCalled()
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
    expect(saveLnAddressContactMock).toHaveBeenCalledWith({
      paymentType: "lnurl",
      destination: defaultLightningParams.lnurl,
      isMerchant: false,
    })
  })

  it("leaves navigation alone, and still saves the Lightning address, when the sender left before pending", async () => {
    const { view, answer } = await renderLnurlInFlight()
    view.unmount()

    await act(async () => {
      answer({ status: "PENDING" })
    })

    expect(navigationDispatchMock).not.toHaveBeenCalled()
    expect(saveLnAddressContactMock).toHaveBeenCalledTimes(1)
  })

  it("opens the pending screen when the gate dropped review before pending", async () => {
    const { view, answer } = await renderLnurlInFlight()
    useActiveWalletMock.mockReturnValue(selfCustodialWallet(ActiveWalletStatus.Offline))
    view.rerender(
      <ContextForScreen>
        <SendBitcoinConfirmationGated route={lnurlRoute} />
      </ContextForScreen>,
    )
    expect(screen.getByTestId("payment-offline-notice")).toBeTruthy()

    await act(async () => {
      answer({ status: "PENDING" })
    })

    const reducer = navigationDispatchMock.mock.calls
      .map(([action]) => action)
      .find((action) => typeof action === "function")
    const reset = reducer({ key: "root", index: 2, routes: [] }) as {
      payload: { routes: Array<{ name: string; params?: { status?: string } }> }
    }
    expect(reset.payload.routes[1]).toMatchObject({ name: "sendBitcoinPending" })
  })

  it("keeps Sent when the wallet goes offline during a screen-reader hold", async () => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true)
    const view = await renderGated()
    await act(async () => {})
    await slide()
    goOffline(view)

    expect(screen.queryByTestId("payment-offline-notice")).toBeNull()
    expect(
      screen.getByText(LL.SendBitcoinConfirmationScreen.receipt(), {
        includeHiddenElements: true,
      }),
    ).toBeTruthy()
    expect(
      screen.getByText(LL.common.close(), { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(navigationDispatchMock).not.toHaveBeenCalled()
  })
})

describe("SendBitcoinConfirmationScreen, a self-custodial send that did not go out", () => {
  const outcomeUnknownText = /This payment may already have gone through/i
  const earlierPaymentText =
    /Your earlier payment to this destination already went through/i
  const sendAnywayLabel = "I checked my history, send anyway"

  const renderAndSlide = async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    await closeSheet()
  }

  /** The error sheet opens over review; its scrim closes it, back to the error inline. */
  const closeSheet = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true }))
    })
  }

  beforeEach(() => {
    loadLocale("en")
  })

  it("sends again once the sender chose to send anyway, after releasing the destination", async () => {
    const sendAnyway = jest.fn()
    sendPaymentMock
      .mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.OutcomeUnknown,
        extraInfo: { checkHistory: true, sendAnyway },
      })
      .mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.NetworkError,
      })

    await renderAndSlide()
    expect(screen.getByText(outcomeUnknownText)).toBeTruthy()

    await act(async () => {
      fireEvent.press(screen.getByText(sendAnywayLabel))
    })

    expect(sendAnyway).toHaveBeenCalledTimes(1)
    expect(sendPaymentMock).toHaveBeenCalledTimes(2)
    expect(sendAnyway.mock.invocationCallOrder[0]).toBeLessThan(
      sendPaymentMock.mock.invocationCallOrder[1],
    )
    expect(screen.queryByText(outcomeUnknownText)).toBeNull()
    expect(screen.queryByText(sendAnywayLabel)).toBeNull()
  })

  it("offers to look at the earlier payment that went through for another amount", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: SelfCustodialErrorCode.EarlierPaymentFound,
      extraInfo: { earlierPaymentId: "p-earlier" },
    })

    await renderAndSlide()

    expect(screen.getByText(earlierPaymentText)).toBeTruthy()
    expect(screen.getByText("View transaction")).toBeTruthy()
  })

  it("drops the offer once the next attempt starts", async () => {
    sendPaymentMock
      .mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.OutcomeUnknown,
        extraInfo: { checkHistory: true, sendAnyway: jest.fn() },
      })
      .mockResolvedValueOnce({
        status: "FAILURE",
        errorsMessage: SelfCustodialErrorCode.NetworkError,
      })

    await renderAndSlide()
    expect(screen.getByText(sendAnywayLabel)).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
    await closeSheet()

    expect(screen.queryByText(sendAnywayLabel)).toBeNull()
    // A network failure after the send may still have moved money (#4343's copy).
    expect(
      screen.getByText(
        i18nObject("en").SendBitcoinConfirmationScreen.paymentMayStillLand(),
      ),
    ).toBeTruthy()
  })
})

describe("SendBitcoinConfirmationScreen — amount slider hint", () => {
  const sendWith = async (
    outcome: Record<string, unknown>,
    { usedAmountSlider }: { usedAmountSlider?: boolean } = {},
  ) => {
    const { createLnurlPaymentDetails } = PaymentDetailsLightning
    sendPaymentMock.mockResolvedValueOnce(outcome)

    render(
      <ContextForScreen>
        <LightningLnURL
          route={{
            key: "sendBitcoinConfirmationScreen",
            name: "sendBitcoinConfirmation",
            params: {
              paymentDetail: createLnurlPaymentDetails(defaultLightningParams),
              usedAmountSlider,
            },
          }}
        />
      </ContextForScreen>,
    )

    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  /** Whether any write to persistent state set the slider as learned. */
  const markedLearned = () =>
    mockUpdatePersistentState.mock.calls.some(
      ([update]) =>
        typeof update === "function" &&
        update({ schemaVersion: 23, galoyInstance: { id: "Main" }, galoyAuthToken: "" })
          ?.hasLearnedAmountSlider === true,
    )

  it("retires the hint when a slid send succeeds", async () => {
    await sendWith({ status: "SUCCESS", extraInfo: {} }, { usedAmountSlider: true })

    expect(markedLearned()).toBe(true)
  })

  it("retires the hint when a slid send is pending, as most on-chain sends answer", async () => {
    await sendWith({ status: "PENDING", extraInfo: {} }, { usedAmountSlider: true })

    expect(markedLearned()).toBe(true)
  })

  it("keeps the hint when the amount was typed", async () => {
    await sendWith({ status: "SUCCESS", extraInfo: {} })

    expect(markedLearned()).toBe(false)
  })

  it("keeps the hint when a slid send fails", async () => {
    await sendWith(
      { status: "FAILURE", errorsMessage: "boom" },
      { usedAmountSlider: true },
    )

    expect(markedLearned()).toBe(false)
  })
})

describe("SendBitcoinConfirmationScreen, a custodial send the guard held back", () => {
  let LL: ReturnType<typeof i18nObject>

  const renderAndSlide = async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("slider"))
    })
  }

  const sheetButton = (label: string) =>
    within(screen.getByTestId(ERROR_SHEET_TEST_ID)).queryByText(label)

  beforeEach(() => {
    loadLocale("en")
    LL = i18nObject("en")
  })

  it("hands the send hook the send on review, as the guard remembers it", async () => {
    await renderSettled(
      <ContextForScreen>
        <Intraledger route={route} />
      </ContextForScreen>,
    )

    const [, keyRef, draftAttempt] = mockUseSendPayment.mock.calls.at(-1) ?? []
    expect(keyRef).toBe(paymentDetail.idempotencyKeyRef)
    expect(draftAttempt()).toEqual({
      destination: "test",
      target: { kind: "user", recipientWalletId: "testid", username: "test" },
      sendingWalletId: btcSendingWalletDescriptor.id,
      request: {
        entered: `${testAmount.currencyCode}:${testAmount.amount}`,
        settlement: `${paymentDetail.settlementAmount.currency}:${paymentDetail.settlementAmount.amount}`,
      },
    })
  })

  it("shows the earlier payment that went through for another amount", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: SendAttemptRefusal.EarlierPaymentFound,
      extraInfo: { earlierPaymentId: "tx-earlier" },
    })

    await renderAndSlide()

    expectInlineAndInSheet(LL.SelfCustodialError.earlierPaymentFound())
    expect(screen.getByText(LL.common.viewTransaction())).toBeTruthy()
    expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
  })

  it("points at the history, with no way past it, when it can't be read", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: SendAttemptRefusal.HistoryUnreadable,
      extraInfo: { checkHistory: true },
    })

    await renderAndSlide()

    expectInlineAndInSheet(LL.SelfCustodialError.outcomeUnknown())
    expect(screen.getByText(LL.TransactionScreen.transactionHistoryTitle())).toBeTruthy()
    expect(screen.queryByText(LL.SendBitcoinConfirmationScreen.sendAnyway())).toBeNull()
  })

  it("asks to wait while an earlier attempt may still land", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: SendAttemptRefusal.MayStillLand,
    })

    await renderAndSlide()

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.paymentMayStillLand())
    expect(sheetButton(LL.SendBitcoinConfirmationScreen.home())).toBeTruthy()
  })

  it("offers to start over when the send could not be made safe, as nothing went out", async () => {
    sendPaymentMock.mockResolvedValueOnce({
      status: "FAILURE",
      errorsMessage: SendAttemptRefusal.NotStarted,
    })

    await renderAndSlide()

    expectInlineAndInSheet(LL.SendBitcoinConfirmationScreen.somethingWentWrong())
    expect(sheetButton(LL.SendBitcoinConfirmationScreen.tryAgain())).toBeTruthy()
  })
})
