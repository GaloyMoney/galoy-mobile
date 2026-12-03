import type { CustodialSendAttempt } from "@app/custodial/send-attempts/storage"
import {
  SEND_ATTEMPTS_READ_TIMEOUT_MS,
  SEND_ATTEMPTS_RETRY_DELAY_MS,
  SEND_ATTEMPTS_RETRY_MAX_DELAY_MS,
  SEND_ATTEMPTS_SETTLE_TIMEOUT_MS,
  SEND_ATTEMPTS_WRITE_AHEAD_TIMEOUT_MS,
  SendAttemptStorage,
  sendAttemptStoreFor,
} from "@app/custodial/send-attempts/store"

const mockLoadSendAttempts = jest.fn()
const mockSaveSendAttempts = jest.fn()
jest.mock("@app/custodial/send-attempts/storage", () => ({
  loadSendAttempts: (...args: unknown[]) => mockLoadSendAttempts(...args),
  saveSendAttempts: (...args: unknown[]) => mockSaveSendAttempts(...args),
}))

const attempt = (idempotencyKey: string): CustodialSendAttempt => ({
  idempotencyKey,
  finder: { kind: "address", address: "bc1qaddress" },
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:1000", settlement: "BTC:1000" },
  firstSentAtMs: 1_800_000_000_000,
  lastSentAtMs: 1_800_000_000_000,
  lookBackFromSec: 1_799_999_880,
  knownTransactionIds: [],
})

const KEPT = attempt("kept-key")
const NEW = attempt("new-key")

/** Each test's own account, so the store of one is never the next one's. */
let accountCount = 0
const nextAccount = () => {
  accountCount += 1
  return `account-${accountCount}`
}

const storageWith = (overrides: Partial<SendAttemptStorage> = {}) => ({
  load: jest.fn(async () => new Map([["to:kept", KEPT]])),
  save: jest.fn(async () => undefined),
  ...overrides,
})

const savedLast = (storage: SendAttemptStorage) =>
  Object.fromEntries((storage.save as jest.Mock).mock.calls.at(-1)?.[1] ?? new Map())

/** A promise the test settles when it chooses. */
const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (reason: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const noop = () => {
  /* never answers */
}

const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

describe("sendAttemptStoreFor", () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it("reads back what an earlier launch kept before anything else", async () => {
    const storage = storageWith()
    const store = sendAttemptStoreFor(nextAccount(), storage)

    expect(await store.isRead()).toBe(true)
    expect(store.get("to:kept")).toEqual(KEPT)
  })

  it("keeps an account's attempts on the device unless told otherwise", async () => {
    mockLoadSendAttempts.mockResolvedValue(new Map())
    mockSaveSendAttempts.mockResolvedValue(undefined)
    const account = nextAccount()
    const store = sendAttemptStoreFor(account)

    await store.isRead()
    await store.writeAhead("to:new", NEW)

    expect(mockLoadSendAttempts).toHaveBeenCalledWith(account)
    expect(mockSaveSendAttempts).toHaveBeenCalledWith(account, new Map([["to:new", NEW]]))
  })

  it("is the same store for every send of the account, read back once", async () => {
    const storage = storageWith()
    const account = nextAccount()

    const first = sendAttemptStoreFor(account, storage)
    const second = sendAttemptStoreFor(account, storage)
    await second.isRead()

    expect(second).toBe(first)
    expect(storage.load).toHaveBeenCalledTimes(1)
  })

  it("keeps each account's attempts apart", async () => {
    const storage = storageWith()
    const first = nextAccount()
    const second = nextAccount()

    await sendAttemptStoreFor(first, storage).isRead()
    await sendAttemptStoreFor(second, storage).isRead()

    expect(storage.load).toHaveBeenNthCalledWith(1, first)
    expect(storage.load).toHaveBeenNthCalledWith(2, second)
  })

  it("tries a failed read once more at once, then again on the next send", async () => {
    const load = jest
      .fn()
      .mockRejectedValueOnce(new Error("disk"))
      .mockRejectedValueOnce(new Error("disk"))
      .mockResolvedValueOnce(new Map([["to:kept", KEPT]]))
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ load }))

    expect(await store.isRead()).toBe(false)
    expect(load).toHaveBeenCalledTimes(2)
    expect(await store.isRead()).toBe(true)
    expect(store.get("to:kept")).toEqual(KEPT)
  })

  it("is not read while the read hangs past the wait", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const store = sendAttemptStoreFor(
      nextAccount(),
      storageWith({ load: () => new Promise<never>(noop) }),
    )

    const read = store.isRead()
    jest.advanceTimersByTime(SEND_ATTEMPTS_READ_TIMEOUT_MS)

    expect(await read).toBe(false)
  })

  it("stores nothing before the read has answered", async () => {
    const store = sendAttemptStoreFor(
      nextAccount(),
      storageWith({ load: () => new Promise<never>(noop) }),
    )

    expect(await store.writeAhead("to:new", NEW)).toBe(false)
    expect(store.get("to:new")).toBeUndefined()
  })

  it("stores an attempt ahead of its send, with what it held", async () => {
    const storage = storageWith()
    const store = sendAttemptStoreFor(nextAccount(), storage)
    await store.isRead()

    expect(await store.writeAhead("to:new", NEW)).toBe(true)
    expect(store.get("to:new")).toEqual(NEW)
    expect(savedLast(storage)).toEqual({ "to:kept": KEPT, "to:new": NEW })
  })

  it("puts back what it held when the attempt can't be stored, and stores that again", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest
      .fn()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValue(undefined)
    const storage = storageWith({ save })
    const store = sendAttemptStoreFor(nextAccount(), storage)
    await store.isRead()

    expect(await store.writeAhead("to:kept", NEW)).toBe(false)
    expect(store.get("to:kept")).toEqual(KEPT)
    await flush()
    expect(savedLast(storage)).toEqual({ "to:kept": KEPT })
  })

  it("holds nothing for a destination whose first attempt can't be stored", async () => {
    const store = sendAttemptStoreFor(
      nextAccount(),
      storageWith({ save: jest.fn().mockRejectedValue(new Error("disk full")) }),
    )
    await store.isRead()

    expect(await store.writeAhead("to:new", NEW)).toBe(false)
    expect(store.get("to:new")).toBeUndefined()
  })

  it("does not store an attempt whose write hangs past the wait", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const store = sendAttemptStoreFor(
      nextAccount(),
      storageWith({ save: () => new Promise<never>(noop) }),
    )
    await store.isRead()

    const write = store.writeAhead("to:new", NEW)
    await Promise.resolve()
    jest.advanceTimersByTime(SEND_ATTEMPTS_WRITE_AHEAD_TIMEOUT_MS)

    expect(await write).toBe(false)
    expect(store.get("to:new")).toBeUndefined()
  })

  it("leaves a newer attempt in place when an older one's write fails", async () => {
    const firstSave = deferred<void>()
    const save = jest
      .fn()
      .mockReturnValueOnce(firstSave.promise)
      .mockResolvedValue(undefined)
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()
    const older = attempt("older-key")

    const olderWrite = store.writeAhead("to:new", older)
    const newerWrite = store.writeAhead("to:new", NEW)
    firstSave.reject(new Error("disk"))

    expect(await olderWrite).toBe(false)
    expect(await newerWrite).toBe(true)
    expect(store.get("to:new")).toEqual(NEW)
  })

  it("takes an attempt back once settled, and stores the rest", async () => {
    const storage = storageWith()
    const store = sendAttemptStoreFor(nextAccount(), storage)
    await store.isRead()
    await store.writeAhead("to:new", NEW)

    store.settle("to:new", "new-key")
    await flush()

    expect(store.get("to:new")).toBeUndefined()
    expect(savedLast(storage)).toEqual({ "to:kept": KEPT })
  })

  it("leaves an attempt alone when another send settles under another key", async () => {
    const storage = storageWith()
    const store = sendAttemptStoreFor(nextAccount(), storage)
    await store.isRead()

    store.settle("to:kept", "some-other-key")

    expect(store.get("to:kept")).toEqual(KEPT)
    expect(storage.save).not.toHaveBeenCalled()
  })

  it("answers a settle once its write is stored", async () => {
    const write = deferred<undefined>()
    const storage = storageWith({ save: jest.fn(() => write.promise) })
    const store = sendAttemptStoreFor(nextAccount(), storage)
    await store.isRead()
    const done = jest.fn()

    const settled = store.settle("to:kept", "kept-key").then(done)
    await flush()
    expect(storage.save).toHaveBeenCalledWith(expect.any(String), new Map())
    expect(done).not.toHaveBeenCalled()

    write.resolve(undefined)
    await settled
    expect(done).toHaveBeenCalled()
  })

  it("answers a settle whose write hangs once the wait is over", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest.fn(() => new Promise<void>(noop))
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()
    const done = jest.fn()

    store.settle("to:kept", "kept-key").then(done)
    jest.advanceTimersByTime(SEND_ATTEMPTS_SETTLE_TIMEOUT_MS - 1)
    await flush()
    expect(done).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await flush()

    expect(done).toHaveBeenCalled()
    expect(store.get("to:kept")).toBeUndefined()
  })

  it("answers a settle whose write fails, and tries it again", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest
      .fn()
      .mockRejectedValueOnce(new Error("disk"))
      .mockResolvedValue(undefined)
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()

    await store.settle("to:kept", "kept-key")
    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_DELAY_MS)
    await flush()

    expect(save).toHaveBeenCalledTimes(2)
  })

  it("lists every destination it holds an attempt for", async () => {
    const store = sendAttemptStoreFor(nextAccount(), storageWith())
    await store.isRead()
    await store.writeAhead("to:new", NEW)

    expect(store.destinations()).toEqual(["to:kept", "to:new"])
  })

  it("tries a failed write again, each time later, until one is stored", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest
      .fn()
      .mockRejectedValueOnce(new Error("disk"))
      .mockRejectedValueOnce(new Error("disk"))
      .mockResolvedValue(undefined)
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()

    store.settle("to:kept", "kept-key")
    await flush()
    expect(save).toHaveBeenCalledTimes(1)

    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_DELAY_MS)
    await flush()
    expect(save).toHaveBeenCalledTimes(2)

    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_DELAY_MS)
    await flush()
    expect(save).toHaveBeenCalledTimes(2)
    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_DELAY_MS)
    await flush()
    expect(save).toHaveBeenCalledTimes(3)
  })

  it("waits no longer than the longest delay between retries", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest.fn().mockRejectedValue(new Error("disk"))
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()

    store.settle("to:kept", "kept-key")
    for (
      let delay = SEND_ATTEMPTS_RETRY_DELAY_MS;
      delay < SEND_ATTEMPTS_RETRY_MAX_DELAY_MS;
      delay *= 2
    ) {
      await flush()
      jest.advanceTimersByTime(delay)
    }
    await flush()
    const callsBefore = save.mock.calls.length
    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_MAX_DELAY_MS)
    await flush()

    expect(save.mock.calls).toHaveLength(callsBefore + 1)
  })

  it("schedules one retry at a time, however many writes fail meanwhile", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    const save = jest.fn().mockRejectedValue(new Error("disk"))
    const store = sendAttemptStoreFor(nextAccount(), storageWith({ save }))
    await store.isRead()
    await store.writeAhead("to:a", attempt("a"))
    await store.writeAhead("to:b", attempt("b"))
    await flush()
    const callsBefore = save.mock.calls.length

    jest.advanceTimersByTime(SEND_ATTEMPTS_RETRY_DELAY_MS)
    await flush()

    expect(save.mock.calls).toHaveLength(callsBefore + 1)
  })
})
