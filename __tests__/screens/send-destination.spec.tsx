import React from "react"
import { AccessibilityInfo, StyleSheet, View } from "react-native"
import { it } from "@jest/globals"

import { act, fireEvent, render, screen, within } from "@testing-library/react-native"

import { loadLocale } from "@app/i18n/i18n-util.sync"
import { INITIAL_FOCUS_DELAY_MS } from "@app/hooks/use-initial-accessibility-focus"
import { i18nObject } from "@app/i18n/i18n-util"
import SendBitcoinDestinationScreen from "@app/screens/send-bitcoin-screen/send-bitcoin-destination-screen"
import {
  DestinationDirection,
  InvalidDestinationReason,
  ParseDestinationResult,
} from "@app/screens/send-bitcoin-screen/payment-destination/index.types"
import { parseDestination } from "@app/screens/send-bitcoin-screen/payment-destination"
import { LnUrlPayServiceResponse, Satoshis } from "lnurl-pay"

import {
  InvalidIntraledgerReason,
  InvalidOnchainDestinationReason,
  ParsedPaymentDestination,
  PaymentType,
} from "@blinkbitcoin/blink-client"

import Clipboard from "@react-native-clipboard/clipboard"

import { ContextForScreen } from "./helper"
import { flushEffects } from "../helpers/flush-effects"

const mockNavigate = jest.fn()
const mockReplace = jest.fn()

type MockedContact = {
  id: string
  handle: string
  username: string | null
  alias: string | null
  transactionsCount: number
}

type MockedDestinationData = {
  globals: { network: string }
  me: {
    id: string
    defaultAccount: {
      id: string
      wallets: Array<{ id: string }>
    }
    contacts: MockedContact[]
  }
}

const flushAsync = async () => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        resolve()
      }, 0)
    })
  })
}

// react-native-modal animates its mount/unmount via RN Animated timers; let those
// settle inside act() so their trailing setState doesn't fire outside act between tests.
const settleModalAnimations = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 400)
    })
  })
}

let mockedDestinationData: MockedDestinationData = {
  globals: { network: "mainnet" },
  me: {
    id: "mocked-user-id",
    defaultAccount: {
      id: "mocked-account-id",
      wallets: [{ id: "btc-wallet-id" }],
    },
    contacts: [],
  },
}

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useSendBitcoinDestinationQuery: jest.fn(() => ({
    loading: false,
    data: mockedDestinationData,
  })),
  useRealtimePriceQuery: jest.fn(() => ({})),
  useAccountDefaultWalletLazyQuery: jest.fn(() => [jest.fn()]),
}))

jest.mock("@app/screens/send-bitcoin-screen/payment-destination", () => ({
  ...jest.requireActual("@app/screens/send-bitcoin-screen/payment-destination"),
  parseDestination: jest.fn(),
}))

jest.mock("@app/hooks/use-device-location", () => ({
  __esModule: true,
  default: () => ({ countryCode: "SV", loading: false }),
}))

jest.mock("@app/hooks/use-app-config", () => ({
  useAppConfig: () => ({
    appConfig: {
      galoyInstance: { lnAddressHostname: "blink.sv", name: "Blink" },
    },
  }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({ displayCurrency: "USD" }),
}))

jest.mock("@react-native-clipboard/clipboard", () => ({
  getString: jest.fn(() => Promise.resolve("clipboard")),
  setString: jest.fn(),
}))

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    navigate: mockNavigate,
    replace: mockReplace,
    setParams: jest.fn(),
  }),
  useFocusEffect: (callback: () => undefined | (() => void)) => {
    const { useEffect } = jest.requireActual("react")
    useEffect(callback, [callback])
  },
}))

const activeWalletWallets = [
  {
    id: "btc-wallet-id",
    walletCurrency: "BTC",
    balance: { currency: "BTC", currencyCode: "BTC", amount: 0 },
  },
]
const useActiveWalletMock = jest.fn(() => ({
  isSelfCustodial: false,
  isReady: true,
  needsBackendAuth: false,
  wallets: activeWalletWallets,
  status: "ready",
  accountType: "Custodial",
}))
jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => useActiveWalletMock(),
}))

const useSelfCustodialWalletMock = jest.fn(() => ({ sdk: undefined }))
jest.mock("@app/self-custodial/providers/wallet", () => ({
  useSelfCustodialWallet: () => useSelfCustodialWalletMock(),
}))

const useScanContextMock = jest.fn(() => ({
  myWalletIds: ["btc-wallet-id"],
  bitcoinNetwork: "mainnet",
  lnurlDomains: ["blink.sv", "blink.sv", "pay.blink.sv", "pay.bbw.sv"],
}))
jest.mock("@app/hooks/use-scan-context", () => ({
  useScanContext: () => useScanContextMock(),
}))

const mockIsIssuedOnchainAddressOf = jest.fn()
jest.mock("@app/self-custodial/storage/onchain-address-history", () => ({
  ...jest.requireActual("@app/self-custodial/storage/onchain-address-history"),
  isIssuedOnchainAddressOf: (...args: unknown[]) => mockIsIssuedOnchainAddressOf(...args),
}))

jest.mock("@app/self-custodial/payment-details/wrap-destination", () => ({
  wrapDestination: jest.fn(
    (result: ParseDestinationResult): ParseDestinationResult => result,
  ),
}))

const sendBitcoinDestination = {
  name: "sendBitcoinDestination",
  key: "sendBitcoinDestination",
  params: {
    payment: "",
    username: "",
  },
} as const

const getResponderByLabel = (label: string) => {
  const responders = screen
    .UNSAFE_getAllByType(View)
    .filter((node) => typeof node.props.onResponderRelease === "function")
  const match = responders.find((node) => within(node).queryByLabelText(label))
  if (!match) {
    throw new Error(`Responder not found for label: ${label}`)
  }
  return match
}

// eslint-disable-next-line max-lines-per-function
describe("SendBitcoinDestinationScreen", () => {
  let LL: ReturnType<typeof i18nObject>
  const parseDestinationMock = parseDestination as jest.MockedFunction<
    typeof parseDestination
  >

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    LL = i18nObject("en")
    useActiveWalletMock.mockReturnValue({
      isSelfCustodial: false,
      isReady: true,
      needsBackendAuth: false,
      wallets: activeWalletWallets,
      status: "ready",
      accountType: "Custodial",
    })
    useSelfCustodialWalletMock.mockReturnValue({ sdk: undefined })
    useScanContextMock.mockReturnValue({
      myWalletIds: ["btc-wallet-id"],
      bitcoinNetwork: "mainnet",
      lnurlDomains: ["blink.sv", "blink.sv", "pay.blink.sv", "pay.bbw.sv"],
    })
    mockedDestinationData = {
      globals: { network: "mainnet" },
      me: {
        id: "mocked-user-id",
        defaultAccount: {
          id: "mocked-account-id",
          wallets: [{ id: "btc-wallet-id" }],
        },
        contacts: [],
      },
    }
  })

  const createLnurlPayParams = (identifier: string): LnUrlPayServiceResponse => ({
    callback: "https://example.com/callback",
    fixed: true,
    min: 0 as Satoshis,
    max: 2000 as Satoshis,
    domain: "example.com",
    metadata: [
      ["text/plain", "description"],
      ["image/png;base64", "base64EncodedImage"],
    ],
    metadataHash: "mocked_metadata_hash",
    identifier,
    description: "mocked_description",
    image: "mocked_image_url",
    commentAllowed: 140,
    rawData: {},
  })

  const createUsernameDoesNotExistResult = (handle: string): ParseDestinationResult => {
    const invalidPaymentDestination: ParsedPaymentDestination = {
      valid: false,
      paymentType: PaymentType.Intraledger,
      invalidReason: InvalidIntraledgerReason.WrongDomain,
      handle,
    }

    return {
      valid: false,
      invalidReason: InvalidDestinationReason.UsernameDoesNotExist,
      invalidPaymentDestination,
    }
  }

  const createInvalidAmountResult = (): ParseDestinationResult => {
    const invalidPaymentDestination: ParsedPaymentDestination = {
      valid: false,
      paymentType: PaymentType.Onchain,
      invalidReason: InvalidOnchainDestinationReason.InvalidAmount,
    }

    return {
      valid: false,
      invalidReason: InvalidDestinationReason.InvalidAmount,
      invalidPaymentDestination,
    }
  }

  const createOwnOnchainAddressResult = (): ParseDestinationResult => ({
    valid: false,
    invalidReason: InvalidDestinationReason.OwnOnchainAddress,
    invalidPaymentDestination: {
      valid: true,
      paymentType: PaymentType.Onchain,
      address: "bc1pown",
    },
  })

  it.each([
    {
      name: "shows confirm modal for a new phone destination",
      contacts: [],
      shouldShowModal: true,
    },
    {
      name: "does not show confirm modal for a known phone destination",
      contacts: [
        {
          id: "contact-id",
          handle: "+50370000000",
          username: "+50370000000",
          alias: null,
          transactionsCount: 1,
        },
      ],
      shouldShowModal: false,
    },
  ])("$name", async ({ contacts, shouldShowModal }) => {
    mockedDestinationData = {
      ...mockedDestinationData,
      me: {
        ...mockedDestinationData.me,
        contacts,
      },
    }

    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams("+50370000000"),
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText("telephoneNumber"), "70000000")
    await flushAsync()
    fireEvent.press(screen.getByLabelText(LL.common.next()))
    await flushAsync()

    const modalTitle = LL.SendBitcoinDestinationScreen.confirmUsernameModal.title()

    if (shouldShowModal) {
      expect(await screen.findByText(modalTitle)).toBeTruthy()
      await settleModalAnimations()
      return
    }
    expect(screen.queryByText(modalTitle)).toBeNull()

    await flushEffects()
  })

  it("strips domain from LNURL identifier to prevent doubled @blink.sv in confirm modal", async () => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams("+50370000000@blink.sv"),
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText("telephoneNumber"), "70000000")
    await flushAsync()
    fireEvent.press(screen.getByLabelText(LL.common.next()))
    await flushAsync()

    expect(
      await screen.findByText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.title(),
      ),
    ).toBeTruthy()

    // The checkbox label should show +50370000000@blink.sv (single domain),
    // NOT +50370000000@blink.sv@blink.sv (doubled domain)
    expect(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.checkBox({
          lnAddress: "+50370000000@blink.sv",
        }),
      ),
    ).toBeTruthy()

    await settleModalAnimations()
  })

  it.each([
    {
      name: "shows invalid phone error for malformed numbers",
      input: "123",
      shouldCallParse: false,
      expectedError: "invalid",
    },
    {
      name: "accepts valid phone numbers",
      input: "70000000",
      shouldCallParse: true,
      expectedError: "none",
    },
  ])("$name", async ({ input, shouldCallParse, expectedError }) => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams(input),
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText("telephoneNumber"), input)
    await flushAsync()
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    if (expectedError === "invalid") {
      expect(
        await screen.findByText(LL.SendBitcoinDestinationScreen.invalidPhoneNumber()),
      ).toBeTruthy()
    }
    if (expectedError === "none") {
      expect(
        screen.queryByText(LL.SendBitcoinDestinationScreen.invalidPhoneNumber()),
      ).toBeNull()
    }
    if (shouldCallParse) {
      expect(parseDestinationMock).toHaveBeenCalled()
      await flushEffects()
      return
    }
    expect(parseDestinationMock).not.toHaveBeenCalled()

    await flushEffects()
  })

  it.each([
    {
      name: "rejects phone numbers in the search input",
      input: "123456",
      expectPhoneNotAllowed: true,
    },
    {
      name: "accepts usernames in the search input",
      input: "newuser",
      expectPhoneNotAllowed: false,
    },
    {
      // https://github.com/blinkbitcoin/blink-wip/issues/917 — the local part
      // is a valid phone number for the detected country (SV in this suite),
      // but user@domain input must be treated as a lightning address
      name: "accepts lightning addresses whose local part is a valid phone number",
      input: "70000000@bitzed.xyz",
      expectPhoneNotAllowed: false,
    },
    {
      name: "accepts lightning addresses with alphanumeric local parts",
      input: "u66474248@rurbit.mooo.com",
      expectPhoneNotAllowed: false,
    },
  ])("$name", async ({ input, expectPhoneNotAllowed }) => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: input,
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText(LL.SendBitcoinScreen.placeholder()), input)
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    const phoneNotAllowed = LL.SendBitcoinDestinationScreen.phoneNotAllowed()

    if (expectPhoneNotAllowed) {
      expect(await screen.findByText(phoneNotAllowed)).toBeTruthy()
      expect(parseDestinationMock).not.toHaveBeenCalled()
      await flushEffects()
      return
    }
    expect(screen.queryByText(phoneNotAllowed)).toBeNull()
    expect(parseDestinationMock).toHaveBeenCalled()

    await flushEffects()
  })

  it("routes a tapped phone-number contact into the phone flow", async () => {
    mockedDestinationData = {
      ...mockedDestinationData,
      me: {
        ...mockedDestinationData.me,
        contacts: [
          {
            id: "contact-id",
            handle: "+50370000000",
            username: "+50370000000",
            alias: null,
            transactionsCount: 1,
          },
        ],
      },
    }
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams("+50370000000"),
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )
    await flushAsync()

    fireEvent.press(screen.getByText("+50370000000@blink.sv"))
    await flushAsync()

    // the phone contact is validated as its international phone number,
    // not as handle@domain
    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "+50370000000" }),
    )
  })

  it("treats a tapped lightning-address contact as a lightning address", async () => {
    mockedDestinationData = {
      ...mockedDestinationData,
      me: {
        ...mockedDestinationData.me,
        contacts: [
          {
            id: "contact-id",
            handle: "70000000@bitzed.xyz",
            username: null,
            alias: null,
            transactionsCount: 1,
          },
        ],
      },
    }
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams("70000000@bitzed.xyz"),
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )
    await flushAsync()

    fireEvent.press(screen.getByText("70000000@bitzed.xyz"))
    await flushAsync()

    // the phone-valid local part must not divert the contact into the phone flow
    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "70000000@bitzed.xyz" }),
    )
  })

  it("validates a lightning address handed over via route params as a destination", async () => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Lnurl,
        lnurl: "lnurl",
        isMerchant: false,
        lnurlParams: createLnurlPayParams("70000000@bitzed.xyz"),
      },
      createPaymentDetail: jest.fn(),
    })

    const { rerender } = render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )
    // let the phone input publish its detected country before the param arrives,
    // mirroring a QR scan handoff on a fully mounted screen
    await flushAsync()

    rerender(
      <ContextForScreen>
        <SendBitcoinDestinationScreen
          route={{
            ...sendBitcoinDestination,
            params: { payment: "70000000@bitzed.xyz", username: "" },
          }}
        />
      </ContextForScreen>,
    )
    await flushAsync()

    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "70000000@bitzed.xyz" }),
    )
  })

  it("routes a phone number handed over via route params to the phone input", async () => {
    const { rerender } = render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )
    await flushAsync()

    rerender(
      <ContextForScreen>
        <SendBitcoinDestinationScreen
          route={{
            ...sendBitcoinDestination,
            params: { payment: "+50370000000", username: "" },
          }}
        />
      </ContextForScreen>,
    )
    await flushAsync()

    expect(parseDestinationMock).not.toHaveBeenCalled()
    // the phone input shows the national number; +503 lives in the country picker
    expect(screen.getByLabelText("telephoneNumber").props.value).toBe("70000000")
  })

  it.each([
    {
      name: "shows username does not exist error",
      input: "missinguser",
      result: createUsernameDoesNotExistResult("missinguser"),
      expectedText: (ll: ReturnType<typeof i18nObject>) =>
        ll.SendBitcoinDestinationScreen.usernameDoesNotExist({
          lnAddress: "missinguser@blink.sv",
          bankName: "Blink",
        }),
    },
    {
      name: "shows invalid amount error",
      input: "btc:invalid",
      result: createInvalidAmountResult(),
      expectedText: (ll: ReturnType<typeof i18nObject>) =>
        ll.SendBitcoinDestinationScreen.invalidAmount(),
    },
    {
      name: "shows the on-chain self-payment error for the wallet's own address",
      input: "bc1pown",
      result: createOwnOnchainAddressResult(),
      expectedText: (ll: ReturnType<typeof i18nObject>) =>
        ll.SendBitcoinDestinationScreen.ownOnchainAddress(),
    },
  ])("$name", async ({ input, result, expectedText }) => {
    parseDestinationMock.mockResolvedValue(result)

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText(LL.SendBitcoinScreen.placeholder()), input)
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(await screen.findByText(expectedText(LL))).toBeTruthy()
  })

  it("starts screen reader focus on the destination field", async () => {
    // react-native's jest mocks: no screen reader by default, and no focus sent.
    const isScreenReaderEnabled = jest.mocked(AccessibilityInfo.isScreenReaderEnabled)
    const sendAccessibilityEvent = jest.mocked(AccessibilityInfo.sendAccessibilityEvent)
    isScreenReaderEnabled.mockResolvedValue(true)

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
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
        (node as unknown as { props: { accessibilityLabel?: string } }).props
          .accessibilityLabel,
    )
    expect(focused).toEqual([LL.SendBitcoinScreen.placeholder()])
    isScreenReaderEnabled.mockResolvedValue(false)
  })

  it("validates clipboard content when pasting into the search input", async () => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: "clipboard",
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    const searchResponder = getResponderByLabel(LL.SendBitcoinScreen.placeholder())
    const pasteButton = within(searchResponder).getByText(LL.common.paste())
    fireEvent.press(pasteButton)

    await flushAsync()
    await flushAsync()

    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "clipboard", displayCurrency: "USD" }),
    )

    await flushEffects()
  })

  it("trims pasted clipboard content before validating", async () => {
    // distinct from the module mock's default "clipboard" so a missing Once
    // override cannot satisfy the assertions below
    jest.mocked(Clipboard.getString).mockResolvedValueOnce("\t paddedclip \n")
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: "paddedclip",
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    const searchResponder = getResponderByLabel(LL.SendBitcoinScreen.placeholder())
    const pasteButton = within(searchResponder).getByText(LL.common.paste())
    fireEvent.press(pasteButton)

    await flushAsync()
    await flushAsync()

    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "paddedclip" }),
    )
    // the input box shows the cleaned value, not the raw clipboard content
    expect(screen.getByLabelText(LL.SendBitcoinScreen.placeholder()).props.value).toBe(
      "paddedclip",
    )

    await flushEffects()
    await settleModalAnimations()
  })

  it("trims a typed destination with surrounding whitespace when pressing next", async () => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: "alice",
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      "  alice  ",
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()
    await flushAsync()

    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "alice" }),
    )
    // the valid result must survive the reducer's unparsedDestination echo
    // check even though state still holds the untrimmed typed value — the
    // confirm-username modal appearing proves it was not silently dropped
    expect(
      await screen.findByText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.title(),
      ),
    ).toBeTruthy()

    await settleModalAnimations()
  })

  it("navigates merchant choices to the merchant selection screen", async () => {
    const merchants = [
      {
        id: "blink-boltz-usdc-arbitrum",
        lnurl: "0x52908400098527886E0F7030069857D2E4169EE7+USDC+Arbitrum@swap.blink.sv",
        category: "swap" as const,
        title: "USDC Arbitrum",
        description: "Swap sats to USDC on Arbitrum",
        companyName: "Boltz",
        termsUrl: "https://boltz.exchange/terms",
      },
      {
        id: "blink-boltz-usdt-ethereum",
        lnurl: "0x52908400098527886E0F7030069857D2E4169EE7+USDT+Ethereum@swap.blink.sv",
        category: "swap" as const,
        title: "USDT Ethereum",
        description: "Swap sats to USDT on Ethereum",
        companyName: "Boltz",
        termsUrl: "https://boltz.exchange/terms",
      },
    ]

    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        paymentType: "merchant",
        merchants,
      },
    } as ParseDestinationResult)

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      "0x52908400098527886E0F7030069857D2E4169EE7",
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(mockNavigate).toHaveBeenCalledWith("merchantSelection", { merchants })
    expect(mockReplace).not.toHaveBeenCalledWith("merchantSelection", expect.anything())
    expect(mockNavigate).not.toHaveBeenCalledWith("sendBitcoinDetails", expect.anything())
  })

  it.each([
    {
      name: "switches focus to phone when tapping paste on the disabled phone input",
      triggerLabel: "telephoneNumber",
      initialInputLabel: "search",
      initialValue: "alice",
      expectedClearedLabel: "search",
    },
    {
      name: "switches focus to search when tapping paste on the disabled search input",
      triggerLabel: "search",
      initialInputLabel: "phone",
      initialValue: "70000000",
      expectedClearedLabel: "phone",
    },
  ])(
    "$name",
    async ({ triggerLabel, initialInputLabel, initialValue, expectedClearedLabel }) => {
      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
        </ContextForScreen>,
      )

      const searchInput = screen.getByLabelText(LL.SendBitcoinScreen.placeholder())
      const phoneInput = screen.getByLabelText("telephoneNumber")

      if (initialInputLabel === "search") {
        fireEvent.changeText(searchInput, initialValue)
      }
      if (initialInputLabel === "phone") {
        fireEvent.changeText(phoneInput, initialValue)
      }

      await flushAsync()

      const responderLabel =
        triggerLabel === "search" ? LL.SendBitcoinScreen.placeholder() : "telephoneNumber"
      const responder = getResponderByLabel(responderLabel)

      fireEvent(responder, "onResponderRelease")

      await flushAsync()

      if (expectedClearedLabel === "search") {
        expect(searchInput.props.value).toBe("")
        return
      }
      expect(phoneInput.props.value).toBe("")
    },
  )

  it("shows confirm modal only once for the same destination", async () => {
    const handle = "newuser"
    const lnAddress = `${handle}@blink.sv`

    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle,
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      handle,
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(
      await screen.findByText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.title(),
      ),
    ).toBeTruthy()

    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.checkBox({
          lnAddress,
        }),
      ),
    )
    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.confirmButton(),
      ),
    )

    await flushAsync()

    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(
      screen.queryByText(LL.SendBitcoinDestinationScreen.confirmUsernameModal.title()),
    ).toBeNull()

    await settleModalAnimations()
  })

  it("shows confirm modal again for a different destination", async () => {
    const firstHandle = "newuser"
    const secondHandle = "anotheruser"

    parseDestinationMock.mockImplementation(({ rawInput }) =>
      Promise.resolve({
        valid: true,
        destinationDirection: DestinationDirection.Send,
        validDestination: {
          valid: true,
          paymentType: PaymentType.Intraledger,
          handle: rawInput,
          walletId: "wallet-id",
        },
        createPaymentDetail: jest.fn(),
      }),
    )

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      firstHandle,
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.checkBox({
          lnAddress: `${firstHandle}@blink.sv`,
        }),
      ),
    )
    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.confirmButton(),
      ),
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      secondHandle,
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(
      await screen.findByText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.title(),
      ),
    ).toBeTruthy()

    await settleModalAnimations()
  })

  it("does not show confirm modal for a known contact", async () => {
    const knownHandle = "existinguser"
    mockedDestinationData = {
      ...mockedDestinationData,
      me: {
        ...mockedDestinationData.me,
        contacts: [
          {
            id: "contact-id",
            handle: knownHandle,
            username: knownHandle,
            alias: null,
            transactionsCount: 1,
          },
        ],
      },
    }
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: knownHandle,
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      knownHandle,
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    expect(
      screen.queryByText(LL.SendBitcoinDestinationScreen.confirmUsernameModal.title()),
    ).toBeNull()
  })

  it("requires confirmation checkbox before enabling confirm button", async () => {
    const handle = "newuser"
    const lnAddress = `${handle}@blink.sv`

    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle,
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(
      screen.getByLabelText(LL.SendBitcoinScreen.placeholder()),
      handle,
    )
    fireEvent.press(screen.getByLabelText(LL.common.next()))

    await flushAsync()

    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.confirmButton(),
      ),
    )

    expect(
      await screen.findByText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.title(),
      ),
    ).toBeTruthy()

    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.checkBox({
          lnAddress,
        }),
      ),
    )

    fireEvent.press(
      screen.getByLabelText(
        LL.SendBitcoinDestinationScreen.confirmUsernameModal.confirmButton(),
      ),
    )

    expect(
      screen.queryByText(LL.SendBitcoinDestinationScreen.confirmUsernameModal.title()),
    ).toBeNull()

    await settleModalAnimations()
  })

  describe("deep link payment processing (processedPaymentRef)", () => {
    const createRouteWithPayment = (payment: string) =>
      ({
        ...sendBitcoinDestination,
        params: {
          ...sendBitcoinDestination.params,
          payment,
        },
      }) as typeof sendBitcoinDestination

    const setupParseDestinationMock = (
      mock: jest.MockedFunction<typeof parseDestination>,
    ) => {
      mock.mockResolvedValue({
        valid: true,
        destinationDirection: DestinationDirection.Send,
        validDestination: {
          valid: true,
          paymentType: PaymentType.Intraledger,
          handle: "testuser",
          walletId: "wallet-id",
        },
        createPaymentDetail: jest.fn(),
      })
    }

    it("processes route.params.payment on initial render", async () => {
      setupParseDestinationMock(parseDestinationMock)

      const route = createRouteWithPayment("lnurl1testpayment123")

      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={route} />
        </ContextForScreen>,
      )

      await flushAsync()

      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({ rawInput: "lnurl1testpayment123" }),
      )
      expect(parseDestinationMock).toHaveBeenCalledTimes(1)

      await settleModalAnimations()
    })

    /** A caller that already judged which wallet can pay names it; the details step
     *  seeds from it instead of the flow's default. */
    it("hands the requested sending wallet on to the details step", async () => {
      /** An invoice, which goes straight to the details step; a handle would stop at
       *  the username confirmation first. */
      parseDestinationMock.mockResolvedValue({
        valid: true,
        destinationDirection: DestinationDirection.Send,
        validDestination: {
          valid: true,
          paymentType: PaymentType.Lightning,
          paymentRequest: "lnbc1testpayment123",
        },
        createPaymentDetail: jest.fn(),
      } as unknown as ParseDestinationResult)

      const route = {
        ...sendBitcoinDestination,
        params: {
          ...sendBitcoinDestination.params,
          payment: "lnbc1testpayment123",
          sendingWalletId: "wallet-usd",
        },
      } as unknown as typeof sendBitcoinDestination

      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={route} />
        </ContextForScreen>,
      )

      await flushAsync()

      expect(mockNavigate).toHaveBeenCalledWith(
        "sendBitcoinDetails",
        expect.objectContaining({ sendingWalletId: "wallet-usd" }),
      )

      await settleModalAnimations()
    })

    it("processes the selected merchant lnurl from route params, not the unresolved input", async () => {
      setupParseDestinationMock(parseDestinationMock)

      const selectedLnurl =
        "0x52908400098527886E0F7030069857D2E4169EE7+USDC+Arbitrum@swap.blink.sv"
      const unresolvedInput = "0x52908400098527886E0F7030069857D2E4169EE7"

      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={createRouteWithPayment(selectedLnurl)} />
        </ContextForScreen>,
      )

      await flushAsync()

      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({ rawInput: selectedLnurl }),
      )
      expect(parseDestinationMock).not.toHaveBeenCalledWith(
        expect.objectContaining({ rawInput: unresolvedInput }),
      )

      await settleModalAnimations()
    })

    it("does NOT re-process when re-rendered with the same payment param", async () => {
      setupParseDestinationMock(parseDestinationMock)

      const route = createRouteWithPayment("lnurl1testpayment123")

      const { rerender } = render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={route} />
        </ContextForScreen>,
      )

      await flushAsync()

      expect(parseDestinationMock).toHaveBeenCalledTimes(1)

      parseDestinationMock.mockClear()

      // Re-render with the exact same payment value
      rerender(
        <ContextForScreen>
          <SendBitcoinDestinationScreen
            route={createRouteWithPayment("lnurl1testpayment123")}
          />
        </ContextForScreen>,
      )

      await flushAsync()

      // The processedPaymentRef should prevent re-processing
      expect(parseDestinationMock).not.toHaveBeenCalled()

      await settleModalAnimations()
    })

    it("processes a NEW payment param after a previous one", async () => {
      setupParseDestinationMock(parseDestinationMock)

      const route = createRouteWithPayment("lnurl1first")

      const { rerender } = render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={route} />
        </ContextForScreen>,
      )

      await flushAsync()

      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({ rawInput: "lnurl1first" }),
      )
      expect(parseDestinationMock).toHaveBeenCalledTimes(1)

      parseDestinationMock.mockClear()

      // Re-render with a DIFFERENT payment value
      rerender(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={createRouteWithPayment("lnurl1second")} />
        </ContextForScreen>,
      )

      await flushAsync()

      // The new payment should be processed
      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({ rawInput: "lnurl1second" }),
      )
      expect(parseDestinationMock).toHaveBeenCalledTimes(1)

      await settleModalAnimations()
    })
  })
})
describe("SendBitcoinDestinationScreen paste buttons", () => {
  let LL: ReturnType<typeof i18nObject>
  const parseDestinationMock = parseDestination as jest.MockedFunction<
    typeof parseDestination
  >

  beforeEach(() => {
    jest.clearAllMocks()
    loadLocale("en")
    LL = i18nObject("en")
  })

  it("search paste button works when phone input is active", async () => {
    parseDestinationMock.mockResolvedValue({
      valid: true,
      destinationDirection: DestinationDirection.Send,
      validDestination: {
        valid: true,
        paymentType: PaymentType.Intraledger,
        handle: "clipboard",
        walletId: "wallet-id",
      },
      createPaymentDetail: jest.fn(),
    })

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    fireEvent.changeText(screen.getByLabelText("telephoneNumber"), "70000000")
    await flushAsync()

    const searchResponder = getResponderByLabel(LL.SendBitcoinScreen.placeholder())
    const pasteButton = within(searchResponder).getByText(LL.common.paste())
    fireEvent.press(pasteButton)
    await flushAsync()
    await flushAsync()

    expect(parseDestinationMock).toHaveBeenCalledWith(
      expect.objectContaining({ rawInput: "clipboard" }),
    )

    await flushEffects()
  })

  it("phone paste button works when search input is active", async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce("+50370000000")

    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    const pasteButtons = screen.getAllByText(LL.common.paste())
    const phonePasteButton = pasteButtons[1]

    fireEvent.press(phonePasteButton)
    await flushAsync()
    await flushAsync()

    expect(screen.getByLabelText("telephoneNumber").props.value).toBeTruthy()

    await flushEffects()
  })

  it("keeps the search placeholder to one line, cut off at the end", async () => {
    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    const placeholder = screen.getByText(LL.SendBitcoinScreen.placeholder())
    expect(placeholder.props.numberOfLines).toBe(1)
    expect(placeholder.props.ellipsizeMode).toBe("tail")

    await flushEffects()
  })

  it("renders both paste labels in the bold face", async () => {
    render(
      <ContextForScreen>
        <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
      </ContextForScreen>,
    )

    const pasteLabels = screen.getAllByText(LL.common.paste())
    expect(pasteLabels).toHaveLength(2)
    pasteLabels.forEach((label) => {
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({
        fontFamily: "SourceSansPro-Bold",
      })
    })

    await flushEffects()
  })

  describe("lnurlDomains gate by active wallet type", () => {
    beforeEach(() => {
      // mockReturnValue overrides survive jest.clearAllMocks(); reset to default.
      useActiveWalletMock.mockReturnValue({
        isSelfCustodial: false,
        isReady: true,
        needsBackendAuth: false,
        wallets: activeWalletWallets,
        status: "ready",
        accountType: "Custodial",
      })
      useSelfCustodialWalletMock.mockReturnValue({ sdk: undefined })
      useScanContextMock.mockReturnValue({
        myWalletIds: ["btc-wallet-id"],
        bitcoinNetwork: "mainnet",
        lnurlDomains: ["blink.sv", "blink.sv", "pay.blink.sv", "pay.bbw.sv"],
      })
    })

    const triggerParseDestination = async () => {
      jest.mocked(Clipboard.getString).mockResolvedValueOnce("alice@example.com")
      const searchResponder = getResponderByLabel(LL.SendBitcoinScreen.placeholder())
      const pasteButton = within(searchResponder).getByText(LL.common.paste())
      fireEvent.press(pasteButton)
      await flushAsync()
      await flushAsync()
    }

    it("forwards adapter lnurlDomains=[] from useScanContext (self-custodial)", async () => {
      useActiveWalletMock.mockReturnValue({
        isSelfCustodial: true,
        isReady: true,
        needsBackendAuth: false,
        wallets: activeWalletWallets,
        status: "ready",
        accountType: "SelfCustodial",
      })
      useScanContextMock.mockReturnValue({
        myWalletIds: ["btc-wallet-id"],
        bitcoinNetwork: "mainnet",
        lnurlDomains: [],
      })
      parseDestinationMock.mockResolvedValue({
        valid: false,
        invalidReason: InvalidDestinationReason.UsernameDoesNotExist,
        invalidPaymentDestination: {
          valid: false,
          paymentType: PaymentType.Intraledger,
          invalidReason: InvalidIntraledgerReason.WrongDomain,
          handle: "alice@example.com",
        },
      })

      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
        </ContextForScreen>,
      )
      await triggerParseDestination()

      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({ lnurlDomains: [] }),
      )
    })

    it("forwards adapter lnurlDomains from useScanContext (custodial)", async () => {
      parseDestinationMock.mockResolvedValue({
        valid: false,
        invalidReason: InvalidDestinationReason.UsernameDoesNotExist,
        invalidPaymentDestination: {
          valid: false,
          paymentType: PaymentType.Intraledger,
          invalidReason: InvalidIntraledgerReason.WrongDomain,
          handle: "alice@example.com",
        },
      })

      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
        </ContextForScreen>,
      )
      await triggerParseDestination()

      expect(parseDestinationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          lnurlDomains: ["blink.sv", "blink.sv", "pay.blink.sv", "pay.bbw.sv"],
        }),
      )
    })
  })

  /**
   * The screen runs the real resolver, so this pins the connected account reaching the
   * own-address check: without it the wallet's own address opens the amount step.
   */
  describe("the wallet's own on-chain address (self-custodial)", () => {
    const ownAddress = "BC1POWN"

    beforeEach(() => {
      useActiveWalletMock.mockReturnValue({
        isSelfCustodial: true,
        isReady: true,
        needsBackendAuth: false,
        wallets: activeWalletWallets,
        status: "ready",
        accountType: "SelfCustodial",
      })
      useSelfCustodialWalletMock.mockReturnValue({
        sdk: { parse: jest.fn() },
        connectedAccountId: "sc-account-1",
      } as never)
      useScanContextMock.mockReturnValue({
        myWalletIds: ["btc-wallet-id"],
        bitcoinNetwork: "mainnet",
        lnurlDomains: [],
      })
      parseDestinationMock.mockResolvedValue({
        valid: true,
        destinationDirection: DestinationDirection.Send,
        validDestination: {
          valid: true,
          paymentType: PaymentType.Onchain,
          address: ownAddress,
        },
        createPaymentDetail: jest.fn(),
      } as ParseDestinationResult)
      mockIsIssuedOnchainAddressOf.mockImplementation(
        async (accountId: string, address: string) =>
          accountId === "sc-account-1" && address === ownAddress,
      )
    })

    it("shows the on-chain self-payment error for an address the wallet handed out", async () => {
      jest.mocked(Clipboard.getString).mockResolvedValueOnce(ownAddress)
      render(
        <ContextForScreen>
          <SendBitcoinDestinationScreen route={sendBitcoinDestination} />
        </ContextForScreen>,
      )
      const searchResponder = getResponderByLabel(LL.SendBitcoinScreen.placeholder())
      fireEvent.press(within(searchResponder).getByText(LL.common.paste()))
      await flushAsync()
      await flushAsync()

      expect(mockIsIssuedOnchainAddressOf).toHaveBeenCalledWith(
        "sc-account-1",
        ownAddress,
      )
      expect(
        screen.getByText(LL.SendBitcoinDestinationScreen.ownOnchainAddress()),
      ).toBeTruthy()
      expect(screen.getByTestId(LL.common.next())).toBeDisabled()

      fireEvent.press(screen.getByLabelText(LL.common.next()))
      await flushAsync()

      // Unlike the sender's own username, there is nothing to convert: no screen opens.
      expect(mockNavigate).not.toHaveBeenCalledWith("conversionDetails")
      expect(mockNavigate).not.toHaveBeenCalledWith(
        "sendBitcoinDetails",
        expect.anything(),
      )
    })
  })
})
