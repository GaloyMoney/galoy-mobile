import { act, renderHook } from "@testing-library/react-native"

import { CardStatus } from "@app/graphql/generated"
import { useTransferCard } from "@app/screens/conversion-flow/hooks/use-transfer-card"

const mockIsCardBackendAvailable = jest.fn()
jest.mock("@app/hooks/use-is-card-backend-available", () => ({
  useIsCardBackendAvailable: () => mockIsCardBackendAvailable(),
}))

const mockUseActiveWallet = jest.fn()
jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => mockUseActiveWallet(),
}))

const mockUseCardData = jest.fn()
jest.mock("@app/hooks/use-card-data", () => ({
  useCardData: (options: { skip: boolean }) => mockUseCardData(options),
}))

const mockUseCardBalance = jest.fn()
jest.mock("@app/hooks/use-card-balance", () => ({
  useCardBalance: (options: { skip: boolean }) => mockUseCardBalance(options),
}))

const cardWith = (status: CardStatus, id = "card-1") => ({ id, status })

type CardAnswer = ReturnType<typeof cardWith>

const mockRefetch = jest.fn()

/** The card lookup's answer: the newest card, and the newest one the member can use. */
const answerWith = ({
  card,
  usableCard,
  hasLoaded = true,
  error,
}: {
  card?: CardAnswer
  usableCard?: CardAnswer
  hasLoaded?: boolean
  error?: Error
}) =>
  mockUseCardData.mockReturnValue({
    card,
    usableCard,
    hasLoaded,
    error,
    refetch: mockRefetch,
  })

const usable = (status: CardStatus) => {
  const card = cardWith(status)
  return { card, usableCard: card }
}

describe("useTransferCard", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsCardBackendAvailable.mockReturnValue(true)
    mockUseActiveWallet.mockReturnValue({ isSelfCustodial: false })
    mockUseCardBalance.mockReturnValue({ availableSats: 125000 })
    mockRefetch.mockResolvedValue({})
    answerWith(usable(CardStatus.Active))
  })

  it("offers an active card with the sats it can spend", () => {
    const { result } = renderHook(() => useTransferCard())

    expect(mockUseCardData).toHaveBeenCalledWith({ skip: false })
    expect(mockUseCardBalance).toHaveBeenCalledWith({ skip: false })
    expect(result.current).toMatchObject({
      card: { id: "card-1", availableSats: 125000 },
      isPending: false,
      hasLookupFailed: false,
    })
  })

  it("offers a frozen card, which still holds its balance", () => {
    answerWith(usable(CardStatus.Locked))

    const { result } = renderHook(() => useTransferCard())

    expect(result.current.card?.id).toBe("card-1")
  })

  it("offers the card in use under a physical card still waiting for its PIN", () => {
    answerWith({
      card: cardWith(CardStatus.NotActivated, "card-2"),
      usableCard: cardWith(CardStatus.Active),
    })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current.card?.id).toBe("card-1")
    expect(mockUseCardBalance).toHaveBeenCalledWith({ skip: false })
  })

  it("leaves out a card that can no longer be used", () => {
    answerWith({ card: cardWith(CardStatus.Canceled) })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current.card).toBeUndefined()
    expect(mockUseCardBalance).toHaveBeenCalledWith({ skip: true })
  })

  it("asks nothing where the card service is not available", () => {
    mockIsCardBackendAvailable.mockReturnValue(false)
    answerWith({ hasLoaded: false })

    const { result } = renderHook(() => useTransferCard())

    expect(mockUseCardData).toHaveBeenCalledWith({ skip: true })
    expect(result.current).toMatchObject({
      card: undefined,
      isPending: false,
      hasLookupFailed: false,
    })
  })

  it("asks nothing for a self-custodial account, whose card belongs to another", () => {
    mockUseActiveWallet.mockReturnValue({ isSelfCustodial: true })
    answerWith({ hasLoaded: false })

    const { result } = renderHook(() => useTransferCard())

    expect(mockUseCardData).toHaveBeenCalledWith({ skip: true })
    expect(result.current.isPending).toBe(false)
  })

  it("waits while the card lookup has not answered", () => {
    answerWith({ hasLoaded: false })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current).toMatchObject({ card: undefined, isPending: true })
  })

  it("stops waiting when the card lookup fails, and says it failed", () => {
    answerWith({ hasLoaded: false, error: new Error("Network request failed") })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current).toMatchObject({
      card: undefined,
      isPending: false,
      hasLookupFailed: true,
    })
  })

  it("doesn't take an error of a lookup it never asked for as a failed one", () => {
    mockIsCardBackendAvailable.mockReturnValue(false)
    answerWith({ hasLoaded: false, error: new Error("stale") })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current.hasLookupFailed).toBe(false)
  })

  it("asks for the card again, and a retry that fails shows as the lookup's error", async () => {
    mockRefetch.mockRejectedValueOnce(new Error("Network request failed"))
    answerWith({ hasLoaded: false, error: new Error("Network request failed") })
    const { result } = renderHook(() => useTransferCard())

    await act(async () => {
      await result.current.retryLookup()
    })

    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it("keeps the card a lookup had answered with when a later one fails", () => {
    answerWith({
      ...usable(CardStatus.Active),
      error: new Error("Network request failed"),
    })

    const { result } = renderHook(() => useTransferCard())

    expect(result.current).toMatchObject({
      card: { id: "card-1", availableSats: 125000 },
      hasLookupFailed: false,
    })
  })
})
