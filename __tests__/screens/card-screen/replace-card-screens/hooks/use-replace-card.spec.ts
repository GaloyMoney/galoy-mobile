import { it } from "@jest/globals"
import { renderHook, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import { useReplaceCard } from "@app/screens/card-screen/replace-card-screens/hooks/use-replace-card"
import { Issue } from "@app/screens/card-screen/replace-card-screens/steps/types"

const mockMutate = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardReplaceMutation: () => [mockMutate, { loading: false }],
}))

jest.mock("@app/graphql/utils", () => ({
  getErrorMessages: (errors: { message: string }[]) =>
    errors.map((e) => e.message).join(", "),
}))

jest.mock("@app/utils/toast", () => ({
  toastShow: jest.fn(),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      CardFlow: {
        ReplaceCard: {
          errors: {
            replaceFailed: () => "Failed to replace card. Please try again.",
          },
        },
      },
    },
  }),
}))

import { toastShow } from "@app/utils/toast"

const ADDRESS = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "Apt 4B",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

const REQUEST = {
  cardId: "card-123",
  issue: Issue.Damaged,
  shippingAddress: ADDRESS,
  phoneNumber: "+15555550123",
}

describe("useReplaceCard", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
  })

  it("requests the replacement with its reason, address and the courier", async () => {
    mockMutate.mockResolvedValue({
      data: { cardReplace: { id: "replacement-1" } },
      errors: undefined,
    })

    const { result } = renderHook(() => useReplaceCard())

    let isRequested = false
    await act(async () => {
      isRequested = await result.current.replaceCard(REQUEST)
    })

    expect(isRequested).toBe(true)
    expect(mockMutate).toHaveBeenCalledWith({
      variables: {
        input: {
          cardId: "card-123",
          reason: "DAMAGED",
          shippingAddress: { ...ADDRESS, phoneNumber: "+15555550123" },
          deliveryOption: "COURIER",
        },
      },
    })
  })

  it.each([
    [Issue.Lost, "LOST"],
    [Issue.Stolen, "STOLEN"],
    [Issue.Damaged, "DAMAGED"],
  ])("sends a %s card as the %s reason", async (issue, reason) => {
    mockMutate.mockResolvedValue({
      data: { cardReplace: { id: "replacement-1" } },
      errors: undefined,
    })

    const { result } = renderHook(() => useReplaceCard())

    await act(async () => {
      await result.current.replaceCard({ ...REQUEST, issue })
    })

    expect(mockMutate).toHaveBeenCalledWith({
      variables: { input: expect.objectContaining({ reason }) },
    })
  })

  it("shows toast on GraphQL errors", async () => {
    mockMutate.mockResolvedValue({
      data: null,
      errors: [{ message: "Some error" }],
    })

    const { result } = renderHook(() => useReplaceCard())

    let isRequested = true
    await act(async () => {
      isRequested = await result.current.replaceCard(REQUEST)
    })

    expect(isRequested).toBe(false)
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Some error" }),
    )
  })

  it("shows toast when cardReplace is null", async () => {
    mockMutate.mockResolvedValue({
      data: { cardReplace: null },
      errors: undefined,
    })

    const { result } = renderHook(() => useReplaceCard())

    let isRequested = true
    await act(async () => {
      isRequested = await result.current.replaceCard(REQUEST)
    })

    expect(isRequested).toBe(false)
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Failed to replace card. Please try again.",
      }),
    )
  })

  it("shows toast on network error", async () => {
    mockMutate.mockRejectedValue(new Error("Network error"))

    const { result } = renderHook(() => useReplaceCard())

    let isRequested = true
    await act(async () => {
      isRequested = await result.current.replaceCard(REQUEST)
    })

    expect(isRequested).toBe(false)
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Network error" }),
    )
  })
})
