import React from "react"
import { Share } from "react-native"
import { act, render } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"
import Clipboard from "@react-native-clipboard/clipboard"

import theme from "@app/rne-theme/theme"
import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
} from "@app/graphql/generated"
import { Invoice } from "@app/screens/receive-bitcoin-screen/payment/index.types"
import { DisplayCurrency, MoneyAmount } from "@app/types/amounts"

/** The Receive screen with the Card Balance's own deposit hooks behind it, and the
 *  screen's own copy, share and NFC hooks: only blink-card's mint and its deposit
 *  status are stood in for. */

const mockQRViewProps = jest.fn()
const mockAmountRowProps = jest.fn()
const mockActionButtonProps = jest.fn()
const mockNfcButtonProps = jest.fn()
let mockIsOnChainPage = true

jest.mock("react-native-bootsplash", () => ({
  __esModule: true,
  default: { hide: jest.fn() },
}))

jest.mock("react-native-nfc-manager", () => ({
  __esModule: true,
  default: {
    start: jest.fn(),
    stop: jest.fn(),
    isSupported: () => Promise.resolve(true),
  },
  Ndef: {},
  NdefRecord: {},
  NfcTech: {},
}))

jest.mock("@app/components/modal-nfc", () => ({ ModalNfc: () => null }))
jest.mock("@app/components/upgrade-account-modal", () => ({
  TrialAccountLimitsModal: () => null,
}))
jest.mock("@app/components/set-lightning-address-modal", () => ({
  SetLightningAddressModal: () => null,
}))

jest.mock("@react-native-firebase/app-check", () => ({
  __esModule: true,
  default: () => ({
    newReactNativeFirebaseAppCheckProvider: () => ({ configure: jest.fn() }),
    initializeAppCheck: jest.fn(),
  }),
}))

jest.mock("@react-native-firebase/analytics", () => () => ({
  logScreenView: jest.fn(),
}))

const mockDispatch = jest.fn()
const mockPopTo = jest.fn()
jest.mock("@react-navigation/native", () => ({
  StackActions: jest.requireActual("@react-navigation/native").StackActions,
  useNavigation: () => ({
    navigate: jest.fn(),
    setOptions: jest.fn(),
    goBack: jest.fn(),
    dispatch: mockDispatch,
    popTo: mockPopTo,
    getState: () => ({
      key: "root-key",
      routes: [
        { name: "Primary", key: "home-key" },
        { name: "cardDashboardScreen", key: "card-key" },
        { name: "receiveBitcoin", key: "receive-key" },
      ],
    }),
  }),
  useFocusEffect: (cb: () => void) => cb(),
  useRoute: () => ({ key: "receive-key", params: { destination: "CARD" } }),
}))

jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => ({ isSelfCustodial: false, status: "ready" }),
}))

jest.mock("@app/screens/receive-bitcoin-screen/hooks", () => ({
  ...jest.requireActual("@app/screens/receive-bitcoin-screen/hooks"),
  usePaymentRequest: () => ({ state: "ready" }),
  useReceiveCarousel: () => ({
    isOnChainPage: mockIsOnChainPage,
    onchainWalletCurrency: "BTC",
    syncOnchainWallet: jest.fn(),
    handleSnap: jest.fn(),
  }),
}))

jest.mock("@app/screens/receive-bitcoin-screen/hooks/use-onchain-address", () => ({
  useOnChainAddress: () => ({}),
}))

/** blink-card's mint and status, by intent: the deposit hooks above them are real. */
const mockCreate = jest.fn()
let mockStatusByIntent: Record<string, CardCollateralDepositIntentStatus> = {}
jest.mock("@app/hooks/use-card-deposit-intent", () => ({
  useCardDepositIntentCreate: () => ({ create: mockCreate }),
  useCardDepositIntentStatus: (intentId: string | undefined) => ({
    status: intentId ? mockStatusByIntent[intentId] : undefined,
    creditedSats: undefined,
  }),
}))

let mockSatsPerCent = 10
const mockConvertMoneyAmount = (moneyAmount: { amount: number }, toCurrency: string) => ({
  amount: moneyAmount.amount * mockSatsPerCent,
  currency: toCurrency,
  currencyCode: toCurrency,
})
jest.mock("@app/hooks/use-price-conversion", () => ({
  usePriceConversion: () => ({ convertMoneyAmount: mockConvertMoneyAmount }),
}))
jest.mock("@app/hooks", () => ({
  useNotificationPermission: jest.fn(),
  usePriceConversion: () => ({ convertMoneyAmount: mockConvertMoneyAmount }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatMoneyAmount: ({ moneyAmount }: { moneyAmount: { amount: number } }) =>
      `${moneyAmount.amount} SAT`,
  }),
}))

jest.mock("@app/hooks/use-dollar-balance-restricted", () => ({
  useDollarBalanceGated: () => false,
}))

jest.mock("@app/self-custodial/hooks", () => ({
  usePaymentRequest: jest.fn(),
}))

jest.mock("@app/components/qr-carousel", () => ({
  QRCarousel: ({ page0, page1 }: { page0: React.ReactNode; page1: React.ReactNode }) => (
    <>
      {page0}
      {page1}
    </>
  ),
}))

jest.mock("@app/components/receive-amount-row", () => ({
  ReceiveAmountRow: (props: Record<string, unknown>) => {
    mockAmountRowProps(props)
    return null
  },
}))

jest.mock("@app/components/note-input", () => ({ NoteInput: () => null }))

jest.mock("@app/components/action-button", () => ({
  ActionButton: (props: Record<string, unknown>) => {
    mockActionButtonProps(props)
    return null
  },
}))

jest.mock("@app/components/contextual-info", () => ({ ContextualInfo: () => null }))
jest.mock("@app/components/amount-input/amount-input-modal", () => ({
  AmountInputModal: () => null,
}))

jest.mock("@app/screens/receive-bitcoin-screen/my-ln-updates-sub", () => ({
  withMyLnUpdateSub: (Comp: unknown) => Comp,
}))

jest.mock("@app/screens/receive-bitcoin-screen/qr-view", () => ({
  QRView: (props: Record<string, unknown>) => {
    mockQRViewProps(props)
    return null
  },
}))

jest.mock("@app/screens/receive-bitcoin-screen/nfc-header-button", () => ({
  NfcHeaderButton: (props: Record<string, unknown>) => {
    mockNfcButtonProps(props)
    return null
  },
}))

jest.mock("@app/utils/toast", () => ({ toastShow: jest.fn() }))

/** Every text is the path of its key, so the screen's words can be told apart. */
jest.mock("@app/i18n/i18n-react", () => {
  const keyPath = (path: string[]): unknown =>
    new Proxy(() => path.join("."), {
      get: (_target, key) => keyPath([...path, String(key)]),
    })
  return { useI18nContext: () => ({ LL: keyPath([]), locale: "en" }) }
})

import ReceiveScreen from "@app/screens/receive-bitcoin-screen/receive-screen"

const TEN_CENTS: MoneyAmount<typeof DisplayCurrency> = {
  amount: 10,
  currency: DisplayCurrency,
  currencyCode: "USD",
}
const IN_AN_HOUR = new Date(Date.now() + 60 * 60 * 1000).toISOString()

const intentIdFor = (method: CardCollateralDepositMethod) => `intent-${method}`
const ADDRESS = "tb1qcard"

const screen = () => (
  <ThemeProvider theme={theme}>
    <ReceiveScreen />
  </ThemeProvider>
)

const lastPropsFor = (mockProps: jest.Mock, key: string, value: string) =>
  mockProps.mock.calls
    .map(([props]) => props)
    .filter((props) => props[key] === value)
    .pop()

const actionFor = (icon: string) => lastPropsFor(mockActionButtonProps, "icon", icon)
const shownRequest = (view: ReturnType<typeof render>) =>
  view.getByTestId("readable-payment-request").props.children

/** The member sets ten cents on the on-chain page, and blink-card mints both. */
const renderWithDeposits = async () => {
  const view = render(screen())
  const { setAmount } = mockAmountRowProps.mock.calls.at(-1)?.[0] ?? {}
  await act(async () => {
    setAmount(TEN_CENTS)
  })
  return view
}

const mintBoth = () =>
  mockCreate.mockImplementation(
    async (amountSats: number, method: CardCollateralDepositMethod) => ({
      intent: {
        intentId: intentIdFor(method),
        method,
        amountSats,
        destination: method === CardCollateralDepositMethod.Onchain ? ADDRESS : "lnbc",
        expiresAt: IN_AN_HOUR,
      },
    }),
  )

describe("ReceiveScreen — the Card Balance's deposits once a payment reaches one", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSatsPerCent = 10
    mockStatusByIntent = {}
    mintBoth()
  })

  it("offers the invoice to copy and by NFC while no payment has reached either", async () => {
    mockIsOnChainPage = false
    const view = await renderWithDeposits()

    expect(shownRequest(view)).toBe("lnbc")
    expect(actionFor("copy-paste")?.disabled).toBe(false)
    expect(mockNfcButtonProps.mock.calls.at(-1)?.[0].visible).toBe(true)
  })

  it("stops offering the invoice once a payment to the address is being credited", async () => {
    // The address is minted on its page; the member then swipes back to the invoice.
    mockIsOnChainPage = true
    const view = await renderWithDeposits()

    mockIsOnChainPage = false
    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())
    actionFor("copy-paste")?.onPress()
    lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)?.copyToClipboard()

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)).toMatchObject({
      converting: true,
      convertingMessage: "CardFlow.Deposit.crediting",
    })
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
    expect(actionFor("share")?.disabled).toBe(true)
    expect(mockNfcButtonProps.mock.calls.at(-1)?.[0].visible).toBe(false)
    expect(Clipboard.setString).not.toHaveBeenCalled()
  })

  it("stops offering an invoice that ran out, and mints a new one when asked", async () => {
    mockIsOnChainPage = false
    const view = await renderWithDeposits()
    expect(shownRequest(view)).toBe("lnbc")

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Lightning)] =
      CardCollateralDepositIntentStatus.Expired
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)?.expired).toBe(true)
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
    expect(actionFor("share")?.disabled).toBe(true)

    mockStatusByIntent = {}
    await act(async () => {
      lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)?.regenerateInvoiceFn()
    })

    expect(mockCreate).toHaveBeenCalledTimes(2)
    expect(shownRequest(view)).toBe("lnbc")
  })

  it("mints no address when the member swipes to it after a payment to the invoice", async () => {
    mockIsOnChainPage = false
    const view = await renderWithDeposits()
    expect(mockCreate).toHaveBeenCalledTimes(1)

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Lightning)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())
    mockIsOnChainPage = true
    await act(async () => {
      view.rerender(screen())
    })

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.converting).toBe(true)
  })

  it("stops offering the address once a payment to the invoice is being credited", async () => {
    mockIsOnChainPage = true
    const view = await renderWithDeposits()

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Lightning)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())
    actionFor("copy-paste")?.onPress()
    lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.copyToClipboard()

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      converting: true,
      convertingMessage: "CardFlow.Deposit.crediting",
    })
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
    expect(actionFor("share")?.disabled).toBe(true)
    expect(Clipboard.setString).not.toHaveBeenCalled()
  })
})

describe("ReceiveScreen — the Card Balance's on-chain deposit", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsOnChainPage = true
    mockSatsPerCent = 10
    mockStatusByIntent = {}
    mintBoth()
  })

  it("shows the address while blink-card waits for a payment to it", async () => {
    await renderWithDeposits()

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      converting: false,
      err: "",
    })
    expect(lastPropsFor(mockActionButtonProps, "icon", "copy-paste")?.disabled).toBe(
      false,
    )
  })

  it("copies and shares the address as the request for the amount", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" })
    await renderWithDeposits()

    actionFor("copy-paste")?.onPress()
    await act(async () => {
      await actionFor("share")?.onPress()
    })

    expect(Clipboard.setString).toHaveBeenCalledWith(`bitcoin:${ADDRESS}?amount=0.000001`)
    expect(share).toHaveBeenCalledWith({ message: `bitcoin:${ADDRESS}?amount=0.000001` })
  })

  const retryCases: Array<[CardCollateralDepositMethod, string, boolean]> = [
    [CardCollateralDepositMethod.Onchain, Invoice.OnChain, true],
    [CardCollateralDepositMethod.Lightning, Invoice.Lightning, false],
  ]
  retryCases.forEach(([method, type, isOnChainPage]) => {
    it(`mints a refused ${method} deposit again when asked, leaving the other one`, async () => {
      mockIsOnChainPage = isOnChainPage
      const refusedOnce = new Set([method])
      mockCreate.mockImplementation(
        async (amountSats: number, minted: CardCollateralDepositMethod) => {
          if (refusedOnce.delete(minted)) {
            return { error: { code: "UNEXPECTED", message: "Refused" } }
          }
          return {
            intent: {
              intentId: intentIdFor(minted),
              method: minted,
              amountSats,
              destination:
                minted === CardCollateralDepositMethod.Onchain ? ADDRESS : "lnbc",
              expiresAt: IN_AN_HOUR,
            },
          }
        },
      )
      await renderWithDeposits()
      const callsBefore = mockCreate.mock.calls.length

      await act(async () => {
        lastPropsFor(mockQRViewProps, "type", type)?.retry()
      })

      const retried = mockCreate.mock.calls.slice(callsBefore)
      expect(retried).toEqual([[100, method]])
      expect(lastPropsFor(mockQRViewProps, "type", type)).toMatchObject({ err: "" })
    })
  })

  /** blink-card answers each on-chain mint with a new intent; the first one is `intent-ONCHAIN`. */
  const mintNewAddressEachTime = () => {
    let onchainMints = 0
    mockCreate.mockImplementation(
      async (amountSats: number, method: CardCollateralDepositMethod) => {
        const isOnchain = method === CardCollateralDepositMethod.Onchain
        if (isOnchain) onchainMints += 1
        const isFirstAddress = onchainMints === 1
        const intentId =
          isOnchain && !isFirstAddress
            ? `${intentIdFor(method)}-${onchainMints}`
            : intentIdFor(method)
        return {
          intent: {
            intentId,
            method,
            amountSats,
            destination: isOnchain ? ADDRESS : "lnbc",
            expiresAt: IN_AN_HOUR,
          },
        }
      },
    )
  }
  const expireAddress = (view: ReturnType<typeof render>) => {
    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Expired
    view.rerender(screen())
  }

  it("stops offering an address blink-card let expire, and mints a new one for the same amount", async () => {
    mintNewAddressEachTime()
    const view = await renderWithDeposits()

    expireAddress(view)

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      expired: true,
      loading: false,
      err: "",
      getFullUri: undefined,
    })
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
    expect(actionFor("share")?.disabled).toBe(true)
    actionFor("copy-paste")?.onPress()
    expect(Clipboard.setString).not.toHaveBeenCalled()

    const callsBefore = mockCreate.mock.calls.length
    await act(async () => {
      lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.regenerateInvoiceFn()
    })

    expect(mockCreate.mock.calls.slice(callsBefore)).toEqual([
      [100, CardCollateralDepositMethod.Onchain],
    ])
    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.expired).toBe(false)
    expect(actionFor("copy-paste")?.disabled).toBe(false)
  })

  it("keeps the invoice on offer when the address expires while the invoice's page is open", async () => {
    const view = await renderWithDeposits()
    mockIsOnChainPage = false
    view.rerender(screen())

    expireAddress(view)

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.expired).toBe(true)
    expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)?.expired).toBe(false)
    expect(shownRequest(view)).toBe("lnbc")
    expect(actionFor("copy-paste")?.disabled).toBe(false)
  })

  it("shows the crediting wait, not the expired address, once a payment reaches the invoice", async () => {
    const view = await renderWithDeposits()
    expireAddress(view)

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Lightning)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      expired: false,
      converting: true,
    })
  })

  it("offers to try again when blink-card refuses the new address, but not while too many top-ups wait", async () => {
    const view = await renderWithDeposits()
    expireAddress(view)
    mockCreate.mockResolvedValueOnce({
      error: { code: "UNEXPECTED", message: "Refused" },
    })

    await act(async () => {
      lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.regenerateInvoiceFn()
    })

    const refused = lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)
    expect(refused?.err).not.toBe("")
    expect(refused?.retry).toEqual(expect.any(Function))

    mockCreate.mockResolvedValueOnce({
      error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "Too many" },
    })
    await act(async () => {
      refused?.retry()
    })

    const tooMany = lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)
    expect(tooMany?.err).toBe("CardFlow.CardBalanceTransfer.tooManyPending")
    expect(tooMany?.retry).toBeUndefined()
  })

  it("shows the crediting wait once a payment to the address is being credited", async () => {
    const view = await renderWithDeposits()

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      converting: true,
      convertingMessage: "CardFlow.Deposit.crediting",
    })
    expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)?.converting).toBe(
      true,
    )
  })

  it("shows the success badge once the credit lands, and goes back to the card, not Home", async () => {
    jest.useFakeTimers()
    try {
      const view = await renderWithDeposits()

      mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
        CardCollateralDepositIntentStatus.Processing
      view.rerender(screen())
      mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
        CardCollateralDepositIntentStatus.Consumed
      view.rerender(screen())

      expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)).toMatchObject({
        completed: true,
        converting: false,
      })
      act(() => {
        jest.advanceTimersByTime(5000)
      })
      expect(mockDispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "POP", payload: { count: 1 } }),
      )
      expect(mockPopTo).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("shows the success badge when the credit lands straight away, and goes back to the card", async () => {
    jest.useFakeTimers()
    try {
      const view = await renderWithDeposits()

      mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
        CardCollateralDepositIntentStatus.Consumed
      view.rerender(screen())

      expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.completed).toBe(true)
      act(() => {
        jest.advanceTimersByTime(5000)
      })
      expect(mockDispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: "POP", payload: { count: 1 } }),
      )
      expect(mockPopTo).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("stops offering the invoice too once the address's credit failed", async () => {
    const view = await renderWithDeposits()

    mockIsOnChainPage = false
    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Failed
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.Lightning)).toMatchObject({
      err: "CardFlow.Deposit.failed",
      retry: undefined,
    })
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
    expect(mockNfcButtonProps.mock.calls.at(-1)?.[0].visible).toBe(false)
  })

  it("fails the address's page too once the invoice's credit failed", async () => {
    const view = await renderWithDeposits()

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Lightning)] =
      CardCollateralDepositIntentStatus.Failed
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      err: "CardFlow.Deposit.failed",
      retry: undefined,
    })
    expect(shownRequest(view)).toBe("")
    expect(actionFor("copy-paste")?.disabled).toBe(true)
  })

  it("fails the address once blink-card could not credit it, and stops offering it", async () => {
    const view = await renderWithDeposits()

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Failed
    view.rerender(screen())

    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)).toMatchObject({
      err: "CardFlow.Deposit.failed",
      converting: false,
    })
    expect(lastPropsFor(mockActionButtonProps, "icon", "copy-paste")?.disabled).toBe(true)
  })

  it("keeps both deposits, and the sats shown, when the price moves under the same amount", async () => {
    const view = await renderWithDeposits()
    expect(mockCreate).toHaveBeenCalledTimes(2)

    mockSatsPerCent = 11
    await act(async () => {
      view.rerender(screen())
    })

    expect(mockCreate).toHaveBeenCalledTimes(2)
    expect(mockCreate).toHaveBeenCalledWith(100, CardCollateralDepositMethod.Lightning)
    expect(mockCreate).toHaveBeenCalledWith(100, CardCollateralDepositMethod.Onchain)
    expect(mockAmountRowProps.mock.calls.at(-1)?.[0].requestedSats).toMatchObject({
      amount: 100,
      currency: "BTC",
    })
    const onchainUri = lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.getFullUri
    const invoiceUri = lastPropsFor(
      mockQRViewProps,
      "type",
      Invoice.Lightning,
    )?.getFullUri
    expect(onchainUri({})).toBe(`bitcoin:${ADDRESS}?amount=0.000001`)
    expect(invoiceUri({})).toBe("lnbc")
  })

  it("holds the amount while a payment is being credited", async () => {
    const view = await renderWithDeposits()

    mockStatusByIntent[intentIdFor(CardCollateralDepositMethod.Onchain)] =
      CardCollateralDepositIntentStatus.Processing
    view.rerender(screen())
    const { setAmount, canSetAmount } = mockAmountRowProps.mock.calls.at(-1)?.[0] ?? {}
    await act(async () => {
      setAmount({ ...TEN_CENTS, amount: 20 })
    })

    expect(canSetAmount).toBe(false)
    expect(mockCreate).toHaveBeenCalledTimes(2)
    expect(lastPropsFor(mockQRViewProps, "type", Invoice.OnChain)?.converting).toBe(true)
  })
})
