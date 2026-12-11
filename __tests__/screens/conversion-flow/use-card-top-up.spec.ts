import { act, renderHook } from "@testing-library/react-native"

import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
  HomeAuthedDocument,
  PaymentSendResult,
  TxDirection,
  TxStatus,
} from "@app/graphql/generated"
import {
  CardTopUpAttempt,
  loadCardTopUpAttempt,
  loadCardTopUpWithSupport,
} from "@app/screens/conversion-flow/hooks/card-transfer-attempt"
import { CARD_MOVE_TIMEOUT_MS } from "@app/screens/conversion-flow/hooks/card-move"
import {
  CARD_TOP_UP_RULE_OUT_MS,
  useCardTopUp,
} from "@app/screens/conversion-flow/hooks/use-card-top-up"

/** The phone's storage, kept in memory across the test like the real one across launches. */
const mockStorage = new Map<string, string>()
const mockGetItem = jest.fn((key: string) =>
  Promise.resolve(mockStorage.get(key) ?? null),
)
const mockSetItem = jest.fn(async (key: string, value: string) => {
  mockStorage.set(key, value)
})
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

const mockCreate = jest.fn()
let mockCreating = false
jest.mock("@app/hooks/use-card-deposit-intent", () => ({
  useCardDepositIntentCreate: () => ({ create: mockCreate, loading: mockCreating }),
}))

const mockPay = jest.fn()
let mockPaying = false
const mockReadDeposit = jest.fn()
let mockReading = false
const mockReadPayments = jest.fn()
let mockReadingPayments = false
let mockNetwork: string | undefined = "regtest"
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useLnInvoicePaymentSendMutation: () => [mockPay, { loading: mockPaying }],
  useCardCollateralDepositIntentLazyQuery: () => [
    mockReadDeposit,
    { loading: mockReading },
  ],
  useSendAttemptByPaymentHashLazyQuery: () => [
    mockReadPayments,
    { loading: mockReadingPayments },
  ],
  useHomeUnauthedQuery: () => ({ data: { globals: { network: mockNetwork } } }),
  useSendAttemptAccountLazyQuery: () => [mockReadAccount],
}))

const KEPT_PAYMENT_HASH = "kept-payment-hash"
const mockPaymentHashOf = jest.fn()
jest.mock("@blinkbitcoin/blink-client", () => ({
  ...jest.requireActual("@blinkbitcoin/blink-client"),
  getHashFromInvoice: (...args: unknown[]) => mockPaymentHashOf(...args),
}))

const mockLL = {
  common: { error: () => "Something went wrong" },
  CardFlow: {
    CardBalanceTransfer: {
      waitAndRetry: ({ seconds }: { seconds: number }) => `Wait ${seconds} seconds`,
      tooManyPending: () => "Too many top-ups waiting",
      earlierTransferArrived: () => "Your last transfer went through",
      earlierTransferPending: () => "Your last transfer is still being confirmed",
      inReview: () => "We're checking this transfer",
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

const PAYABLE_UNTIL = "2099-01-01T00:00:00Z"
const EXPIRED_AT = "2020-01-01T00:00:00Z"
/** When a kept invoice last went out, long enough ago that its payment can't still be
 *  landing. */
const SENT_LONG_AGO = Date.now() - 60 * 60 * 1000

const intent = {
  intentId: "intent-1",
  method: CardCollateralDepositMethod.Lightning,
  destination: "lnbcrt214200n1invoice",
  expiresAt: PAYABLE_UNTIL,
}

/** What an earlier move left kept, as the screen or the app left it. */
const keptAttempt = (overrides: Partial<CardTopUpAttempt> = {}): CardTopUpAttempt => ({
  intentId: "intent-0",
  destination: "lnbcrt214200n1kept",
  amountSats: 21420,
  expiresAt: PAYABLE_UNTIL,
  walletId: "btc-wallet-id",
  sentAtMs: SENT_LONG_AGO,
  ...overrides,
})

const keep = (attempt: CardTopUpAttempt, ownerId = ACCOUNT_ID) =>
  mockStorage.set(`cardTransferAttempt:topUp:${ownerId}`, JSON.stringify(attempt))

const kept = (ownerId = ACCOUNT_ID) => loadCardTopUpAttempt(ownerId)

/** The deposit kept while support may still credit it. */
const keptWithSupport = (ownerId = ACCOUNT_ID) => loadCardTopUpWithSupport(ownerId)

const depositAt = (status: CardCollateralDepositIntentStatus | null) => ({
  data: {
    cardCollateralDepositIntent: status ? { id: "intent-0", status } : null,
  },
})

/** The paying wallet's own record of the kept invoice, one transaction per status. */
const walletRecordOf = (direction: TxDirection, statuses: TxStatus[]) => ({
  data: {
    me: {
      id: "user-1",
      defaultAccount: {
        id: ACCOUNT_ID,
        walletById: {
          id: "btc-wallet-id",
          transactionsByPaymentHash: statuses.map((status, index) => ({
            id: `tx-${index}`,
            status,
            direction,
            createdAt: 1,
          })),
        },
      },
    },
  },
})

/** Sends from the paying wallet, one per status. */
const walletRecord = (...statuses: TxStatus[]) =>
  walletRecordOf(TxDirection.Send, statuses)

const paidWith = (status: PaymentSendResult, message?: string) => ({
  data: {
    lnInvoicePaymentSend: {
      status,
      errors: message ? [{ message }] : [],
    },
  },
})

const request = { walletId: "btc-wallet-id", amountSats: 21420 }

/** What each of the move's requests goes out with: the signal its deadline gives up. */
const DEADLINE_CONTEXT = { requestSignal: expect.any(AbortSignal) }

/** A request that never settles until its deadline gives it up. */
const hangingUntilGivenUp = (options: { context: { requestSignal: AbortSignal } }) =>
  new Promise((_, reject) => {
    options.context.requestSignal.addEventListener("abort", () =>
      reject(new Error("Aborted")),
    )
  })

const onSuccess = jest.fn()

const resetMocks = () => {
  jest.clearAllMocks()
  mockStorage.clear()
  mockAccountId = ACCOUNT_ID
  mockReadAccount.mockImplementation(readAccount)
  mockCreating = false
  mockPaying = false
  mockReading = false
  mockReadingPayments = false
  mockNetwork = "regtest"
  mockCreate.mockResolvedValue({ intent })
  mockPaymentHashOf.mockReturnValue(KEPT_PAYMENT_HASH)
  mockReadPayments.mockResolvedValue(walletRecord())
  mockPay.mockResolvedValue(paidWith(PaymentSendResult.Success))
  /** A paid deposit blink-card is crediting, as an already paid invoice finds it. */
  mockReadDeposit.mockResolvedValue(
    depositAt(CardCollateralDepositIntentStatus.Processing),
  )
}

const run = async (hook: { current: ReturnType<typeof useCardTopUp> }, req = request) => {
  await act(async () => {
    await hook.current.execute(req)
  })
}

describe("useCardTopUp", () => {
  beforeEach(resetMocks)

  it("asks blink-card for a Lightning deposit of the amount and pays it from the wallet", async () => {
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).toHaveBeenCalledWith(
      21420,
      CardCollateralDepositMethod.Lightning,
      DEADLINE_CONTEXT,
    )
    expect(mockPay).toHaveBeenCalledWith({
      variables: {
        input: { walletId: "btc-wallet-id", paymentRequest: "lnbcrt214200n1invoice" },
      },
      refetchQueries: [HomeAuthedDocument],
      context: DEADLINE_CONTEXT,
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(mockHaptic).toHaveBeenCalledWith("success")
    expect(result.current.errorMessage).toBeUndefined()
  })

  const paidCases = [
    { status: PaymentSendResult.Success, outcome: "done" },
    /** Already paid, and blink-card still crediting it, by the spec's default. */
    { status: PaymentSendResult.AlreadyPaid, outcome: "onItsWay" },
    { status: PaymentSendResult.Pending, outcome: "onItsWay" },
  ]
  paidCases.forEach(({ status, outcome }) =>
    it(`tells a ${status} payment is ${outcome}`, async () => {
      mockPay.mockResolvedValue(paidWith(status))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(onSuccess).toHaveBeenCalledTimes(1)
      expect(onSuccess).toHaveBeenCalledWith(outcome)
    }),
  )

  it("pays the same invoice again on a retry, never a second deposit", async () => {
    mockPay.mockRejectedValueOnce(new Error("Network request failed"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)
    expect(result.current.errorMessage).toBe("Network request failed")

    mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
    await run(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(2)
    expect(mockPay.mock.calls[1][0].variables.input.paymentRequest).toBe(
      "lnbcrt214200n1invoice",
    )
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("asks for a new deposit when the amount changed", async () => {
    mockPay.mockResolvedValueOnce(paidWith(PaymentSendResult.Failure, "No funds"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)
    await run(result, { ...request, amountSats: 10000 })

    expect(mockCreate).toHaveBeenNthCalledWith(
      2,
      10000,
      CardCollateralDepositMethod.Lightning,
      DEADLINE_CONTEXT,
    )
  })

  it("says how long to wait when blink-card asks for it", async () => {
    mockCreate.mockResolvedValue({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Rate limit exceeded",
        retryAfterSeconds: 22,
      },
    })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Wait 22 seconds")
    expect(mockPay).not.toHaveBeenCalled()
    expect(mockHaptic).toHaveBeenCalledWith("error")
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("says there are too many top-ups waiting", async () => {
    mockCreate.mockResolvedValue({
      error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "Too many" },
    })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Too many top-ups waiting")
  })

  const genericRefusals = [
    { code: "RATE_LIMIT_EXCEEDED", message: "Rate limit exceeded" },
    { code: "SERVICE_UNAVAILABLE", message: "Unavailable" },
    { message: "Network request failed" },
  ]
  genericRefusals.forEach((error) =>
    it(`falls back to a generic error for ${error.message}`, async () => {
      mockCreate.mockResolvedValue({ error })
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Something went wrong")
    }),
  )

  it("shows a generic error when no deposit and no refusal came back", async () => {
    mockCreate.mockResolvedValue({})
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Something went wrong")
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("shows the payment's own failure", async () => {
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.Failure, "Insufficient balance"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Insufficient balance")
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it("shows the request's errors when the payment answered with them", async () => {
    mockPay.mockResolvedValue({ data: null, errors: [{ message: "Bad invoice" }] })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Bad invoice")
  })

  it("shows a generic error for a failed payment without a message", async () => {
    mockPay.mockResolvedValue({ data: null })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Something went wrong")
  })

  it("tops up once while a top-up swiped on another screen is out, shown there as in progress", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockCreate.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const left = renderHook(() => useCardTopUp({ onSuccess }))
    const reopened = renderHook(() => useCardTopUp({ onSuccess }))

    let first: Promise<void> = Promise.resolve()
    try {
      await act(async () => {
        first = left.result.current.execute(request)
      })
      expect(reopened.result.current.loading).toBe(true)
      await run(reopened.result)

      expect(reopened.result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
    } finally {
      await act(async () => {
        answer({ intent })
        await first
      })
    }
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(reopened.result.current.loading).toBe(false)
  })

  it("gives a payment that never settles up at the move's deadline, keeps it, and pays it again next time", async () => {
    jest.useFakeTimers()
    try {
      mockPay.mockImplementationOnce(hangingUntilGivenUp)
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      let first: Promise<void> = Promise.resolve()
      await act(async () => {
        first = result.current.execute(request)
      })
      await act(async () => {
        jest.advanceTimersByTime(CARD_MOVE_TIMEOUT_MS)
        await first
      })

      expect(result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
      expect(await kept()).toMatchObject({ intentId: "intent-1" })

      await run(result)

      const invoices = mockPay.mock.calls.map(
        ([options]) => options.variables.input.paymentRequest,
      )
      expect(invoices).toEqual(["lnbcrt214200n1invoice", "lnbcrt214200n1invoice"])
      expect(mockCreate).toHaveBeenCalledTimes(1)
      expect(onSuccess).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it("tops up once while a top-up is out", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockPay.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await act(async () => {
      const first = result.current.execute(request)
      const second = result.current.execute(request)
      answer(paidWith(PaymentSendResult.Success))
      await Promise.all([first, second])
    })

    expect(mockPay).toHaveBeenCalledTimes(1)
  })

  it("tells while the deposit or the payment is out", () => {
    mockCreating = true
    const { result, rerender } = renderHook(() => useCardTopUp({ onSuccess }))
    expect(result.current.loading).toBe(true)

    mockCreating = false
    mockPaying = true
    rerender({})
    expect(result.current.loading).toBe(true)

    mockPaying = false
    mockReading = true
    rerender({})
    expect(result.current.loading).toBe(true)

    mockReading = false
    mockReadingPayments = true
    rerender({})
    expect(result.current.loading).toBe(true)
  })

  it("keeps the deposit before its invoice is paid, and as paid, its outcome not seen yet, once paid", async () => {
    let answer: (value: unknown) => void = () => undefined
    mockPay.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    let pending: Promise<void> = Promise.resolve()
    await act(async () => {
      pending = result.current.execute(request)
    })
    expect(await kept()).toMatchObject({
      intentId: "intent-1",
      destination: "lnbcrt214200n1invoice",
      amountSats: 21420,
    })

    await act(async () => {
      answer(paidWith(PaymentSendResult.Success))
      await pending
    })
    expect(await kept()).toMatchObject({
      intentId: "intent-1",
      paidAs: "done",
      isOutcomeShown: false,
    })
  })

  it("forgets the deposit once the payment answered that it failed", async () => {
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.Failure, "Insufficient balance"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(await kept()).toBeNull()
  })

  it("keeps the deposit when the payment came back without an answer", async () => {
    mockPay.mockResolvedValue({ data: null })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(await kept()).toMatchObject({ intentId: "intent-1" })
  })

  it("keeps the deposit when paying its invoice again is answered without a payment, since the first send may still land", async () => {
    keep(keptAttempt())
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.Failure, "Account is locked"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Account is locked")
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("keeps a retried invoice with the time it went out", async () => {
    keep(keptAttempt())
    mockPay.mockResolvedValue({ data: null })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    const swipedAt = Date.now()

    await run(result)

    expect((await kept())?.sentAtMs).toBeGreaterThanOrEqual(swipedAt)
  })

  it("doesn't pay an invoice it couldn't keep", async () => {
    mockSetItem.mockRejectedValueOnce(new Error("disk full"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockPay).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Something went wrong")
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("moves nothing when what was kept can't be read", async () => {
    mockGetItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Something went wrong")
  })

  it("still counts the move as done when the paid deposit can't be kept as paid", async () => {
    mockSetItem
      .mockImplementationOnce(async (key: string, value: string) => {
        mockStorage.set(key, value)
      })
      .mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("moves nothing without an account to keep the move for", async () => {
    mockAccountId = undefined
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Something went wrong")
  })

  it("moves nothing when the account can't be read", async () => {
    mockReadAccount.mockResolvedValueOnce({
      data: undefined,
      error: new Error("Network request failed"),
    } as never)
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Something went wrong")
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("keeps each Blink account's deposits apart, though every custodial profile shares one registry id", async () => {
    keep(keptAttempt())
    mockAccountId = "account-2"
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockReadDeposit).not.toHaveBeenCalled()
    expect(mockPay.mock.calls[0][0].variables.input.paymentRequest).toBe(
      "lnbcrt214200n1invoice",
    )
    expect(await kept()).toEqual(keptAttempt())
    expect(await kept("account-2")).toMatchObject({
      intentId: "intent-1",
      paidAs: "done",
    })
  })
})

describe("useCardTopUp after leaving the screen or restarting the app", () => {
  beforeEach(resetMocks)

  it("pays the same invoice again after the screen was left on a lost answer", async () => {
    mockPay.mockRejectedValueOnce(new Error("Network request failed"))
    const first = renderHook(() => useCardTopUp({ onSuccess }))
    await run(first.result)
    first.unmount()

    mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
    const second = renderHook(() => useCardTopUp({ onSuccess }))
    await run(second.result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    const invoices = mockPay.mock.calls.map(
      ([options]) => options.variables.input.paymentRequest,
    )
    expect(invoices).toEqual(["lnbcrt214200n1invoice", "lnbcrt214200n1invoice"])
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(await kept()).toMatchObject({ intentId: "intent-1", paidAs: "onItsWay" })
  })

  it("pays the invoice a previous launch kept, never a second deposit", async () => {
    keep(keptAttempt())
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).not.toHaveBeenCalled()
    /** Asked only once the invoice came back already paid, never before paying it. */
    expect(mockReadDeposit.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockPay.mock.invocationCallOrder[0],
    )
    expect(mockPay).toHaveBeenCalledWith({
      variables: {
        input: { walletId: "btc-wallet-id", paymentRequest: "lnbcrt214200n1kept" },
      },
      refetchQueries: [HomeAuthedDocument],
      context: DEADLINE_CONTEXT,
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("tells a kept deposit blink-card credited went through, and moves nothing", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Consumed),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockReadDeposit).toHaveBeenCalledWith({
      variables: { intentId: "intent-0" },
      context: DEADLINE_CONTEXT,
    })
    expect(result.current.errorMessage).toBe("Your last transfer went through")
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
    expect(await kept()).toBeNull()
  })

  it("keeps a kept deposit blink-card is still crediting, since it can yet fail, and moves nothing", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Processing),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(mockReadPayments).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
  })

  it("tells a kept deposit whose invoice ran out went through once blink-card has it", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Consumed),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Your last transfer went through")
    expect(mockPay).not.toHaveBeenCalled()
  })

  it("starts no other deposit while the kept one, still payable, was sent minutes ago", async () => {
    keep(keptAttempt({ amountSats: 10000, sentAtMs: Date.now() - 60_000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Pending),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
  })

  it("lets another amount out once a resend of the kept invoice was refused and nothing is landing", async () => {
    keep(keptAttempt())
    mockPay.mockResolvedValueOnce(
      paidWith(PaymentSendResult.Failure, "Insufficient balance"),
    )
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Pending),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)
    expect(await kept()).toMatchObject({ intentId: "intent-0" })

    const later = Date.now() + CARD_TOP_UP_RULE_OUT_MS
    const now = jest.spyOn(Date, "now").mockReturnValue(later)
    try {
      await run(result, { walletId: "btc-wallet-id", amountSats: 5000 })
    } finally {
      now.mockRestore()
    }

    expect(mockCreate).toHaveBeenCalledWith(
      5000,
      CardCollateralDepositMethod.Lightning,
      DEADLINE_CONTEXT,
    )
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("reads a send time ahead of the phone's clock as long ago, not as just sent", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT, sentAtMs: Date.now() + 60 * 60 * 1000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
  })

  it("keeps a kept deposit blink-card couldn't credit, and holds the move for the member's go-ahead with its amount", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT, amountSats: 5000 }))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
    expect(result.current.errorMessage).toBeUndefined()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
    expect(await kept()).toBeNull()
    expect(await keptWithSupport()).toMatchObject({
      intentId: "intent-0",
      amountSats: 5000,
    })
  })

  const unlandedStatuses = [
    CardCollateralDepositIntentStatus.Pending,
    CardCollateralDepositIntentStatus.Expired,
    null,
  ]
  unlandedStatuses.forEach((status) => {
    const read = status ?? "unknown"

    it(`asks the paying wallet about a kept deposit that reads ${read}`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT, walletId: "usd-wallet-id" }))
      mockReadDeposit.mockResolvedValue(depositAt(status))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(mockPaymentHashOf).toHaveBeenCalledWith("lnbcrt214200n1kept", "regtest")
      expect(mockReadPayments).toHaveBeenCalledWith({
        variables: { walletId: "usd-wallet-id", paymentHash: KEPT_PAYMENT_HASH },
        context: DEADLINE_CONTEXT,
      })
    })

    it(`tells a kept deposit that reads ${read} but was paid went through, keeps it as paid and seen, and moves nothing`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(depositAt(status))
      mockReadPayments.mockResolvedValue(walletRecord(TxStatus.Success))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Your last transfer went through")
      expect(mockCreate).not.toHaveBeenCalled()
      expect(mockPay).not.toHaveBeenCalled()
      expect(await kept()).toMatchObject({
        intentId: "intent-0",
        paidAs: "done",
        isOutcomeShown: true,
      })
    })

    it(`starts no other deposit while a kept one that reads ${read} is still being paid`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(depositAt(status))
      mockReadPayments.mockResolvedValue(walletRecord(TxStatus.Pending))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe(
        "Your last transfer is still being confirmed",
      )
      expect(mockCreate).not.toHaveBeenCalled()
      expect(await kept()).toMatchObject({ intentId: "intent-0" })
    })
  })

  const unpaidCases = unlandedStatuses.flatMap((status) => [
    { status, label: "no payment", record: walletRecord() },
    {
      status,
      label: "only a payment received under its hash",
      record: walletRecordOf(TxDirection.Receive, [TxStatus.Success]),
    },
    { status, label: "only a failed payment", record: walletRecord(TxStatus.Failure) },
  ])
  unpaidCases.forEach(({ status, label, record }) =>
    it(`starts a new deposit once a kept one that reads ${status ?? "unknown"} has ${label}`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(depositAt(status))
      mockReadPayments.mockResolvedValue(record)
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(mockCreate).toHaveBeenCalledWith(
        21420,
        CardCollateralDepositMethod.Lightning,
        DEADLINE_CONTEXT,
      )
      expect(mockPay.mock.calls[0][0].variables.input.paymentRequest).toBe(
        "lnbcrt214200n1invoice",
      )
      expect(onSuccess).toHaveBeenCalledTimes(1)
    }),
  )

  it("starts no other deposit while a payment of the kept invoice sent minutes ago may still be landing", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT, sentAtMs: Date.now() - 60_000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )
    mockReadPayments.mockResolvedValue(walletRecord())
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
  })

  it("starts a new deposit once the kept invoice's last send is too old to still be landing", async () => {
    keep(
      keptAttempt({
        expiresAt: EXPIRED_AT,
        sentAtMs: Date.now() - CARD_TOP_UP_RULE_OUT_MS,
      }),
    )
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )
    mockReadPayments.mockResolvedValue(walletRecord())
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  const unreadableRecords = [
    {
      label: "the wallet can't be asked",
      record: { data: undefined, error: new Error("offline") },
    },
    { label: "the wallet has no record to read", record: { data: { me: null } } },
  ]
  unreadableRecords.forEach(({ label, record }) =>
    it(`moves nothing when ${label} about an expired kept deposit`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(
        depositAt(CardCollateralDepositIntentStatus.Expired),
      )
      mockReadPayments.mockResolvedValue(record)
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Something went wrong")
      expect(mockCreate).not.toHaveBeenCalled()
      expect(await kept()).toMatchObject({ intentId: "intent-0" })
    }),
  )

  it("reports a wallet answer without a record as such", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )
    mockReadPayments.mockResolvedValue({ data: { me: null } })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockRecordAppError).toHaveBeenCalledWith(
      new Error("Card deposit payment without a wallet record"),
    )
  })

  const unreadableInvoices = [
    {
      label: "the kept invoice can't be read for its payment",
      unreadable: () =>
        mockPaymentHashOf.mockImplementation(() => {
          throw new Error("Invalid invoice")
        }),
    },
    {
      label: "the network the invoice is for isn't known yet",
      unreadable: () => {
        mockNetwork = undefined
      },
    },
  ]
  unreadableInvoices.forEach(({ label, unreadable }) =>
    it(`moves nothing when ${label}`, async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(
        depositAt(CardCollateralDepositIntentStatus.Expired),
      )
      unreadable()
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(mockReadPayments).not.toHaveBeenCalled()
      expect(mockCreate).not.toHaveBeenCalled()
      expect(await kept()).toMatchObject({ intentId: "intent-0" })
    }),
  )

  it("asks where a kept deposit stands before paying it from another wallet", async () => {
    keep(keptAttempt({ sentAtMs: Date.now() - 60_000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Pending),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result, { ...request, walletId: "usd-wallet-id" })

    expect(mockReadDeposit).toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("still asks where a deposit kept days ago stands, never a second one", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT }))
    const daysLater = Date.now() + 3 * 24 * 60 * 60 * 1000
    const now = jest.spyOn(Date, "now").mockReturnValue(daysLater)
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )
    mockReadPayments.mockResolvedValue(walletRecord(TxStatus.Success))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    try {
      await run(result)
    } finally {
      now.mockRestore()
    }

    expect(mockReadDeposit).toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(result.current.errorMessage).toBe("Your last transfer went through")
  })

  it("moves nothing when blink-card can't say where the kept deposit stands", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    mockReadDeposit.mockResolvedValue({ data: undefined, error: new Error("offline") })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Something went wrong")
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
  })

  it("still tells a landed deposit went through when it can't be forgotten", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Consumed),
    )
    mockRemoveItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe("Your last transfer went through")
    expect(mockRecordAppError).toHaveBeenCalled()
  })
})

describe("useCardTopUp with a kept deposit support is looking at", () => {
  beforeEach(resetMocks)

  const failedKept = () => keptAttempt({ expiresAt: EXPIRED_AT, amountSats: 5000 })

  const heldAfterFailed = async () => {
    keep(failedKept())
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const hook = renderHook(() => useCardTopUp({ onSuccess }))
    await run(hook.result)
    expect(hook.result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
    return hook
  }

  const confirmOn = async (hook: { current: ReturnType<typeof useCardTopUp> }) => {
    await act(async () => {
      await hook.current.confirm()
    })
  }

  it("sends a new deposit once the member says to, replacing the kept one", async () => {
    const { result } = await heldAfterFailed()
    let keptWhenPaid: unknown
    mockPay.mockImplementation(async () => {
      keptWhenPaid = await kept()
      return paidWith(PaymentSendResult.Success)
    })

    await confirmOn(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
    expect(keptWhenPaid).toMatchObject({ intentId: "intent-1" })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(result.current.confirmation).toBeUndefined()
    expect(await keptWithSupport()).toBeNull()
  })

  it("sends nothing when the member cancels, and asks again on the next swipe", async () => {
    const { result } = await heldAfterFailed()

    act(() => result.current.dismiss())
    expect(result.current.confirmation).toBeUndefined()
    expect(await keptWithSupport()).toMatchObject({ intentId: "intent-0" })

    await run(result)

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
  })

  it("asks again instead of sending when the kept deposit changed since the member was asked", async () => {
    const { result } = await heldAfterFailed()
    keep(keptAttempt({ intentId: "intent-9", expiresAt: EXPIRED_AT, amountSats: 7000 }))

    await confirmOn(result)

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 7000 })
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
  })

  it("keeps the deposit support is looking at when the new one is refused", async () => {
    const { result } = await heldAfterFailed()
    mockCreate.mockResolvedValue({
      intent: undefined,
      error: { code: "TOO_MANY_PENDING_DEPOSIT_INTENTS", message: "too many" },
    })

    await confirmOn(result)

    expect(result.current.errorMessage).toBe("Too many top-ups waiting")
    expect(mockPay).not.toHaveBeenCalled()
    expect(await keptWithSupport()).toMatchObject({ intentId: "intent-0" })
  })

  it("holds a retry of the same move whose invoice was already paid while its deposit is with support", async () => {
    keep(keptAttempt({ amountSats: 21420 }))
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 21420 })
    expect(onSuccess).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(await kept()).toBeNull()
    expect(await keptWithSupport()).toMatchObject({ intentId: "intent-0" })
  })

  it("sends a new deposit on the go-ahead given after a retry came back already paid", async () => {
    keep(keptAttempt({ amountSats: 21420 }))
    mockPay.mockResolvedValueOnce(paidWith(PaymentSendResult.AlreadyPaid))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    expect(result.current.confirmation).toEqual({ pendingAmountSats: 21420 })
    let keptWhenPaid: unknown
    mockPay.mockImplementation(async () => {
      keptWhenPaid = await kept()
      return paidWith(PaymentSendResult.Success)
    })

    await confirmOn(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(2)
    expect(mockPay.mock.calls[1][0].variables.input.paymentRequest).toBe(
      "lnbcrt214200n1invoice",
    )
    expect(keptWhenPaid).toMatchObject({ intentId: "intent-1" })
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("says the move is still being confirmed when blink-card can't say where an already paid deposit stands", async () => {
    keep(keptAttempt({ amountSats: 21420 }))
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
    mockReadDeposit.mockResolvedValue({ data: undefined, error: new Error("offline") })
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(onSuccess).not.toHaveBeenCalled()
    expect(mockRecordAppError).toHaveBeenCalled()
    expect(await kept()).toMatchObject({ intentId: "intent-0" })
  })

  it("keeps the failed deposit again when the one sent on the go-ahead is answered unpaid", async () => {
    const { result } = await heldAfterFailed()
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.Failure, "No route"))

    await confirmOn(result)

    expect(result.current.errorMessage).toBe("No route")
    expect(await kept()).toBeNull()
    expect(await keptWithSupport()).toMatchObject({
      intentId: "intent-0",
      amountSats: 5000,
    })
    await run(result)
    expect(result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
  })

  it("holds the move for the member's go-ahead when what's kept can't be read, sending nothing", async () => {
    mockStorage.set(
      `cardTransferAttempt:topUp:${ACCOUNT_ID}`,
      JSON.stringify({ intentId: "intent-0" }),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(result.current.confirmation).toEqual({})
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
  })

  it("sends a new deposit over what can't be read once the member says to", async () => {
    mockStorage.set(
      `cardTransferAttempt:topUp:${ACCOUNT_ID}`,
      JSON.stringify({ intentId: "intent-0" }),
    )
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)

    await confirmOn(result)

    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
    expect(onSuccess).toHaveBeenCalledTimes(1)
  })

  it("sends nothing on a go-ahead without a held move", async () => {
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await confirmOn(result)

    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockPay).not.toHaveBeenCalled()
  })
})

describe("useCardTopUp with a paid deposit kept until blink-card credits it", () => {
  beforeEach(resetMocks)

  const paidOnce = async (status: PaymentSendResult = PaymentSendResult.Success) => {
    mockPay.mockResolvedValueOnce(paidWith(status))
    const hook = renderHook(() => useCardTopUp({ onSuccess }))
    await run(hook.result)
    expect(onSuccess).toHaveBeenCalledTimes(1)
    return hook
  }

  const seen = async (hook: { current: ReturnType<typeof useCardTopUp> }) => {
    await act(async () => {
      await hook.current.outcomeShown()
    })
  }

  it("asks before another top-up once a deposit shown as done turns out failed", async () => {
    const { result } = await paidOnce()
    await seen(result)
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))

    await run(result, { walletId: "btc-wallet-id", amountSats: 5000 })

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 21420 })
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
    expect(await keptWithSupport()).toMatchObject({ intentId: "intent-1" })
  })

  it("shows a top-up that ended after the confirmation was left on the next swipe, moving nothing", async () => {
    const first = await paidOnce()
    first.unmount()

    const second = renderHook(() => useCardTopUp({ onSuccess }))
    await run(second.result)

    expect(second.result.current.errorMessage).toBe("Your last transfer went through")
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
    expect(await kept()).toMatchObject({ intentId: "intent-1", isOutcomeShown: true })
  })

  it("shows one left on its way as still being confirmed", async () => {
    const first = await paidOnce(PaymentSendResult.Pending)
    first.unmount()

    const second = renderHook(() => useCardTopUp({ onSuccess }))
    await run(second.result)

    expect(second.result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(mockCreate).toHaveBeenCalledTimes(1)
  })

  it("keeps that the member saw how it ended", async () => {
    const { result } = await paidOnce()

    await seen(result)

    expect(await kept()).toMatchObject({ intentId: "intent-1", isOutcomeShown: true })
  })

  it("waits while blink-card is still crediting the one seen before another goes out", async () => {
    const { result } = await paidOnce()
    await seen(result)

    await run(result, { walletId: "btc-wallet-id", amountSats: 5000 })

    expect(result.current.errorMessage).toBe(
      "Your last transfer is still being confirmed",
    )
    expect(mockCreate).toHaveBeenCalledTimes(1)
  })

  const goneOnStatuses = [
    CardCollateralDepositIntentStatus.Consumed,
    CardCollateralDepositIntentStatus.Expired,
    null,
  ]
  goneOnStatuses.forEach((status) =>
    it(`lets the next top-up go once the one seen reads ${status ?? "unknown"}, forgetting it`, async () => {
      const { result } = await paidOnce()
      await seen(result)
      mockReadDeposit.mockResolvedValue(depositAt(status))
      mockCreate.mockResolvedValue({ intent: { ...intent, intentId: "intent-2" } })

      await run(result, { walletId: "btc-wallet-id", amountSats: 5000 })

      expect(mockCreate).toHaveBeenCalledTimes(2)
      expect(mockPay).toHaveBeenCalledTimes(2)
      expect(await kept()).toMatchObject({ intentId: "intent-2" })
    }),
  )

  it("keeps the deposit with support while the one sent on its go-ahead has no answer", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT, amountSats: 5000 }))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    mockPay.mockRejectedValueOnce(new Error("Network request failed"))

    await act(async () => {
      await result.current.confirm()
    })

    expect(await kept()).toMatchObject({ intentId: "intent-1" })
    expect(await keptWithSupport()).toMatchObject({ intentId: "intent-0" })
  })

  it("asks again about the deposit with support once the one sent on its go-ahead turned out unsent", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT, amountSats: 5000 }))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    mockPay.mockRejectedValueOnce(new Error("Network request failed"))
    await act(async () => {
      await result.current.confirm()
    })
    keep(keptAttempt({ intentId: "intent-1", sentAtMs: SENT_LONG_AGO }))
    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Expired),
    )

    await run(result, { walletId: "btc-wallet-id", amountSats: 7000 })

    expect(result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
    expect(await kept()).toBeNull()
    expect(mockCreate).toHaveBeenCalledTimes(1)
  })
})

describe("useCardTopUp keeping that the outcome was seen", () => {
  beforeEach(resetMocks)

  it("writes nothing without an account", async () => {
    mockAccountId = undefined
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockGetItem).not.toHaveBeenCalled()
  })

  it("reports a record it can't read, and throws nothing", async () => {
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    mockGetItem.mockRejectedValueOnce(new Error("disk"))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("disk"))
  })

  it("writes nothing with nothing paid kept", async () => {
    keep(keptAttempt())
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(mockSetItem).not.toHaveBeenCalled()
  })
})

describe("useCardTopUp with what's kept changing under it", () => {
  beforeEach(resetMocks)

  const failedWithSupport = () =>
    mockStorage.set(
      `cardTransferAttempt:topUpWithSupport:${ACCOUNT_ID}`,
      JSON.stringify(keptAttempt({ intentId: "intent-f", amountSats: 5000 })),
    )
  const confirmOn = async (hook: { current: ReturnType<typeof useCardTopUp> }) => {
    await act(async () => {
      await hook.current.confirm()
    })
  }

  it("drops a record it can't read once the member goes ahead, then asks about the deposit with support", async () => {
    mockStorage.set(`cardTransferAttempt:topUp:${ACCOUNT_ID}`, "{")
    failedWithSupport()
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    expect(result.current.confirmation).toEqual({})

    await confirmOn(result)
    expect(result.current.confirmation).toEqual({ pendingAmountSats: 5000 })
    expect(mockStorage.has(`cardTransferAttempt:topUp:${ACCOUNT_ID}`)).toBe(false)

    await confirmOn(result)
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockPay).toHaveBeenCalledTimes(1)
  })

  it("keeps a failed deposit where it was when it can't be kept with support", async () => {
    keep(keptAttempt({ expiresAt: EXPIRED_AT }))
    mockReadDeposit.mockResolvedValue(depositAt(CardCollateralDepositIntentStatus.Failed))
    mockSetItem.mockRejectedValueOnce(new Error("disk"))
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(await kept()).toMatchObject({ intentId: "intent-0" })
    expect(await keptWithSupport()).toBeNull()
    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("disk"))
  })

  it("keeps nothing as told when the confirmation was left before the answer, so the next swipe tells it", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    let answer: (value: unknown) => void = () => undefined
    mockReadDeposit.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const first = renderHook(() => useCardTopUp({ onSuccess }))
    let pending: Promise<void> = Promise.resolve()
    await act(async () => {
      pending = first.result.current.execute(request)
    })
    first.unmount()
    await act(async () => {
      answer(depositAt(CardCollateralDepositIntentStatus.Consumed))
      await pending
    })
    expect(await kept()).toMatchObject({ intentId: "intent-0" })

    mockReadDeposit.mockResolvedValue(
      depositAt(CardCollateralDepositIntentStatus.Consumed),
    )
    const second = renderHook(() => useCardTopUp({ onSuccess }))
    await run(second.result)

    expect(second.result.current.errorMessage).toBe("Your last transfer went through")
    expect(await kept()).toBeNull()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("keeps nothing for a question the confirmation was left before, so the next swipe asks it", async () => {
    keep(keptAttempt({ amountSats: 10000 }))
    let answer: (value: unknown) => void = () => undefined
    mockReadDeposit.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const first = renderHook(() => useCardTopUp({ onSuccess }))
    let pending: Promise<void> = Promise.resolve()
    await act(async () => {
      pending = first.result.current.execute(request)
    })
    first.unmount()
    await act(async () => {
      answer(depositAt(CardCollateralDepositIntentStatus.Failed))
      await pending
    })

    expect(await kept()).toMatchObject({ intentId: "intent-0" })
    expect(await keptWithSupport()).toBeNull()
  })

  it("marks seen only the move its confirmation ended, not one kept since", async () => {
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))
    await run(result)
    const since = keptAttempt({
      intentId: "intent-9",
      paidAs: "done",
      isOutcomeShown: false,
    })
    keep(since)

    await act(async () => {
      await result.current.outcomeShown()
    })

    expect(await kept()).toEqual(since)
  })
})
