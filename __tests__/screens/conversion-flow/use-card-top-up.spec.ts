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
} from "@app/screens/conversion-flow/hooks/card-transfer-attempt"
import { useCardTopUp } from "@app/screens/conversion-flow/hooks/use-card-top-up"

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
let mockAccountId: string | undefined = ACCOUNT_ID
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({
    activeAccount: mockAccountId ? { id: mockAccountId } : undefined,
  }),
}))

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
      earlierTransferArrived: () => "Your last transfer already went through",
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
  ...overrides,
})

const keep = (attempt: CardTopUpAttempt) =>
  mockStorage.set(`cardTransferAttempt:topUp:${ACCOUNT_ID}`, JSON.stringify(attempt))

const kept = () => loadCardTopUpAttempt(ACCOUNT_ID)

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

describe("useCardTopUp", () => {
  const onSuccess = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockStorage.clear()
    mockAccountId = ACCOUNT_ID
    mockCreating = false
    mockPaying = false
    mockReading = false
    mockReadingPayments = false
    mockNetwork = "regtest"
    mockCreate.mockResolvedValue({ intent })
    mockPaymentHashOf.mockReturnValue(KEPT_PAYMENT_HASH)
    mockReadPayments.mockResolvedValue(walletRecord())
    mockPay.mockResolvedValue(paidWith(PaymentSendResult.Success))
  })

  const run = async (
    hook: { current: ReturnType<typeof useCardTopUp> },
    req = request,
  ) => {
    await act(async () => {
      await hook.current.execute(req)
    })
  }

  it("asks blink-card for a Lightning deposit of the amount and pays it from the wallet", async () => {
    const { result } = renderHook(() => useCardTopUp({ onSuccess }))

    await run(result)

    expect(mockCreate).toHaveBeenCalledWith(21420, CardCollateralDepositMethod.Lightning)
    expect(mockPay).toHaveBeenCalledWith({
      variables: {
        input: { walletId: "btc-wallet-id", paymentRequest: "lnbcrt214200n1invoice" },
      },
      refetchQueries: [HomeAuthedDocument],
    })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(mockHaptic).toHaveBeenCalledWith("success")
    expect(result.current.errorMessage).toBeUndefined()
  })

  const paidStatuses = [PaymentSendResult.Pending, PaymentSendResult.AlreadyPaid]
  paidStatuses.forEach((status) =>
    it(`counts a ${status} payment as on its way to the card`, async () => {
      mockPay.mockResolvedValue(paidWith(status))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(onSuccess).toHaveBeenCalledTimes(1)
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

  it("keeps the deposit before its invoice is paid, and forgets it once paid", async () => {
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
    expect(await kept()).toBeNull()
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

  it("still counts the move as done when the paid deposit can't be forgotten", async () => {
    mockRemoveItem.mockRejectedValueOnce(new Error("disk"))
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

  describe("after leaving the screen or restarting the app", () => {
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
      expect(await kept()).toBeNull()
    })

    it("pays the invoice a previous launch kept, never a second deposit", async () => {
      keep(keptAttempt())
      mockPay.mockResolvedValue(paidWith(PaymentSendResult.AlreadyPaid))
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(mockCreate).not.toHaveBeenCalled()
      expect(mockReadDeposit).not.toHaveBeenCalled()
      expect(mockPay).toHaveBeenCalledWith({
        variables: {
          input: { walletId: "btc-wallet-id", paymentRequest: "lnbcrt214200n1kept" },
        },
        refetchQueries: [HomeAuthedDocument],
      })
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    const landedStatuses = [
      CardCollateralDepositIntentStatus.Processing,
      CardCollateralDepositIntentStatus.Consumed,
    ]
    landedStatuses.forEach((status) =>
      it(`tells a kept deposit ${status} at blink-card went through, and moves nothing`, async () => {
        keep(keptAttempt({ amountSats: 10000 }))
        mockReadDeposit.mockResolvedValue(depositAt(status))
        const { result } = renderHook(() => useCardTopUp({ onSuccess }))

        await run(result)

        expect(mockReadDeposit).toHaveBeenCalledWith({
          variables: { intentId: "intent-0" },
        })
        expect(result.current.errorMessage).toBe(
          "Your last transfer already went through",
        )
        expect(mockCreate).not.toHaveBeenCalled()
        expect(mockPay).not.toHaveBeenCalled()
        expect(await kept()).toBeNull()
      }),
    )

    it("tells a kept deposit whose invoice ran out went through once blink-card has it", async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(
        depositAt(CardCollateralDepositIntentStatus.Consumed),
      )
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("Your last transfer already went through")
      expect(mockPay).not.toHaveBeenCalled()
    })

    it("starts no other deposit while the kept one may still be paid", async () => {
      keep(keptAttempt({ amountSats: 10000 }))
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

    it("tells a kept deposit blink-card couldn't credit is with support, and moves nothing", async () => {
      keep(keptAttempt({ expiresAt: EXPIRED_AT }))
      mockReadDeposit.mockResolvedValue(
        depositAt(CardCollateralDepositIntentStatus.Failed),
      )
      const { result } = renderHook(() => useCardTopUp({ onSuccess }))

      await run(result)

      expect(result.current.errorMessage).toBe("We're checking this transfer")
      expect(mockCreate).not.toHaveBeenCalled()
      expect(mockPay).not.toHaveBeenCalled()
      expect(await kept()).toBeNull()
    })

    const unlandedStatuses = [CardCollateralDepositIntentStatus.Expired, null]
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
        })
      })

      it(`tells a kept deposit that reads ${read} but was paid went through, and moves nothing`, async () => {
        keep(keptAttempt({ expiresAt: EXPIRED_AT }))
        mockReadDeposit.mockResolvedValue(depositAt(status))
        mockReadPayments.mockResolvedValue(walletRecord(TxStatus.Success))
        const { result } = renderHook(() => useCardTopUp({ onSuccess }))

        await run(result)

        expect(result.current.errorMessage).toBe(
          "Your last transfer already went through",
        )
        expect(mockCreate).not.toHaveBeenCalled()
        expect(mockPay).not.toHaveBeenCalled()
        expect(await kept()).toBeNull()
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
        )
        expect(mockPay.mock.calls[0][0].variables.input.paymentRequest).toBe(
          "lnbcrt214200n1invoice",
        )
        expect(onSuccess).toHaveBeenCalledTimes(1)
      }),
    )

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
      keep(keptAttempt())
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
      expect(result.current.errorMessage).toBe("Your last transfer already went through")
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

      expect(result.current.errorMessage).toBe("Your last transfer already went through")
      expect(mockRecordAppError).toHaveBeenCalled()
    })
  })
})
