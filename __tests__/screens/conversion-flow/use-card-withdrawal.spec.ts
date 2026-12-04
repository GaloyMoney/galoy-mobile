import { ApolloError } from "@apollo/client"
import { GraphQLError } from "graphql"
import Crypto from "react-native-quick-crypto"
import { act, renderHook } from "@testing-library/react-native"

import {
  CardCollateralWithdrawalStatus,
  HomeAuthedDocument,
} from "@app/graphql/generated"
import {
  CardWithdrawalAttempt,
  loadCardWithdrawalAttempt,
} from "@app/screens/conversion-flow/hooks/card-transfer-attempt"
import { useCardWithdrawal } from "@app/screens/conversion-flow/hooks/use-card-withdrawal"

/** The phone's storage, kept in memory across the test like the real one across launches. */
const mockStorage = new Map<string, string>()
const mockGetItem = jest.fn((key: string) =>
  Promise.resolve(mockStorage.get(key) ?? null),
)
const storeItem = async (key: string, value: string) => {
  mockStorage.set(key, value)
}
const mockSetItem = jest.fn(storeItem)
const mockRemoveItem = jest.fn(async (key: string) => {
  mockStorage.delete(key)
})
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: (key: string) => mockGetItem(key),
    setItem: (key: string, value: string) => mockSetItem(key, value),
    removeItem: (key: string) => mockRemoveItem(key),
  },
}))

const ACCOUNT_ID = "account-1"
let mockAccountId: string | undefined = ACCOUNT_ID
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({
    activeAccount: mockAccountId ? { id: mockAccountId } : undefined,
  }),
}))

const mockWithdraw = jest.fn()
let mockWithdrawing = false
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardCollateralWithdrawMutation: () => [mockWithdraw, { loading: mockWithdrawing }],
}))

const mockUuid = Crypto.randomUUID as jest.Mock

const mockLL = {
  common: { error: () => "Something went wrong" },
  CardFlow: {
    CardBalanceTransfer: {
      insufficient: () => "Not enough on the card",
      refused: () => "This transfer was refused",
      unavailable: () => "Not available yet",
      inReview: () => "We're checking this transfer",
      earlierTransferArrived: () => "Your last transfer already went through",
    },
  },
}
jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({ LL: mockLL }),
}))

const mockHaptic = jest.fn()
jest.mock("@app/utils/haptics", () => ({
  haptics: {
    success: () => mockHaptic("success"),
    error: () => mockHaptic("error"),
  },
}))

const mockRecordAppError = jest.fn()
jest.mock("@app/utils/error-reporting", () => ({
  ...jest.requireActual("@app/utils/error-reporting"),
  recordAppError: (...args: unknown[]) => mockRecordAppError(...args),
}))

const withdrawalAt = (status: CardCollateralWithdrawalStatus) => ({
  data: {
    cardCollateralWithdraw: {
      __typename: "CardCollateralWithdrawal",
      id: "withdrawal-1",
      amountSats: 21420,
      status,
      requestedAt: "2026-11-26T19:00:00Z",
    },
  },
})

const refusal = (code: string) =>
  new ApolloError({
    graphQLErrors: [new GraphQLError("Refused", { extensions: { code } })],
  })

/** What an earlier move left kept, as the screen or the app left it. */
const keptAttempt = (
  overrides: Partial<CardWithdrawalAttempt> = {},
): CardWithdrawalAttempt => ({
  idempotencyKey: "key-0",
  amountSats: 21420,
  isReceived: false,
  ...overrides,
})

const keep = (attempt: CardWithdrawalAttempt) =>
  mockStorage.set(`cardTransferAttempt:withdrawal:${ACCOUNT_ID}`, JSON.stringify(attempt))

const kept = () => loadCardWithdrawalAttempt(ACCOUNT_ID)

const sentRequests = () =>
  mockWithdraw.mock.calls.map(([options]) => options.variables.input)

describe("useCardWithdrawal", () => {
  const onSuccess = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockStorage.clear()
    mockSetItem.mockImplementation(storeItem)
    mockAccountId = ACCOUNT_ID
    mockWithdrawing = false
    mockUuid.mockReset()
    mockUuid.mockReturnValueOnce("key-1").mockReturnValueOnce("key-2")
    mockWithdraw.mockResolvedValue(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
  })

  const run = async (hook: { current: ReturnType<typeof useCardWithdrawal> }) => {
    await act(async () => {
      await hook.current.execute({ amountSats: 21420 })
    })
  }

  it("moves the sats to the Bitcoin wallet under a key of its own", async () => {
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).toHaveBeenCalledWith({
      variables: { input: { amountSats: 21420, idempotencyKey: "key-1" } },
      refetchQueries: [HomeAuthedDocument],
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(mockHaptic).toHaveBeenCalledWith("success")
  })

  it("counts a withdrawal still on its way as done for the member", async () => {
    mockWithdraw.mockResolvedValue(
      withdrawalAt(CardCollateralWithdrawalStatus.Processing),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("sends the same key again on a retry after a lost answer", async () => {
    mockWithdraw.mockRejectedValueOnce(new Error("Network request failed"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("Network request failed")
    await run(result)

    const keys = mockWithdraw.mock.calls.map(
      ([options]) => options.variables.input.idempotencyKey,
    )
    expect(keys).toEqual(["key-1", "key-1"])
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("says a withdrawal refused by its status was refused, and starts a new move next time", async () => {
    mockWithdraw.mockResolvedValueOnce(
      withdrawalAt(CardCollateralWithdrawalStatus.Refused),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("This transfer was refused")
    await run(result)

    const keys = mockWithdraw.mock.calls.map(
      ([options]) => options.variables.input.idempotencyKey,
    )
    expect(keys).toEqual(["key-1", "key-2"])
  })

  it("says the Card Balance falls short when blink-card refuses with its code", async () => {
    mockWithdraw.mockRejectedValueOnce(refusal("INSUFFICIENT_CARD_BALANCE"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("Not enough on the card")
    await run(result)

    const keys = mockWithdraw.mock.calls.map(
      ([options]) => options.variables.input.idempotencyKey,
    )
    expect(keys).toEqual(["key-1", "key-2"])
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("says the transfer was refused when blink-card refuses it for good, and starts a new move next time", async () => {
    mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWAL_REFUSED"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("This transfer was refused")
    expect(await kept()).toBeNull()
    await run(result)

    const keys = mockWithdraw.mock.calls.map(
      ([options]) => options.variables.input.idempotencyKey,
    )
    expect(keys).toEqual(["key-1", "key-2"])
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("says withdrawals aren't available yet while they are switched off, and keeps nothing", async () => {
    mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWALS_DISABLED"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Not available yet")
    expect(await kept()).toBeNull()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("shows another refusal's message and keeps the key", async () => {
    mockWithdraw.mockRejectedValueOnce(refusal("SERVICE_UNAVAILABLE"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("Refused")
    await run(result)

    const keys = mockWithdraw.mock.calls.map(
      ([options]) => options.variables.input.idempotencyKey,
    )
    expect(keys).toEqual(["key-1", "key-1"])
  })

  it("says support is checking a withdrawal left in review, and keeps it as received", async () => {
    mockWithdraw.mockResolvedValue(withdrawalAt(CardCollateralWithdrawalStatus.InReview))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("We're checking this transfer")
    expect(mockRecordAppError).toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(await kept()).toMatchObject({
      idempotencyKey: "key-1",
      amountSats: 21420,
      isReceived: true,
    })
  })

  it("still says a withdrawal is in review when it can't be kept as received", async () => {
    mockWithdraw.mockResolvedValue(withdrawalAt(CardCollateralWithdrawalStatus.InReview))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    mockSetItem.mockImplementation(async (key: string, value: string) => {
      if (value.includes('"isReceived":true')) throw new Error("disk full")
      mockStorage.set(key, value)
    })

    await run(result)

    expect(result.current.errorMessage).toBe("We're checking this transfer")
    expect(mockRecordAppError).toHaveBeenCalledTimes(2)
  })

  it("shows a generic error for an answer without a withdrawal", async () => {
    mockWithdraw.mockResolvedValue({ data: null })
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Something went wrong")
    expect(mockHaptic).toHaveBeenCalledWith("error")
  })

  it("withdraws once while a withdrawal is out", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockWithdraw.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await act(async () => {
      const first = result.current.execute({ amountSats: 21420 })
      const second = result.current.execute({ amountSats: 21420 })
      answer(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      await Promise.all([first, second])
    })

    expect(mockWithdraw).toHaveBeenCalledTimes(1)
  })

  it("tells while the withdrawal is out", () => {
    mockWithdrawing = true
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    expect(result.current.loading).toBe(true)
  })

  it("keeps the key before the withdrawal goes out, and forgets it once moved", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockWithdraw.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    let pending: Promise<void> = Promise.resolve()
    await act(async () => {
      pending = result.current.execute({ amountSats: 21420 })
    })
    expect(await kept()).toMatchObject({ idempotencyKey: "key-1", isReceived: false })

    await act(async () => {
      answer(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      await pending
    })
    expect(await kept()).toBeNull()
  })

  it("doesn't send a withdrawal whose key it couldn't keep", async () => {
    mockSetItem.mockRejectedValueOnce(new Error("disk full"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("disk full")
  })

  it("moves nothing when what was kept can't be read", async () => {
    mockGetItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).not.toHaveBeenCalled()
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("still counts the move as done when its key can't be forgotten", async () => {
    mockRemoveItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("moves nothing without an account to keep the move for", async () => {
    mockAccountId = undefined
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Something went wrong")
  })

  describe("after leaving the screen or restarting the app", () => {
    it("sends the same key after the screen was left on a lost answer", async () => {
      mockWithdraw.mockRejectedValueOnce(new Error("Network request failed"))
      const first = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(first.result)
      first.unmount()

      const second = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(second.result)

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-1" },
        { amountSats: 21420, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(await kept()).toBeNull()
    })

    it("sends the key a previous launch kept for the same amount", async () => {
      keep(keptAttempt())
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(mockUuid).not.toHaveBeenCalled()
    })

    it("starts no new withdrawal after one was left in review", async () => {
      mockWithdraw.mockResolvedValue(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const first = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(first.result)
      first.unmount()

      const second = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(second.result)

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-1" },
        { amountSats: 21420, idempotencyKey: "key-1" },
      ])
      expect(second.result.current.errorMessage).toBe("We're checking this transfer")
    })

    it("reads a withdrawal in review under its own amount when another is asked for", async () => {
      keep(keptAttempt({ isReceived: true }))
      mockWithdraw.mockResolvedValue(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("We're checking this transfer")
      expect(await kept()).toMatchObject({ idempotencyKey: "key-0", isReceived: true })
    })

    it("tells a withdrawal that left review went through, and moves nothing more", async () => {
      keep(keptAttempt({ isReceived: true }))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Your last transfer already went through")
      expect(onSuccess).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()
    })

    it("moves the new amount under a new key once the one in review was refused", async () => {
      keep(keptAttempt({ isReceived: true }))
      mockWithdraw
        .mockRejectedValueOnce(refusal("INSUFFICIENT_CARD_BALANCE"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("asks for an unanswered move exactly as it went out before another amount", async () => {
      keep(keptAttempt())
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Your last transfer already went through")
      expect(onSuccess).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()
    })

    it("moves another amount under a new key once the unanswered move was refused", async () => {
      keep(keptAttempt())
      mockWithdraw
        .mockRejectedValueOnce(refusal("INSUFFICIENT_CARD_BALANCE"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("moves another amount under a new key once the unanswered move was refused for good", async () => {
      keep(keptAttempt())
      mockWithdraw
        .mockRejectedValueOnce(refusal("CARD_WITHDRAWAL_REFUSED"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("keeps an unanswered move and sends nothing new while withdrawals are switched off", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWALS_DISABLED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Not available yet")
      expect(await kept()).toEqual(keptAttempt())
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it("keeps a move in review and sends nothing new while withdrawals are switched off", async () => {
      keep(keptAttempt({ isReceived: true }))
      mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWALS_DISABLED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 21420 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Not available yet")
      expect(await kept()).toEqual(keptAttempt({ isReceived: true }))
    })

    it("keeps the key on a retry of the same amount while withdrawals are switched off", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWALS_DISABLED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Not available yet")
      expect(await kept()).toEqual(keptAttempt())
    })

    it("forgets the key once a retry of the same amount is refused for good", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWAL_REFUSED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("This transfer was refused")
      expect(await kept()).toBeNull()
    })

    it("moves the new amount under a new key once the one in review was refused for good", async () => {
      keep(keptAttempt({ isReceived: true }))
      mockWithdraw
        .mockRejectedValueOnce(refusal("CARD_WITHDRAWAL_REFUSED"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("keeps an unanswered move that blink-card left in review as received", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValue(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("We're checking this transfer")
      expect(await kept()).toMatchObject({
        idempotencyKey: "key-0",
        amountSats: 21420,
        isReceived: true,
      })
    })

    it("keeps an unanswered move while asking for it again gets no answer", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValueOnce(new Error("Network request failed"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Network request failed")
      expect(mockUuid).not.toHaveBeenCalled()
      expect(await kept()).toEqual(keptAttempt())
    })

    it("keeps each move's own amount, so a lost answer after a change of amount is asked for as it went out", async () => {
      keep(keptAttempt())
      mockWithdraw
        .mockRejectedValueOnce(refusal("INSUFFICIENT_CARD_BALANCE"))
        .mockRejectedValueOnce(new Error("Network request failed"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })
      expect(await kept()).toEqual({
        idempotencyKey: "key-1",
        amountSats: 5000,
        isReceived: false,
      })

      await act(async () => {
        await result.current.execute({ amountSats: 7000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(result.current.errorMessage).toBe("Your last transfer already went through")
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it("still asks for a move kept days ago, never under a new key", async () => {
      keep(keptAttempt())
      const daysLater = Date.now() + 3 * 24 * 60 * 60 * 1000
      const now = jest.spyOn(Date, "now").mockReturnValue(daysLater)
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      try {
        await act(async () => {
          await result.current.execute({ amountSats: 5000 })
        })
      } finally {
        now.mockRestore()
      }

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(mockUuid).not.toHaveBeenCalled()
    })

    it("keeps a withdrawal in review when reading it comes back empty", async () => {
      keep(keptAttempt({ isReceived: true }))
      mockWithdraw.mockResolvedValue({ data: null })
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Something went wrong")
      expect(await kept()).toMatchObject({ idempotencyKey: "key-0", isReceived: true })
    })
  })
})
