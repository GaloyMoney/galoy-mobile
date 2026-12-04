import { Alert } from "react-native"
import { it } from "@jest/globals"
import { renderHook, act } from "@testing-library/react-hooks"
import { CardStatus } from "@app/graphql/generated"
import {
  CloseCardBlock,
  useCloseCardAccount,
} from "@app/screens/card-screen/card-settings-screen/hooks"

const mockCardCloseMutation = jest.fn()
const mockToastShow = jest.fn()
const mockReplace = jest.fn()
const mockUseCardData = jest.fn()

jest.mock("@app/hooks/use-card-data", () => ({
  useCardData: () => mockUseCardData(),
}))

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardCloseMutation: () => [mockCardCloseMutation, { loading: false }],
}))

type CardBalanceState = {
  availableSats?: number
  pendingSats?: number
}
const emptyBalance: CardBalanceState = { availableSats: 0, pendingSats: 0 }
let mockCardBalance: CardBalanceState = emptyBalance
const mockUseCardBalance = jest.fn()
const mockRefetchBalance = jest.fn()
jest.mock("@app/hooks/use-card-balance", () => ({
  useCardBalance: (options: { skip?: boolean }) => {
    mockUseCardBalance(options)
    return { ...mockCardBalance, refetch: mockRefetchBalance }
  },
}))

/** What reading the balance again, right before the card is canceled, answers. */
const answerRefetch = (balance: CardBalanceState) =>
  mockRefetchBalance.mockResolvedValue({ data: { cardCollateralBalance: balance } })

const mockMoneyAmountToDisplayCurrencyString = jest.fn(
  ({ moneyAmount }: { moneyAmount: { amount: number } }) => `~${moneyAmount.amount} sats`,
)
jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    moneyAmountToDisplayCurrencyString: mockMoneyAmountToDisplayCurrencyString,
  }),
}))

jest.mock("@app/graphql/utils", () => ({
  getErrorMessages: (errors: readonly { message: string }[]) =>
    errors.map((e) => e.message).join(", "),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      CardFlow: {
        CardSettings: {
          closeCardError: () => "Failed to close card account",
          closeCardSuccessTitle: () => "Card Account Closed",
          closeCardSuccessSubtitle: () => "Your Blink Card has been permanently closed.",
          closeCardSuccessButton: () => "Back to Home",
          closeCardBalanceUnknown: () => "Balance unknown",
          closeCardPendingTransactions: () => "Payments pending",
          closeCardBalanceWarning: ({ balance }: { balance: string }) =>
            `Balance of ${balance}`,
        },
      },
      common: { warning: () => "Warning" },
    },
  }),
}))

jest.mock("@app/utils/toast", () => ({
  toastShow: (opts: { message: string }) => mockToastShow(opts),
}))

jest.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    replace: mockReplace,
  }),
}))
describe("useCloseCardAccount", () => {
  let alertSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
    mockUseCardData.mockReturnValue({ card: { id: "card-123" }, hasPhysicalCard: false })
    mockCardBalance = emptyBalance
    answerRefetch(emptyBalance)
  })

  afterEach(() => {
    alertSpy.mockRestore()
  })

  describe("closeBlock", () => {
    it.each<[string, CardBalanceState, CloseCardBlock | undefined]>([
      ["still loading", {}, CloseCardBlock.BalanceUnknown],
      ["missing what is pending", { availableSats: 0 }, CloseCardBlock.BalanceUnknown],
      ["missing what is available", { pendingSats: 0 }, CloseCardBlock.BalanceUnknown],
      [
        "holding a pending payment",
        { availableSats: 50000, pendingSats: 2500 },
        CloseCardBlock.PendingTransactions,
      ],
      [
        "holding a pending refund",
        { availableSats: 0, pendingSats: -2500 },
        CloseCardBlock.PendingTransactions,
      ],
      [
        "holding funds",
        { availableSats: 50000, pendingSats: 0 },
        CloseCardBlock.PositiveBalance,
      ],
      [
        "owing the collateral",
        { availableSats: -2000, pendingSats: 0 },
        CloseCardBlock.NegativeBalance,
      ],
      ["reading zero with nothing pending", emptyBalance, undefined],
    ])("with a balance %s is %s", (_, balance, block) => {
      mockCardBalance = balance

      const { result } = renderHook(() => useCloseCardAccount())

      expect(result.current.closeBlock).toBe(block)
    })
  })

  describe("showCloseBlock", () => {
    it.each([
      [CloseCardBlock.BalanceUnknown, "Balance unknown"],
      [CloseCardBlock.PendingTransactions, "Payments pending"],
      [CloseCardBlock.PositiveBalance, "Balance of ~50000 sats"],
      [CloseCardBlock.NegativeBalance, "Failed to close card account"],
    ])("tells the member why for %s", (block, message) => {
      mockCardBalance = { availableSats: 50000, pendingSats: 0 }

      const { result } = renderHook(() => useCloseCardAccount())
      act(() => result.current.showCloseBlock(block))

      expect(alertSpy).toHaveBeenCalledWith("Warning", message)
    })

    it("still tells the member about the balance when it cannot be converted", () => {
      mockCardBalance = { availableSats: 50000, pendingSats: 0 }
      mockMoneyAmountToDisplayCurrencyString.mockReturnValueOnce(
        undefined as unknown as string,
      )

      const { result } = renderHook(() => useCloseCardAccount())
      act(() => result.current.showCloseBlock(CloseCardBlock.PositiveBalance))

      expect(alertSpy).toHaveBeenCalledWith("Warning", "Balance of ")
    })
  })

  describe("closeCard reads the balance again before canceling", () => {
    it.each<[string, CardBalanceState, string]>([
      ["funds arrived", { availableSats: 7000, pendingSats: 0 }, "Balance of ~7000 sats"],
      ["a payment started", { availableSats: 0, pendingSats: 300 }, "Payments pending"],
      [
        "a payment left it owing",
        { availableSats: -2000, pendingSats: 0 },
        "Failed to close card account",
      ],
      ["the answer has no balance", {}, "Balance unknown"],
    ])("and does not cancel when %s", async (_, latest, message) => {
      answerRefetch(latest)

      const { result } = renderHook(() => useCloseCardAccount())
      await act(async () => {
        await result.current.closeCard()
      })

      expect(mockRefetchBalance).toHaveBeenCalledTimes(1)
      expect(alertSpy).toHaveBeenCalledWith("Warning", message)
      expect(mockCardCloseMutation).not.toHaveBeenCalled()
    })

    it("and does not cancel when the balance cannot be read", async () => {
      mockRefetchBalance.mockRejectedValue(new Error("Symphony down"))

      const { result } = renderHook(() => useCloseCardAccount())
      await act(async () => {
        await result.current.closeCard()
      })

      expect(alertSpy).toHaveBeenCalledWith("Warning", "Balance unknown")
      expect(mockCardCloseMutation).not.toHaveBeenCalled()
    })

    it("and does not cancel when the answer has no data", async () => {
      mockRefetchBalance.mockResolvedValue({ data: undefined })

      const { result } = renderHook(() => useCloseCardAccount())
      await act(async () => {
        await result.current.closeCard()
      })

      expect(alertSpy).toHaveBeenCalledWith("Warning", "Balance unknown")
      expect(mockCardCloseMutation).not.toHaveBeenCalled()
    })

    it("is loading while it reads, and a second tap meanwhile does not read again", async () => {
      let answer: (value: unknown) => void = () => undefined
      mockRefetchBalance.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        }),
      )
      mockCardCloseMutation.mockResolvedValue({
        data: { cardUpdate: { id: "card-123", status: CardStatus.Canceled } },
      })

      const { result } = renderHook(() => useCloseCardAccount())
      expect(result.current.loading).toBe(false)

      let first: Promise<void> = Promise.resolve()
      act(() => {
        first = result.current.closeCard()
      })
      expect(result.current.loading).toBe(true)

      await act(async () => {
        await result.current.closeCard()
      })
      expect(mockRefetchBalance).toHaveBeenCalledTimes(1)
      expect(mockToastShow).not.toHaveBeenCalled()

      await act(async () => {
        answer({ data: { cardCollateralBalance: emptyBalance } })
        await first
      })
      expect(result.current.loading).toBe(false)
      expect(mockCardCloseMutation).toHaveBeenCalledTimes(1)
    })

    it("closes once when two taps start before either settles", async () => {
      mockCardCloseMutation.mockResolvedValue({
        data: { cardUpdate: { id: "card-123", status: CardStatus.Canceled } },
      })

      const { result } = renderHook(() => useCloseCardAccount())
      const { closeCard } = result.current
      await act(async () => {
        await Promise.all([closeCard(), closeCard()])
      })

      expect(mockRefetchBalance).toHaveBeenCalledTimes(1)
      expect(mockCardCloseMutation).toHaveBeenCalledTimes(1)
      expect(mockReplace).toHaveBeenCalledTimes(1)
    })
  })

  it("reads the member's Card Balance only with a card", () => {
    renderHook(() => useCloseCardAccount())
    expect(mockUseCardBalance).toHaveBeenLastCalledWith({ skip: false })

    mockUseCardData.mockReturnValue({ card: null, hasPhysicalCard: false })
    renderHook(() => useCloseCardAccount())
    expect(mockUseCardBalance).toHaveBeenLastCalledWith({ skip: true })
  })

  it("does nothing when card is not available", async () => {
    mockUseCardData.mockReturnValue({ card: null, hasPhysicalCard: false })

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockCardCloseMutation).not.toHaveBeenCalled()
  })

  it("calls cardCloseMutation with correct variables", async () => {
    mockCardCloseMutation.mockResolvedValue({
      data: { cardUpdate: { id: "card-123", status: CardStatus.Canceled } },
    })

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockCardCloseMutation).toHaveBeenCalledWith({
      variables: { input: { cardId: "card-123", status: CardStatus.Canceled } },
    })
  })

  it("navigates to cardStatusScreen on success", async () => {
    mockCardCloseMutation.mockResolvedValue({
      data: { cardUpdate: { id: "card-123", status: CardStatus.Canceled } },
    })

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockReplace).toHaveBeenCalledWith("cardStatusScreen", {
      title: "Card Account Closed",
      subtitle: "Your Blink Card has been permanently closed.",
      buttonLabel: "Back to Home",
      navigateTo: "Primary",
      iconName: "info",
      iconColor: "red",
      showCard: false,
      showAddToWallet: false,
    })
  })

  it("shows toast on GraphQL errors", async () => {
    mockCardCloseMutation.mockResolvedValue({
      data: null,
      errors: [{ message: "Card not found" }],
    })

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Card not found" }),
    )
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it("shows warning toast when cardUpdate returns null", async () => {
    mockCardCloseMutation.mockResolvedValue({
      data: { cardUpdate: null },
    })

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Failed to close card account",
        type: "warning",
      }),
    )
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it("shows toast on thrown error", async () => {
    mockCardCloseMutation.mockRejectedValue(new Error("Network failure"))

    const { result } = renderHook(() => useCloseCardAccount())

    await act(async () => {
      await result.current.closeCard()
    })

    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Network failure" }),
    )
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
