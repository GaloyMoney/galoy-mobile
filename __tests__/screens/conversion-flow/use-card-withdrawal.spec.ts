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
import { CARD_MOVE_TIMEOUT_MS } from "@app/screens/conversion-flow/hooks/card-move"
import {
  CARD_WITHDRAWAL_RETRY_MS,
  useCardWithdrawal,
} from "@app/screens/conversion-flow/hooks/use-card-withdrawal"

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
/** The signed-in Blink account, as Home holds it. */
let mockAccountId: string | undefined = ACCOUNT_ID
const readAccount = () =>
  Promise.resolve({ data: { me: { defaultAccount: { id: mockAccountId } } } })
const mockReadAccount = jest.fn(readAccount)

const mockWithdraw = jest.fn()
let mockWithdrawing = false
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardCollateralWithdrawMutation: () => [mockWithdraw, { loading: mockWithdrawing }],
  useSendAttemptAccountLazyQuery: () => [mockReadAccount],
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
      earlierTransferArrived: () => "Your last transfer went through",
      earlierTransferPending: () => "Your last transfer is still being confirmed",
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

/** When an earlier move last went out: moments before the test, inside the retry window. */
const SENT_JUST_NOW = Date.now()

/** What an earlier move left kept, as the screen or the app left it. */
const keptAttempt = (
  overrides: Partial<CardWithdrawalAttempt> = {},
): CardWithdrawalAttempt => ({
  idempotencyKey: "key-0",
  amountSats: 21420,
  sentAtMs: SENT_JUST_NOW,
  ...overrides,
})

const keep = (attempt: CardWithdrawalAttempt, ownerId = ACCOUNT_ID) =>
  mockStorage.set(`cardTransferAttempt:withdrawal:${ownerId}`, JSON.stringify(attempt))

const kept = (ownerId = ACCOUNT_ID) => loadCardWithdrawalAttempt(ownerId)

/** A move kept as sent, with whenever it last went out. */
const keptAs = (idempotencyKey: string, amountSats: number) => ({
  idempotencyKey,
  amountSats,
  sentAtMs: expect.any(Number),
})

/** What each of the move's requests goes out with: the signal its deadline gives up. */
const DEADLINE_CONTEXT = { requestSignal: expect.any(AbortSignal) }

/** A request that never settles until its deadline gives it up. */
const hangingUntilGivenUp = (options: { context: { requestSignal: AbortSignal } }) =>
  new Promise((_, reject) => {
    options.context.requestSignal.addEventListener("abort", () =>
      reject(new Error("Aborted")),
    )
  })

const sentRequests = () =>
  mockWithdraw.mock.calls.map(([options]) => options.variables.input)

const onSuccess = jest.fn()

const resetMocks = () => {
  jest.clearAllMocks()
  mockStorage.clear()
  mockSetItem.mockImplementation(storeItem)
  mockAccountId = ACCOUNT_ID
  mockReadAccount.mockImplementation(readAccount)
  mockWithdrawing = false
  mockUuid.mockReset()
  mockUuid.mockReturnValueOnce("key-1").mockReturnValueOnce("key-2")
  mockWithdraw.mockResolvedValue(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
}

const run = async (hook: { current: ReturnType<typeof useCardWithdrawal> }) => {
  await act(async () => {
    await hook.current.execute({ amountSats: 21420 })
  })
}

describe("useCardWithdrawal", () => {
  beforeEach(resetMocks)

  it("moves the sats to the Bitcoin wallet under a key of its own", async () => {
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).toHaveBeenCalledWith({
      variables: { input: { amountSats: 21420, idempotencyKey: "key-1" } },
      refetchQueries: [HomeAuthedDocument],
      context: DEADLINE_CONTEXT,
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledWith("done")
    expect(mockHaptic).toHaveBeenCalledWith("success")
  })

  it("tells a withdrawal blink-card still has to finish is on its way", async () => {
    mockWithdraw.mockResolvedValue(
      withdrawalAt(CardCollateralWithdrawalStatus.Processing),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledWith("onItsWay")
    expect(await kept()).toMatchObject({ answeredAs: "onItsWay", isOutcomeShown: false })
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

  it("says support is checking a withdrawal left in review, and forgets it so the next move goes out", async () => {
    mockWithdraw.mockResolvedValueOnce(
      withdrawalAt(CardCollateralWithdrawalStatus.InReview),
    )
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("We're checking this transfer")
    expect(mockRecordAppError).toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(await kept()).toBeNull()

    await run(result)

    expect(sentRequests()).toEqual([
      { amountSats: 21420, idempotencyKey: "key-1" },
      { amountSats: 21420, idempotencyKey: "key-2" },
    ])
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("still says a withdrawal is in review when it can't be forgotten", async () => {
    mockWithdraw.mockResolvedValue(withdrawalAt(CardCollateralWithdrawalStatus.InReview))
    mockRemoveItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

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

  it("withdraws once while a withdrawal swiped on another screen is out, shown there as in progress", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockWithdraw.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const left = renderHook(() => useCardWithdrawal({ onSuccess }))
    const reopened = renderHook(() => useCardWithdrawal({ onSuccess }))

    let first: Promise<void> = Promise.resolve()
    try {
      await act(async () => {
        first = left.result.current.execute({ amountSats: 21420 })
      })
      expect(reopened.result.current.loading).toBe(true)
      await run(reopened.result)

      expect(reopened.result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
    } finally {
      await act(async () => {
        answer(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
        await first
      })
    }
    expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-1" }])
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(reopened.result.current.loading).toBe(false)
  })

  it("tells a move given up at its deadline before anything went out that it failed, keeping nothing", async () => {
    jest.useFakeTimers()
    try {
      const readUntilGivenUp = (options: { context: { requestSignal: AbortSignal } }) =>
        new Promise((resolve) => {
          options.context.requestSignal.addEventListener("abort", () =>
            resolve({ data: undefined, error: new Error("Aborted") }),
          )
        })
      mockReadAccount.mockImplementationOnce(readUntilGivenUp as never)
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      let first: Promise<void> = Promise.resolve()
      await act(async () => {
        first = result.current.execute({ amountSats: 21420 })
      })
      await act(async () => {
        jest.advanceTimersByTime(CARD_MOVE_TIMEOUT_MS)
        await first
      })

      expect(result.current.errorMessage).toBe("Something went wrong")
      expect(mockWithdraw).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it("gives a withdrawal that never settles up at the move's deadline, keeps it, and sends its key again next time", async () => {
    jest.useFakeTimers()
    try {
      mockWithdraw.mockImplementationOnce(hangingUntilGivenUp)
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      let first: Promise<void> = Promise.resolve()
      await act(async () => {
        first = result.current.execute({ amountSats: 21420 })
      })
      await act(async () => {
        jest.advanceTimersByTime(CARD_MOVE_TIMEOUT_MS)
        await first
      })

      expect(result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
      expect(await kept()).toEqual(keptAs("key-1", 21420))

      await run(result)

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-1" },
        { amountSats: 21420, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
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

  it("keeps the key before the withdrawal goes out, and as answered, its outcome not seen yet, once moved", async () => {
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
    expect(await kept()).toEqual(keptAs("key-1", 21420))

    await act(async () => {
      answer(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      await pending
    })
    expect(await kept()).toEqual({
      ...keptAs("key-1", 21420),
      answeredAs: "done",
      isOutcomeShown: false,
    })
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

  it("still counts the move as done when it can't be kept as answered", async () => {
    mockSetItem.mockImplementationOnce(storeItem).mockRejectedValueOnce(new Error("disk"))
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

  it("moves nothing when the account can't be read", async () => {
    mockReadAccount.mockResolvedValueOnce({
      data: undefined,
      error: new ApolloError({ errorMessage: "Network request failed" }),
    } as never)
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(mockWithdraw).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Network request failed")
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("keeps each Blink account's moves apart, though every custodial profile shares one registry id", async () => {
    keep(keptAttempt())
    mockAccountId = "account-2"
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await act(async () => {
      await result.current.execute({ amountSats: 5000 })
    })

    expect(sentRequests()).toEqual([{ amountSats: 5000, idempotencyKey: "key-1" }])
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(await kept()).toEqual(keptAttempt())
    expect(await kept("account-2")).toMatchObject({
      idempotencyKey: "key-1",
      answeredAs: "done",
    })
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
      expect(await kept()).toMatchObject({ idempotencyKey: "key-1", answeredAs: "done" })
    })

    it("sends the key a previous launch kept for the same amount", async () => {
      keep(keptAttempt())
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(mockUuid).not.toHaveBeenCalled()
    })

    it("moves again under a new key after the screen was left on a withdrawal in review", async () => {
      mockWithdraw.mockResolvedValueOnce(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const first = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(first.result)
      first.unmount()

      const second = renderHook(() => useCardWithdrawal({ onSuccess }))
      await run(second.result)

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-1" },
        { amountSats: 21420, idempotencyKey: "key-2" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("tells a retry whose lost answer was in review once, under its own key, and forgets it", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValueOnce(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(mockUuid).not.toHaveBeenCalled()
      expect(result.current.errorMessage).toBe("We're checking this transfer")
      expect(await kept()).toBeNull()
    })

    it("asks for an unanswered move exactly as it went out before another amount", async () => {
      keep(keptAttempt())
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Your last transfer went through")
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

    it("forgets an unanswered move blink-card doesn't hold while withdrawals are switched off, and moves nothing", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValue(refusal("CARD_WITHDRAWALS_DISABLED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(result.current.errorMessage).toBe("Not available yet")
      expect(await kept()).toBeNull()
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it("forgets the key on a retry blink-card doesn't hold while withdrawals are switched off", async () => {
      keep(keptAttempt())
      mockWithdraw.mockRejectedValueOnce(refusal("CARD_WITHDRAWALS_DISABLED"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Not available yet")
      expect(await kept()).toBeNull()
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

    it("tells an unanswered move blink-card left in review before another amount, forgets it, and moves the next one", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValueOnce(
        withdrawalAt(CardCollateralWithdrawalStatus.InReview),
      )
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("We're checking this transfer")
      expect(onSuccess).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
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

    it("sends a retry again with the time it went out", async () => {
      keep(keptAttempt({ sentAtMs: Date.now() - 60_000 }))
      mockWithdraw.mockRejectedValueOnce(new Error("Network request failed"))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
      const swipedAt = Date.now()

      await run(result)

      const resent = await kept()
      expect(resent).toEqual(keptAs("key-0", 21420))
      expect(resent?.sentAtMs).toBeGreaterThanOrEqual(swipedAt)
    })

    it("asks for a move of the same amount kept too long ago before a new one, rather than retrying it", async () => {
      keep(keptAttempt({ sentAtMs: Date.now() - CARD_WITHDRAWAL_RETRY_MS }))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Your last transfer went through")
      expect(onSuccess).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()
    })

    it("moves the same amount under a new key once a move kept too long ago was refused", async () => {
      keep(keptAttempt({ sentAtMs: Date.now() - CARD_WITHDRAWAL_RETRY_MS }))
      mockWithdraw
        .mockRejectedValueOnce(refusal("INSUFFICIENT_CARD_BALANCE"))
        .mockResolvedValueOnce(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 21420, idempotencyKey: "key-1" },
      ])
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it("reads a send time ahead of the phone's clock as long ago, asking for the kept move first", async () => {
      keep(keptAttempt({ sentAtMs: Date.now() + CARD_WITHDRAWAL_RETRY_MS + 60_000 }))
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Your last transfer went through")
      expect(onSuccess).not.toHaveBeenCalled()
    })

    it("keeps an unanswered move blink-card is still finishing before another amount, and moves nothing", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValueOnce(
        withdrawalAt(CardCollateralWithdrawalStatus.Processing),
      )
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
      expect(onSuccess).not.toHaveBeenCalled()
      expect(await kept()).toEqual({
        ...keptAttempt(),
        answeredAs: "onItsWay",
        isOutcomeShown: true,
      })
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
      expect(await kept()).toEqual(keptAs("key-1", 5000))

      await act(async () => {
        await result.current.execute({ amountSats: 7000 })
      })

      expect(sentRequests()).toEqual([
        { amountSats: 21420, idempotencyKey: "key-0" },
        { amountSats: 5000, idempotencyKey: "key-1" },
        { amountSats: 5000, idempotencyKey: "key-1" },
      ])
      expect(result.current.errorMessage).toBe("Your last transfer went through")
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

    it("keeps an unanswered move when asking for it before another amount comes back empty", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValue({ data: null })
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await act(async () => {
        await result.current.execute({ amountSats: 5000 })
      })

      expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-0" }])
      expect(result.current.errorMessage).toBe("Something went wrong")
      expect(await kept()).toEqual(keptAttempt())
    })

    it("keeps an unanswered move when asking for it again comes back empty", async () => {
      keep(keptAttempt())
      mockWithdraw.mockResolvedValue({ data: null })
      const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Something went wrong")
      expect(await kept()).toEqual(keptAs("key-0", 21420))
    })
  })
})

describe("useCardWithdrawal with a kept move that can't be read", () => {
  beforeEach(resetMocks)

  const keepUnreadable = () =>
    mockStorage.set(
      `cardTransferAttempt:withdrawal:${ACCOUNT_ID}`,
      JSON.stringify({ idempotencyKey: "key-0" }),
    )

  it("holds the move for the member's go-ahead, sending nothing", async () => {
    keepUnreadable()
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await run(result)

    expect(result.current.confirmation).toEqual({})
    expect(mockWithdraw).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBeUndefined()
  })

  it("sends the move under a new key once the member says to, replacing what can't be read", async () => {
    keepUnreadable()
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(result)

    await act(async () => {
      await result.current.confirm()
    })

    expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-1" }])
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(result.current.confirmation).toBeUndefined()
  })

  it("sends nothing when the member cancels, and asks again on the next swipe", async () => {
    keepUnreadable()
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(result)

    act(() => result.current.dismiss())
    expect(result.current.confirmation).toBeUndefined()
    await run(result)

    expect(result.current.confirmation).toEqual({})
    expect(mockWithdraw).not.toHaveBeenCalled()
  })
})

describe("useCardWithdrawal with a move kept until its outcome is seen", () => {
  beforeEach(resetMocks)

  const answeredOnce = async (
    status: CardCollateralWithdrawalStatus = CardCollateralWithdrawalStatus.Completed,
  ) => {
    mockWithdraw.mockResolvedValueOnce(withdrawalAt(status))
    const hook = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(hook.result)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    return hook
  }

  const seen = async (hook: { current: ReturnType<typeof useCardWithdrawal> }) => {
    await act(async () => {
      await hook.current.outcomeShown()
    })
  }

  it("shows a withdrawal that ended after the confirmation was left on the next swipe, moving nothing, and forgets it", async () => {
    const first = await answeredOnce()
    first.unmount()

    const second = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(second.result)

    expect(second.result.current.errorMessage).toBe("Your last transfer went through")
    expect(sentRequests()).toEqual([{ amountSats: 21420, idempotencyKey: "key-1" }])
    expect(await kept()).toBeNull()
  })

  it("shows one left on its way as still being confirmed, and keeps it", async () => {
    const first = await answeredOnce(CardCollateralWithdrawalStatus.Processing)
    first.unmount()

    const second = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(second.result)

    expect(second.result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(sentRequests()).toHaveLength(1)
    expect(await kept()).toMatchObject({ answeredAs: "onItsWay", isOutcomeShown: true })
  })

  it("forgets a completed one once the member saw it", async () => {
    const { result } = await answeredOnce()

    await seen(result)

    expect(await kept()).toBeNull()
  })

  it("keeps one on its way the member saw, and asks for it again before the next move", async () => {
    const { result } = await answeredOnce(CardCollateralWithdrawalStatus.Processing)
    await seen(result)
    expect(await kept()).toMatchObject({ answeredAs: "onItsWay", isOutcomeShown: true })
    mockWithdraw.mockResolvedValueOnce(
      withdrawalAt(CardCollateralWithdrawalStatus.Completed),
    )

    await act(async () => {
      await result.current.execute({ amountSats: 5000 })
    })

    expect(sentRequests()).toEqual([
      { amountSats: 21420, idempotencyKey: "key-1" },
      { amountSats: 21420, idempotencyKey: "key-1" },
      { amountSats: 5000, idempotencyKey: "key-2" },
    ])
    expect(onSuccess).toHaveBeenCalledTimes(2)
  })
})

describe("useCardWithdrawal keeping that the outcome was seen", () => {
  beforeEach(resetMocks)

  it("writes nothing without an account", async () => {
    mockAccountId = undefined
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockGetItem).not.toHaveBeenCalled()
  })

  it("reports a record it can't read, and throws nothing", async () => {
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(result)
    mockGetItem.mockRejectedValueOnce(new Error("disk"))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("disk"))
  })

  it("writes nothing over a record that can't be read", async () => {
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(result)
    mockStorage.set(`cardTransferAttempt:withdrawal:${ACCOUNT_ID}`, "{")
    const writesBefore = mockSetItem.mock.calls.length + mockRemoveItem.mock.calls.length

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockSetItem.mock.calls.length + mockRemoveItem.mock.calls.length).toBe(
      writesBefore,
    )
    expect(mockStorage.get(`cardTransferAttempt:withdrawal:${ACCOUNT_ID}`)).toBe("{")
  })
})

describe("useCardWithdrawal with what's kept changing under it", () => {
  beforeEach(resetMocks)

  it("keeps nothing as told when the confirmation was left before the answer, so the next swipe tells it", async () => {
    keep(keptAttempt())
    let answer: (value: unknown) => void = () => undefined
    mockWithdraw.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const first = renderHook(() => useCardWithdrawal({ onSuccess }))
    let pending: Promise<void> = Promise.resolve()
    await act(async () => {
      pending = first.result.current.execute({ amountSats: 5000 })
    })
    first.unmount()
    await act(async () => {
      answer(withdrawalAt(CardCollateralWithdrawalStatus.Completed))
      await pending
    })
    expect(await kept()).toEqual(keptAttempt())

    mockWithdraw.mockResolvedValueOnce(
      withdrawalAt(CardCollateralWithdrawalStatus.Completed),
    )
    const second = renderHook(() => useCardWithdrawal({ onSuccess }))
    await act(async () => {
      await second.result.current.execute({ amountSats: 5000 })
    })

    expect(second.result.current.errorMessage).toBe("Your last transfer went through")
    expect(await kept()).toBeNull()
    expect(sentRequests()).toEqual([
      { amountSats: 21420, idempotencyKey: "key-0" },
      { amountSats: 21420, idempotencyKey: "key-0" },
    ])
  })

  it("marks nothing seen before a move ended on its confirmation", async () => {
    keep(keptAttempt({ answeredAs: "done", isOutcomeShown: false }))
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(await kept()).toMatchObject({ isOutcomeShown: false })
  })

  it("marks seen only the move its confirmation ended, not one kept since", async () => {
    const { result } = renderHook(() => useCardWithdrawal({ onSuccess }))
    await run(result)
    const since = keptAttempt({
      idempotencyKey: "key-9",
      answeredAs: "done",
      isOutcomeShown: false,
    })
    keep(since)

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(await kept()).toEqual(since)
  })
})
