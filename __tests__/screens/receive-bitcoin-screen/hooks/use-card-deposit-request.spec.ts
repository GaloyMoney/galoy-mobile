import { it } from "@jest/globals"
import { act, renderHook } from "@testing-library/react-native"

import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
  WalletCurrency,
} from "@app/graphql/generated"
import { useCardDepositRequest } from "@app/screens/receive-bitcoin-screen/hooks/use-card-deposit-request"
import {
  Invoice,
  PaymentRequestState,
  PaymentRequestStateType,
} from "@app/screens/receive-bitcoin-screen/payment/index.types"
import { CARD, DisplayCurrency } from "@app/types/amounts"
import { toastShow } from "@app/utils/toast"

type Deposit = {
  destination?: string
  state: PaymentRequestStateType
  status?: CardCollateralDepositIntentStatus
  error?: { code?: string; message: string }
  creditedSats?: number | null
  expiresInSeconds: number | null
  regenerate: () => void
}

const mockRegenerateLightning = jest.fn()
const idleDeposit = (regenerate = jest.fn()): Deposit => ({
  state: PaymentRequestState.Idle,
  expiresInSeconds: null,
  regenerate,
})

const mockDeposits: Record<CardCollateralDepositMethod, Deposit> = {
  [CardCollateralDepositMethod.Lightning]: idleDeposit(mockRegenerateLightning),
  [CardCollateralDepositMethod.Onchain]: idleDeposit(),
}
const mockUseCardDeposit = jest.fn()
jest.mock("@app/screens/receive-bitcoin-screen/hooks/use-card-deposit", () => ({
  useCardDeposit: (params: { method: CardCollateralDepositMethod }) => {
    mockUseCardDeposit(params)
    return mockDeposits[params.method]
  },
}))

/** Ten sats a cent, at the price the tests start from. */
const tenSatsPerCent = (moneyAmount: { amount: number }, toCurrency: string) => ({
  amount: moneyAmount.amount * 10,
  currency: toCurrency,
  currencyCode: toCurrency,
})
const mockConvertMoneyAmount = jest.fn(tenSatsPerCent)
let mockHasPrice = true
jest.mock("@app/hooks/use-price-conversion", () => ({
  usePriceConversion: () => ({
    convertMoneyAmount: mockHasPrice ? mockConvertMoneyAmount : undefined,
  }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatMoneyAmount: ({ moneyAmount }: { moneyAmount: { amount: number } }) =>
      `${moneyAmount.amount} SAT`,
  }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      CardFlow: {
        Deposit: {
          note: () => "Card Balance Top-up",
          setAmount: () => "Set an amount",
          crediting: () => "Adding to your Card Balance",
          credited: ({ amount }: { amount: string }) => `${amount} added`,
          failed: () => "Contact support",
          addressFailed: () => "Could not load the address",
        },
        CardBalanceTransfer: {
          tooManyPending: () => "Too many top-ups",
        },
      },
    },
  }),
}))

jest.mock("@app/utils/toast", () => ({ toastShow: jest.fn() }))

const TEN_CENTS = { amount: 10, currency: DisplayCurrency, currencyCode: "USD" }

const setDeposit = (method: CardCollateralDepositMethod, deposit: Partial<Deposit>) => {
  mockDeposits[method] = { ...mockDeposits[method], ...deposit }
}

const lastParamsFor = (method: CardCollateralDepositMethod) =>
  mockUseCardDeposit.mock.calls
    .map(([params]) => params)
    .filter((params) => params.method === method)
    .pop()

const renderRequest = () => renderHook(() => useCardDepositRequest())

describe("useCardDepositRequest", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockConvertMoneyAmount.mockImplementation(tenSatsPerCent)
    mockHasPrice = true
    mockDeposits[CardCollateralDepositMethod.Lightning] = idleDeposit(
      mockRegenerateLightning,
    )
    mockDeposits[CardCollateralDepositMethod.Onchain] = idleDeposit()
  })

  it("waits for the price, since an amount cannot be counted without it", () => {
    mockHasPrice = false

    const { result } = renderRequest()

    expect(result.current).toBeNull()
  })

  it("pays into the Card Balance, with the note fixed and no wallet to switch to", () => {
    const { result } = renderRequest()

    expect(result.current).toMatchObject({
      destination: CARD,
      type: Invoice.Lightning,
      memoChangeText: "Card Balance Top-up",
      canSetMemo: false,
      canSetAmount: true,
      canUsePaycode: false,
      canSetExpirationTime: false,
      receivingWalletDescriptor: { currency: WalletCurrency.Btc },
    })
  })

  it("asks for an amount and mints nothing until one is set", () => {
    const { result } = renderRequest()

    expect(result.current?.amountPrompt).toBe("Set an amount")
    expect(lastParamsFor(CardCollateralDepositMethod.Lightning)).toEqual({
      method: CardCollateralDepositMethod.Lightning,
      amountSats: 0,
      isRequested: true,
    })
  })

  it("mints the Lightning invoice for the amount in sats, with no minimum", () => {
    const { result } = renderRequest()

    act(() => result.current?.setAmount(TEN_CENTS))

    expect(mockConvertMoneyAmount).toHaveBeenCalledWith(TEN_CENTS, WalletCurrency.Btc)
    expect(lastParamsFor(CardCollateralDepositMethod.Lightning)?.amountSats).toBe(100)
    expect(result.current?.amountPrompt).toBeUndefined()
    expect(result.current?.settlementAmount?.amount).toBe(100)
  })

  it("mints the on-chain address only once its page is opened", () => {
    const { result } = renderRequest()
    act(() => result.current?.setAmount(TEN_CENTS))

    expect(lastParamsFor(CardCollateralDepositMethod.Onchain)?.isRequested).toBe(false)

    act(() => result.current?.requestOnchainAddress?.())

    expect(lastParamsFor(CardCollateralDepositMethod.Onchain)).toEqual({
      method: CardCollateralDepositMethod.Onchain,
      amountSats: 100,
      isRequested: true,
    })
  })

  it("shows the minted invoice, ready to copy and share", () => {
    setDeposit(CardCollateralDepositMethod.Lightning, {
      destination: "lnbc100",
      state: PaymentRequestState.Created,
    })

    const { result } = renderRequest()
    const data = result.current?.info?.data

    expect(result.current?.state).toBe(PaymentRequestState.Created)
    expect(data?.invoiceType).toBe(Invoice.Lightning)
    expect(data?.paymentRequest).toBe("lnbc100")
    expect(data?.getFullUriFn({ uppercase: true })).toBe("LNBC100")
    expect(data?.getCopyableInvoiceFn()).toBe("lnbc100")
    expect(result.current?.pr?.info).toBe(result.current?.info)
  })

  it.each([PaymentRequestState.Expired, PaymentRequestState.Error])(
    "stops handing out the invoice once it is %s",
    (state) => {
      setDeposit(CardCollateralDepositMethod.Lightning, { destination: "lnbc100", state })

      const { result } = renderRequest()

      expect(result.current?.info).toBeUndefined()
      expect(result.current?.pr?.info).toBeUndefined()
    },
  )

  it("shows the minted address as a bitcoin URI for the amount", () => {
    setDeposit(CardCollateralDepositMethod.Onchain, {
      destination: "tb1qcard",
      state: PaymentRequestState.Created,
    })

    const { result } = renderRequest()
    act(() => result.current?.setAmount(TEN_CENTS))

    expect(result.current?.onchainAddress).toBe("tb1qcard")
    expect(result.current?.getOnchainFullUriFn?.({})).toBe(
      "bitcoin:tb1qcard?amount=0.000001",
    )
    expect(result.current?.onchainAddressFailed).toBe(false)
  })

  it("hands out the address as the bitcoin URI for the amount, so a payer gets the amount", () => {
    const { result, rerender } = renderRequest()
    act(() => result.current?.setAmount(TEN_CENTS))
    setDeposit(CardCollateralDepositMethod.Onchain, {
      destination: "tb1qcard",
      state: PaymentRequestState.Created,
    })
    rerender({})

    expect(result.current?.getOnchainCopyableFn?.()).toBe(
      "bitcoin:tb1qcard?amount=0.000001",
    )
  })

  it("has no address URI before an address is minted", () => {
    const { result } = renderRequest()

    expect(result.current?.getOnchainFullUriFn).toBeUndefined()
  })

  describe("the address's own deposit", () => {
    it("is followed apart from the invoice while no payment reached either", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Created,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, {
        destination: "tb1qcard",
        state: PaymentRequestState.Error,
      })

      const { result } = renderRequest()

      expect(result.current?.state).toBe(PaymentRequestState.Created)
      expect(result.current?.onchainState).toBe(PaymentRequestState.Error)
    })

    it("is failed once blink-card could not credit it, even with an address minted", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, {
        destination: "tb1qcard",
        state: PaymentRequestState.Error,
        status: CardCollateralDepositIntentStatus.Failed,
      })

      const { result } = renderRequest()

      expect(result.current?.onchainState).toBe(PaymentRequestState.Error)
      expect(result.current?.onchainErrorMessage).toBe("Contact support")
    })

    it("is paid with the invoice, since one payment fills the request", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Paid,
      })

      const { result } = renderRequest()

      expect(result.current?.onchainState).toBe(PaymentRequestState.Paid)
    })
  })

  describe("once a payment reached one of the deposits", () => {
    const bothMinted = () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Created,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, {
        destination: "tb1qcard",
        state: PaymentRequestState.Created,
      })
    }

    it.each([
      [CardCollateralDepositMethod.Lightning, PaymentRequestState.Converting],
      [CardCollateralDepositMethod.Lightning, PaymentRequestState.Paid],
      [CardCollateralDepositMethod.Onchain, PaymentRequestState.Converting],
      [CardCollateralDepositMethod.Onchain, PaymentRequestState.Paid],
    ])("a %s payment that is %s reads the same on both pages", (method, state) => {
      bothMinted()
      setDeposit(method, { state })

      const { result } = renderRequest()

      expect(result.current?.state).toBe(state)
      expect(result.current?.onchainState).toBe(state)
    })

    it.each([CardCollateralDepositMethod.Lightning, CardCollateralDepositMethod.Onchain])(
      "hands out neither the invoice nor the address when it came by %s",
      (method) => {
        bothMinted()
        setDeposit(method, { state: PaymentRequestState.Converting })

        const { result } = renderRequest()

        expect(result.current?.info).toBeUndefined()
        expect(result.current?.pr?.info).toBeUndefined()
        expect(result.current?.onchainAddress).toBeUndefined()
        expect(result.current?.getOnchainFullUriFn).toBeUndefined()
        expect(result.current?.getOnchainCopyableFn).toBeUndefined()
      },
    )

    it("reads as paid when the other deposit is still being credited", () => {
      bothMinted()
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Converting,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, { state: PaymentRequestState.Paid })

      const { result } = renderRequest()

      expect(result.current?.state).toBe(PaymentRequestState.Paid)
      expect(result.current?.onchainState).toBe(PaymentRequestState.Paid)
    })

    it("stays closed, and failed on both pages, when blink-card can't credit it", () => {
      bothMinted()
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Converting,
      })
      const { result, rerender } = renderRequest()

      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Error,
        status: CardCollateralDepositIntentStatus.Failed,
      })
      rerender({})

      expect(result.current?.state).toBe(PaymentRequestState.Error)
      expect(result.current?.onchainState).toBe(PaymentRequestState.Error)
      expect(result.current?.errorMessage).toBe("Contact support")
      expect(result.current?.onchainErrorMessage).toBe("Contact support")
      expect(result.current?.info).toBeUndefined()
      expect(result.current?.onchainAddress).toBeUndefined()
      expect(result.current?.canSetAmount).toBe(false)
    })

    it.each([CardCollateralDepositMethod.Lightning, CardCollateralDepositMethod.Onchain])(
      "closes both when the %s credit failed with no crediting seen between polls",
      (method) => {
        bothMinted()
        setDeposit(method, {
          state: PaymentRequestState.Error,
          status: CardCollateralDepositIntentStatus.Failed,
        })

        const { result } = renderRequest()
        act(() => result.current?.requestOnchainAddress?.())

        expect(result.current?.state).toBe(PaymentRequestState.Error)
        expect(result.current?.onchainState).toBe(PaymentRequestState.Error)
        expect(result.current?.errorMessage).toBe("Contact support")
        expect(result.current?.onchainErrorMessage).toBe("Contact support")
        expect(result.current?.info).toBeUndefined()
        expect(result.current?.onchainAddress).toBeUndefined()
        expect(result.current?.canSetAmount).toBe(false)
        expect(lastParamsFor(CardCollateralDepositMethod.Onchain)?.isRequested).toBe(
          false,
        )
      },
    )

    it("mints no address once the payment came to the invoice", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Converting,
      })

      const { result } = renderRequest()
      act(() => result.current?.requestOnchainAddress?.())

      expect(lastParamsFor(CardCollateralDepositMethod.Onchain)?.isRequested).toBe(false)
    })

    it("mints no new invoice, even if one is asked for", () => {
      bothMinted()
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Converting,
      })

      const { result } = renderRequest()
      result.current?.regenerateInvoice()

      expect(mockRegenerateLightning).not.toHaveBeenCalled()
    })
  })

  describe("the amount's sats", () => {
    it("stay as counted when the amount was set, so a moving price mints nothing again", () => {
      const { result, rerender } = renderRequest()
      act(() => result.current?.setAmount(TEN_CENTS))
      act(() => result.current?.requestOnchainAddress?.())

      mockConvertMoneyAmount.mockImplementation((moneyAmount, toCurrency) => ({
        amount: moneyAmount.amount * 11,
        currency: toCurrency,
        currencyCode: toCurrency,
      }))
      rerender({})

      expect(lastParamsFor(CardCollateralDepositMethod.Lightning)?.amountSats).toBe(100)
      expect(lastParamsFor(CardCollateralDepositMethod.Onchain)?.amountSats).toBe(100)
      expect(result.current?.settlementAmount?.amount).toBe(100)
      expect(result.current?.unitOfAccountAmount).toEqual(TEN_CENTS)
    })

    it("are counted again at the price of the moment when the amount is edited", () => {
      const { result } = renderRequest()
      act(() => result.current?.setAmount(TEN_CENTS))

      mockConvertMoneyAmount.mockImplementation((moneyAmount, toCurrency) => ({
        amount: moneyAmount.amount * 11,
        currency: toCurrency,
        currencyCode: toCurrency,
      }))
      act(() => result.current?.setAmount({ ...TEN_CENTS, amount: 20 }))

      expect(lastParamsFor(CardCollateralDepositMethod.Lightning)?.amountSats).toBe(220)
    })

    it.each([
      [CardCollateralDepositMethod.Lightning, PaymentRequestState.Converting],
      [CardCollateralDepositMethod.Lightning, PaymentRequestState.Paid],
      [CardCollateralDepositMethod.Onchain, PaymentRequestState.Converting],
      [CardCollateralDepositMethod.Onchain, PaymentRequestState.Paid],
    ])(
      "cannot be edited while the %s deposit is %s, so it is still followed",
      (method, state) => {
        const { result, rerender } = renderRequest()
        act(() => result.current?.setAmount(TEN_CENTS))

        setDeposit(method, { state })
        rerender({})
        act(() => result.current?.setAmount({ ...TEN_CENTS, amount: 20 }))

        expect(result.current?.canSetAmount).toBe(false)
        expect(lastParamsFor(CardCollateralDepositMethod.Lightning)?.amountSats).toBe(100)
      },
    )
  })

  it("reads a refused address as failed", () => {
    setDeposit(CardCollateralDepositMethod.Onchain, { state: PaymentRequestState.Error })

    const { result } = renderRequest()

    expect(result.current?.onchainAddressFailed).toBe(true)
  })

  describe("a mint blink-card refused", () => {
    const refused = { code: "UNEXPECTED", message: "Refused" }

    it.each([
      [CardCollateralDepositMethod.Lightning, "retryInvoice", "retryOnchainAddress"],
      [CardCollateralDepositMethod.Onchain, "retryOnchainAddress", "retryInvoice"],
    ] as const)(
      "can be tried again for the %s deposit alone",
      (method, retry, otherRetry) => {
        const regenerate = jest.fn()
        setDeposit(method, {
          state: PaymentRequestState.Error,
          error: refused,
          regenerate,
        })

        const { result } = renderRequest()
        result.current?.[retry]?.()

        expect(regenerate).toHaveBeenCalledTimes(1)
        expect(result.current?.[otherRetry]).toBeUndefined()
      },
    )

    it("isn't offered while too many top-ups wait, since another try is refused the same", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Error,
        error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "Too many" },
      })

      const { result } = renderRequest()

      expect(result.current?.retryOnchainAddress).toBeUndefined()
    })

    it("isn't offered again when blink-card couldn't credit a payment", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Error,
        status: CardCollateralDepositIntentStatus.Failed,
      })

      const { result } = renderRequest()

      expect(result.current?.retryInvoice).toBeUndefined()
    })

    it("isn't offered once a payment reached the other deposit", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Error,
        error: refused,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, {
        destination: "tb1qcard",
        state: PaymentRequestState.Converting,
      })

      const { result } = renderRequest()

      expect(result.current?.retryInvoice).toBeUndefined()
    })
  })

  describe("an address blink-card let expire", () => {
    const expiredAddress = {
      destination: "tb1qcard",
      state: PaymentRequestState.Expired,
      status: CardCollateralDepositIntentStatus.Expired,
    }

    it("is no longer handed out, as a QR, a URI or to copy", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, expiredAddress)

      const { result } = renderRequest()
      act(() => result.current?.setAmount(TEN_CENTS))

      expect(result.current?.onchainState).toBe(PaymentRequestState.Expired)
      expect(result.current?.onchainAddress).toBeUndefined()
      expect(result.current?.getOnchainFullUriFn).toBeUndefined()
      expect(result.current?.getOnchainCopyableFn).toBeUndefined()
      expect(result.current?.onchainAddressFailed).toBe(false)
    })

    it("is minted again for that deposit alone, leaving the invoice as it is", () => {
      const regenerate = jest.fn()
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Created,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, { ...expiredAddress, regenerate })

      const { result } = renderRequest()
      result.current?.retryOnchainAddress?.()

      expect(regenerate).toHaveBeenCalledTimes(1)
      expect(mockRegenerateLightning).not.toHaveBeenCalled()
      expect(result.current?.retryInvoice).toBeUndefined()
    })

    it("isn't replaced once a payment reached the invoice", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        destination: "lnbc100",
        state: PaymentRequestState.Converting,
      })
      setDeposit(CardCollateralDepositMethod.Onchain, expiredAddress)

      const { result } = renderRequest()

      expect(result.current?.retryOnchainAddress).toBeUndefined()
      expect(result.current?.onchainState).toBe(PaymentRequestState.Converting)
    })
  })

  it("mints a new invoice when the expired one is regenerated", () => {
    const { result } = renderRequest()

    result.current?.regenerateInvoice()

    expect(mockRegenerateLightning).toHaveBeenCalled()
  })

  it("names the wait while a payment that arrived is credited", () => {
    setDeposit(CardCollateralDepositMethod.Lightning, {
      state: PaymentRequestState.Converting,
    })

    const { result } = renderRequest()

    expect(result.current?.state).toBe(PaymentRequestState.Converting)
    expect(result.current?.convertingMessage).toBe("Adding to your Card Balance")
  })

  describe("a payment credited to the Card Balance", () => {
    it.each([CardCollateralDepositMethod.Lightning, CardCollateralDepositMethod.Onchain])(
      "reads as paid when it came by %s, and says the sats it credited",
      (method) => {
        setDeposit(method, { state: PaymentRequestState.Paid, creditedSats: 98 })

        const { result } = renderRequest()

        expect(result.current?.state).toBe(PaymentRequestState.Paid)
        expect(toastShow).toHaveBeenCalledWith(
          expect.objectContaining({ type: "success", message: "98 SAT added" }),
        )
      },
    )

    it("says it once, however often the screen draws again", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Paid,
        creditedSats: 98,
      })

      const { rerender } = renderRequest()
      rerender({})
      rerender({})

      expect(toastShow).toHaveBeenCalledTimes(1)
    })

    it("falls back to the amount asked for when blink-card names no credit", () => {
      const { result, rerender } = renderRequest()
      act(() => result.current?.setAmount(TEN_CENTS))

      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Paid,
        creditedSats: null,
      })
      rerender({})

      expect(toastShow).toHaveBeenCalledWith(
        expect.objectContaining({ message: "100 SAT added" }),
      )
    })
  })

  describe("why the invoice failed", () => {
    it("asks to contact support when blink-card could not credit the payment", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Error,
        status: CardCollateralDepositIntentStatus.Failed,
      })

      const { result } = renderRequest()

      expect(result.current?.errorMessage).toBe("Contact support")
    })

    it("says too many top-ups are waiting when blink-card refuses another", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Error,
        error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "Too many" },
      })

      const { result } = renderRequest()

      expect(result.current?.errorMessage).toBe("Too many top-ups")
    })

    it("leaves any other failure to the screen's own error", () => {
      setDeposit(CardCollateralDepositMethod.Lightning, {
        state: PaymentRequestState.Error,
        error: { code: "SERVICE_UNAVAILABLE", message: "Down" },
      })

      const { result } = renderRequest()

      expect(result.current?.errorMessage).toBeUndefined()
    })
  })

  describe("why the address failed", () => {
    it("says the address could not load, since the card has no New to retry with", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Error,
        error: { code: "SERVICE_UNAVAILABLE", message: "Down" },
      })

      const { result } = renderRequest()

      expect(result.current?.onchainErrorMessage).toBe("Could not load the address")
    })

    it("says too many top-ups are waiting when blink-card refuses another", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Error,
        error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "Too many" },
      })

      const { result } = renderRequest()

      expect(result.current?.onchainErrorMessage).toBe("Too many top-ups")
    })

    it("asks to contact support when blink-card could not credit the payment", () => {
      setDeposit(CardCollateralDepositMethod.Onchain, {
        state: PaymentRequestState.Error,
        status: CardCollateralDepositIntentStatus.Failed,
      })

      const { result } = renderRequest()

      expect(result.current?.onchainErrorMessage).toBe("Contact support")
    })
  })
})
