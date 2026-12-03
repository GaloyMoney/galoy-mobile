import { it } from "@jest/globals"
import {
  CONFLICT_LOOK_DELAY_MS,
  CONFLICT_LOOKS,
  GuardDeps,
  guardSendWith,
  HELD_AFTER_LANDING_MS,
  LOOK_BACK_MARGIN_SEC,
  LOOK_BACK_WITHOUT_CLOCK_SEC,
  paymentHashOf,
  reconcileWith,
  RETRY_UNDER_KEY_WINDOW_MS,
  RULE_OUT_AFTER_MS,
} from "@app/custodial/send-attempts/guard"
import type { LedgerLookup } from "@app/custodial/send-attempts/ledger-lookup"
import type { CustodialSendAttempt } from "@app/custodial/send-attempts/storage"
import type { SendAttemptStore } from "@app/custodial/send-attempts/store"
import { createDestinationTurns } from "@app/custodial/send-attempts/turns"
import {
  FoundPayment,
  SendAnswer,
  SendAttempt,
  SendAttemptTarget,
} from "@app/types/send-attempt"

/** The mainnet invoice used across the app's mocks (app/graphql/mocks.ts). */
const MAINNET_INVOICE =
  "lnbc1p3lwh3npp5z5wkmy86gcww9u2h8tuekqmfz4pwlpkk4rfst8cm7jwzm8fklldsdqqcqzpuxqyz5" +
  "vqsp52fv968tprd3dqkuqsq78nw8s0xr9zn7rx686ukq2rfnsdf27pwtq9qyyssqhc7m7d3gfvdsywx9" +
  "56d3u3h45xyf7xurc6yv5qxysspjnhhxstl3wet525ldxn3x6xd0g58nk6wuvwle0fhn5sul396za3qs" +
  "5ma7zxsqjvklym"
const MAINNET_INVOICE_HASH =
  "151d6d90fa461ce2f1573af99b03691542ef86d6a8d3059f1bf49c2d9d36ffdb"

const NOW_MS = 1_800_000_000_000
const SERVER_NOW_MS = NOW_MS + 7_000
const KEY = "11111111-1111-4111-8111-111111111111"
const OTHER_KEY = "22222222-2222-4222-8222-222222222222"
const CONFLICT = new Error("409: Conflict")

const TO_ALICE: SendAttemptTarget = {
  kind: "user",
  recipientWalletId: "wallet-alice",
  username: "Alice",
}

const attemptTo = (overrides: Partial<SendAttempt> = {}): SendAttempt => ({
  destination: "Alice",
  target: TO_ALICE,
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:1000", settlement: "BTC:1000" },
  idempotencyKey: KEY,
  ...overrides,
})

const storedAttempt = (
  overrides: Partial<CustodialSendAttempt> = {},
): CustodialSendAttempt => ({
  idempotencyKey: OTHER_KEY,
  finder: { kind: "user", recipientWalletId: "wallet-alice", username: "Alice" },
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:500", settlement: "BTC:500" },
  firstSentAtMs: NOW_MS - 10 * 60 * 1000,
  lastSentAtMs: NOW_MS - 10 * 60 * 1000,
  lookBackFromSec: 1_799_999_000,
  knownTransactionIds: [],
  ...overrides,
})

const paymentFound: FoundPayment = {
  transactionId: "tx-earlier",
  status: "SUCCESS",
  createdAt: 1_799_999_500,
}

const FOUND: LedgerLookup = { status: "found", payment: paymentFound }
const NOT_FOUND: LedgerLookup = { status: "notFound" }
const UNREADABLE: LedgerLookup = { status: "unreadable" }

type FakeStore = SendAttemptStore & { held: Map<string, CustodialSendAttempt> }

const fakeStore = (entries: [string, CustodialSendAttempt][] = []): FakeStore => {
  const held = new Map(entries)
  return {
    held,
    isRead: jest.fn(async () => true),
    get: (destination) => held.get(destination),
    destinations: () => [...held.keys()],
    writeAhead: jest.fn(async (destination, attempt) => {
      held.set(destination, attempt)
      return true
    }),
    settle: jest.fn(async (destination, idempotencyKey) => {
      if (held.get(destination)?.idempotencyKey === idempotencyKey) {
        held.delete(destination)
      }
    }),
  }
}

const depsWith = (store: FakeStore, overrides: Partial<GuardDeps> = {}): GuardDeps => ({
  accountId: async () => "account-1",
  network: async () => "mainnet",
  knownTransactions: () => ({ ids: ["tx-known"], newestCreatedAtSec: 1_799_990_000 }),
  lookUp: jest.fn(async () => NOT_FOUND),
  storeFor: () => store,
  serverNowMs: () => SERVER_NOW_MS,
  nowMs: () => NOW_MS,
  wait: jest.fn(async () => undefined),
  isIdempotencyConflict: (err) => err === CONFLICT,
  turns: createDestinationTurns(),
  ...overrides,
})

const sendAnswering = (answer: SendAnswer = SendAnswer.WentOut) => {
  const send = jest.fn(async () => ({ answer }))
  return { send, answerOf: ({ answer: given }: { answer: SendAnswer }) => given }
}

describe("guardSendWith, a first send to a destination", () => {
  it("stores the attempt before it goes out, with what finds it and the times that bound the look", async () => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)
    const guard = guardSendWith(depsWith(store))

    const guarded = await guard({ attempt: attemptTo(), send, answerOf })

    expect(guarded).toEqual({ kind: "sent", result: { answer: SendAnswer.Unknown } })
    expect(store.writeAhead).toHaveBeenCalledWith("user:alice", {
      idempotencyKey: KEY,
      finder: { kind: "user", recipientWalletId: "wallet-alice", username: "Alice" },
      sendingWalletId: "wallet-btc",
      request: { entered: "SAT:1000", settlement: "BTC:1000" },
      firstSentAtMs: NOW_MS,
      lastSentAtMs: NOW_MS,
      lookBackFromSec: Math.floor(SERVER_NOW_MS / 1000) - LOOK_BACK_MARGIN_SEC,
      knownTransactionIds: ["tx-known"],
    })
    const [writeOrder] = (store.writeAhead as jest.Mock).mock.invocationCallOrder
    expect(writeOrder).toBeLessThan(send.mock.invocationCallOrder[0])
  })

  it.each([
    ["went out", SendAnswer.WentOut],
    ["did not go out", SendAnswer.DidNotGoOut],
  ])("takes the attempt back once the send answers that it %s", async (_, answer) => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(answer)

    await guardSendWith(depsWith(store))({ attempt: attemptTo(), send, answerOf })

    expect(store.held.size).toBe(0)
  })

  it("keeps the attempt when the send's answer says nothing of its money", async () => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(depsWith(store))({ attempt: attemptTo(), send, answerOf })

    expect(store.held.get("user:alice")?.idempotencyKey).toBe(KEY)
  })

  it("keeps the attempt and rethrows when the send throws", async () => {
    const store = fakeStore()
    const deps = depsWith(store)
    const send = jest.fn().mockRejectedValue(new Error("network died"))

    await expect(
      guardSendWith(deps)({
        attempt: attemptTo(),
        send,
        answerOf: () => SendAnswer.Unknown,
      }),
    ).rejects.toThrow("network died")

    expect(store.held.get("user:alice")?.idempotencyKey).toBe(KEY)
    expect(deps.lookUp).not.toHaveBeenCalled()
  })

  const notStartedCases: [string, (store: FakeStore) => Partial<GuardDeps>][] = [
    ["the account can't be read", () => ({ accountId: async () => undefined })],
    [
      "what an earlier launch kept isn't read back",
      (store) => {
        ;(store.isRead as jest.Mock).mockResolvedValue(false)
        return {}
      },
    ],
    [
      "its attempt can't be stored",
      (store) => {
        ;(store.writeAhead as jest.Mock).mockResolvedValue(false)
        return {}
      },
    ],
  ]

  it.each(notStartedCases)("does not send when %s", async (_, arrange) => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering()

    const guarded = await guardSendWith(depsWith(store, arrange(store)))({
      attempt: attemptTo(),
      send,
      answerOf,
    })

    expect(guarded).toEqual({ kind: "notStarted" })
    expect(send).not.toHaveBeenCalled()
  })

  it("finds an invoice's send by its payment hash", async () => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(depsWith(store))({
      attempt: attemptTo({
        destination: MAINNET_INVOICE,
        target: { kind: "invoice", paymentRequest: MAINNET_INVOICE },
      }),
      send,
      answerOf,
    })

    expect(store.held.get(`to:${MAINNET_INVOICE}`)?.finder).toEqual({
      kind: "paymentHash",
      paymentHash: MAINNET_INVOICE_HASH,
    })
  })

  it.each([
    ["the network is unknown", { network: async () => undefined }],
    ["the invoice doesn't decode for it", { network: async () => "signet" as const }],
  ])(
    "does not send to an invoice when %s, as its send could never be found",
    async (_, deps) => {
      const store = fakeStore()
      const { send, answerOf } = sendAnswering()

      const guarded = await guardSendWith(depsWith(store, deps))({
        attempt: attemptTo({
          destination: MAINNET_INVOICE,
          target: { kind: "invoice", paymentRequest: MAINNET_INVOICE },
        }),
        send,
        answerOf,
      })

      expect(guarded).toEqual({ kind: "notStarted" })
      expect(send).not.toHaveBeenCalled()
    },
  )

  it("finds an address's send among the sends to it", async () => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(depsWith(store))({
      attempt: attemptTo({
        destination: "BC1QADDRESS",
        target: { kind: "address", address: "BC1QADDRESS" },
      }),
      send,
      answerOf,
    })

    expect(store.held.get("to:bc1qaddress")?.finder).toEqual({
      kind: "address",
      address: "BC1QADDRESS",
    })
  })

  it.each([
    [
      "the newest known transaction, without the server's clock",
      { serverNowMs: () => undefined },
      1_799_990_000,
    ],
    [
      "a day back on the phone's clock, with neither",
      { serverNowMs: () => undefined, knownTransactions: () => ({ ids: [] }) },
      Math.floor(NOW_MS / 1000) - LOOK_BACK_WITHOUT_CLOCK_SEC,
    ],
  ])("looks back from %s", async (_, deps, expected) => {
    const store = fakeStore()
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(depsWith(store, deps))({ attempt: attemptTo(), send, answerOf })

    expect(store.held.get("user:alice")?.lookBackFromSec).toBe(expected)
  })
})

describe("guardSendWith, a send after an earlier attempt to the destination", () => {
  const withEarlier = (earlier: Partial<CustodialSendAttempt> = {}) =>
    fakeStore([["user:alice", storedAttempt(earlier)]])

  it("reports the earlier payment of the same request as this send, sending nothing", async () => {
    const store = withEarlier({
      request: { entered: "SAT:1000", settlement: "BTC:1000" },
    })
    const { send, answerOf } = sendAnswering()

    const guarded = await guardSendWith(
      depsWith(store, { lookUp: jest.fn(async () => FOUND) }),
    )({ attempt: attemptTo(), send, answerOf })

    expect(guarded).toEqual({ kind: "foundThisSend", payment: paymentFound })
    expect(send).not.toHaveBeenCalled()
    expect(store.held.size).toBe(0)
  })

  it.each([
    [
      "the amount entered, from another wallet",
      { entered: "SAT:1000", settlement: "USD:65" },
    ],
    ["the amount that leaves the wallet", { entered: "USD:65", settlement: "BTC:1000" }],
  ])("counts a match on %s as the same request", async (_, request) => {
    const store = withEarlier({ request })
    const { send, answerOf } = sendAnswering()

    const guarded = await guardSendWith(
      depsWith(store, { lookUp: jest.fn(async () => FOUND) }),
    )({ attempt: attemptTo(), send, answerOf })

    expect(guarded.kind).toBe("foundThisSend")
  })

  it("reports an earlier payment for another amount, sending nothing, and lets the next send go", async () => {
    const store = withEarlier()
    const lookUp = jest.fn(async () => FOUND)
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)
    const guard = guardSendWith(depsWith(store, { lookUp }))

    const first = await guard({ attempt: attemptTo(), send, answerOf })
    const second = await guard({ attempt: attemptTo(), send, answerOf })

    expect(first).toEqual({ kind: "foundEarlierPayment", payment: paymentFound })
    expect(second.kind).toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    expect(lookUp).toHaveBeenCalledTimes(1)
  })

  it("holds the send while an earlier attempt not found yet may still land", async () => {
    const store = withEarlier({ lastSentAtMs: NOW_MS - RULE_OUT_AFTER_MS + 1 })
    const { send, answerOf } = sendAnswering()

    const guarded = await guardSendWith(depsWith(store))({
      attempt: attemptTo(),
      send,
      answerOf,
    })

    expect(guarded).toEqual({ kind: "mayStillLand" })
    expect(send).not.toHaveBeenCalled()
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(OTHER_KEY)
  })

  it("rules an earlier attempt out once it is missing past the wait, and sends", async () => {
    const store = withEarlier({ lastSentAtMs: NOW_MS - RULE_OUT_AFTER_MS })
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    const guarded = await guardSendWith(depsWith(store))({
      attempt: attemptTo(),
      send,
      answerOf,
    })

    expect(guarded.kind).toBe("sent")
    expect(store.settle).toHaveBeenCalledWith("user:alice", OTHER_KEY)
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(KEY)
  })

  it("sends nothing over a history that can't be read, and keeps the earlier attempt", async () => {
    const store = withEarlier()
    const { send, answerOf } = sendAnswering()

    const guarded = await guardSendWith(
      depsWith(store, { lookUp: jest.fn(async () => UNREADABLE) }),
    )({ attempt: attemptTo(), send, answerOf })

    expect(guarded).toEqual({ kind: "historyUnreadable" })
    expect(send).not.toHaveBeenCalled()
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(OTHER_KEY)
  })

  it("lets a retry under the attempt's own key through without a look", async () => {
    const earlier = storedAttempt({
      idempotencyKey: KEY,
      firstSentAtMs: NOW_MS - RETRY_UNDER_KEY_WINDOW_MS + 1,
    })
    const store = fakeStore([["user:alice", earlier]])
    const deps = depsWith(store)
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    const guarded = await guardSendWith(deps)({ attempt: attemptTo(), send, answerOf })

    expect(guarded.kind).toBe("sent")
    expect(deps.lookUp).not.toHaveBeenCalled()
    expect(store.held.get("user:alice")).toEqual({ ...earlier, lastSentAtMs: NOW_MS })
  })

  it("looks first for a retry under a key the backend has stopped refusing", async () => {
    const store = fakeStore([
      [
        "user:alice",
        storedAttempt({
          idempotencyKey: KEY,
          firstSentAtMs: NOW_MS - RETRY_UNDER_KEY_WINDOW_MS,
          lastSentAtMs: NOW_MS - RETRY_UNDER_KEY_WINDOW_MS,
        }),
      ],
    ])
    const deps = depsWith(store)
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(deps)({ attempt: attemptTo(), send, answerOf })

    expect(deps.lookUp).toHaveBeenCalledTimes(1)
  })

  it("takes a username in any case for the same destination", async () => {
    const store = withEarlier()
    const deps = depsWith(store)
    const { send, answerOf } = sendAnswering()

    await guardSendWith(deps)({
      attempt: attemptTo({
        destination: "ALICE",
        target: { ...TO_ALICE, username: "ALICE" },
      }),
      send,
      answerOf,
    })

    expect(deps.lookUp).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: OTHER_KEY }),
    )
  })

  it("never looks at an attempt to another destination", async () => {
    const store = withEarlier()
    const deps = depsWith(store)
    const { send, answerOf } = sendAnswering(SendAnswer.Unknown)

    await guardSendWith(deps)({
      attempt: attemptTo({
        destination: "bob",
        target: { kind: "user", recipientWalletId: "wallet-bob", username: "bob" },
      }),
      send,
      answerOf,
    })

    expect(deps.lookUp).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(1)
  })
})

/** A send whose answer comes back only when the test says so. */
const heldSend = () => {
  let answer: (given: SendAnswer) => void = () => undefined
  const send = jest.fn(
    () =>
      new Promise<{ answer: SendAnswer }>((resolve) => {
        answer = (given) => resolve({ answer: given })
      }),
  )
  return { send, answer: (given: SendAnswer) => answer(given) }
}

const flush = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

describe("guardSendWith, sends to one destination at once", () => {
  const answerOf = ({ answer }: { answer: SendAnswer }) => answer

  const settle = () =>
    new Promise<void>((resolve) => {
      setImmediate(resolve)
    })

  const otherSend = (overrides: Partial<SendAttempt> = {}) =>
    attemptTo({
      idempotencyKey: OTHER_KEY,
      request: { entered: "SAT:2000", settlement: "BTC:2000" },
      ...overrides,
    })

  it("never lets a second send to the destination go out while the first owns it", async () => {
    const store = fakeStore()
    const deps = depsWith(store)
    const guard = guardSendWith(deps)
    const first = heldSend()
    const second = sendAnswering(SendAnswer.WentOut)

    /** Both asked for at once, before either has stored its attempt: without turns,
     *  both would read an empty destination and both go out. */
    const firstGuarded = guard({ attempt: attemptTo(), send: first.send, answerOf })
    const secondGuarded = guard({ attempt: otherSend(), ...second })
    await settle()

    expect(first.send).toHaveBeenCalledTimes(1)
    expect(second.send).not.toHaveBeenCalled()

    first.answer(SendAnswer.Unknown)
    await firstGuarded
    expect(await secondGuarded).toEqual({ kind: "mayStillLand" })
    expect(second.send).not.toHaveBeenCalled()
  })

  it("lets the second go only once the first has answered, reading what it left", async () => {
    const store = fakeStore()
    const guard = guardSendWith(depsWith(store))
    const first = heldSend()
    const second = sendAnswering(SendAnswer.Unknown)

    const firstGuarded = guard({ attempt: attemptTo(), send: first.send, answerOf })
    const secondGuarded = guard({ attempt: otherSend(), ...second })
    await settle()
    expect(second.send).not.toHaveBeenCalled()
    first.answer(SendAnswer.WentOut)
    await firstGuarded

    expect((await secondGuarded).kind).toBe("sent")
    expect(second.send).toHaveBeenCalledTimes(1)
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(OTHER_KEY)
  })

  it("joins a repeat of a send still running instead of sending it again", async () => {
    const store = fakeStore()
    const guard = guardSendWith(depsWith(store))
    const first = heldSend()
    const repeat = sendAnswering(SendAnswer.WentOut)

    const firstGuarded = guard({ attempt: attemptTo(), send: first.send, answerOf })
    const repeated = guard({ attempt: attemptTo(), ...repeat })
    await settle()
    first.answer(SendAnswer.WentOut)

    expect(await repeated).toBe(await firstGuarded)
    expect(repeat.send).not.toHaveBeenCalled()
  })

  it("never makes a send to another destination wait", async () => {
    const store = fakeStore()
    const guard = guardSendWith(depsWith(store))
    const first = heldSend()
    const toBob = sendAnswering(SendAnswer.Unknown)

    guard({ attempt: attemptTo(), send: first.send, answerOf })
    await settle()
    await guard({
      attempt: otherSend({
        destination: "bob",
        target: { kind: "user", recipientWalletId: "wallet-bob", username: "bob" },
      }),
      ...toBob,
    })

    expect(toBob.send).toHaveBeenCalledTimes(1)
    first.answer(SendAnswer.Unknown)
  })
})

describe("guardSendWith, a send answered with a 409", () => {
  it("reports its own payment once a look finds it", async () => {
    const store = fakeStore()
    const lookUp = jest
      .fn<Promise<LedgerLookup>, [CustodialSendAttempt]>()
      .mockResolvedValueOnce(NOT_FOUND)
      .mockResolvedValueOnce(FOUND)
    const deps = depsWith(store, { lookUp })
    const send = jest.fn().mockRejectedValue(CONFLICT)

    const guarded = await guardSendWith(deps)({
      attempt: attemptTo(),
      send,
      answerOf: () => SendAnswer.Unknown,
    })

    expect(guarded).toEqual({ kind: "foundThisSend", payment: paymentFound })
    expect(lookUp).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: KEY }))
    expect(deps.wait).toHaveBeenCalledWith(CONFLICT_LOOK_DELAY_MS)
    expect(store.held.size).toBe(0)
  })

  it("rethrows the 409 and keeps the attempt when no look finds its payment", async () => {
    const store = fakeStore()
    const deps = depsWith(store)
    const send = jest.fn().mockRejectedValue(CONFLICT)

    await expect(
      guardSendWith(deps)({
        attempt: attemptTo(),
        send,
        answerOf: () => SendAnswer.Unknown,
      }),
    ).rejects.toBe(CONFLICT)

    expect(deps.lookUp).toHaveBeenCalledTimes(CONFLICT_LOOKS)
    expect(deps.wait).toHaveBeenCalledTimes(CONFLICT_LOOKS - 1)
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(KEY)
  })
})

describe("guardSendWith, an outcome told once its attempt is taken back", () => {
  const sameRequestEarlier = (): [string, CustodialSendAttempt] => [
    "user:alice",
    storedAttempt({ request: { entered: "SAT:1000", settlement: "BTC:1000" } }),
  ]

  it.each([
    {
      path: "a send that answered",
      stored: [],
      lookUp: NOT_FOUND,
      send: () => Promise.resolve({ answer: SendAnswer.WentOut }),
    },
    {
      path: "an earlier payment of the same request",
      stored: [sameRequestEarlier()],
      lookUp: FOUND,
      send: () => Promise.resolve({ answer: SendAnswer.WentOut }),
    },
    {
      path: "a 409 whose payment a look finds",
      stored: [],
      lookUp: FOUND,
      send: () => Promise.reject(CONFLICT),
    },
  ])(
    "waits for that to be stored after $path, so an app closed on the outcome leaves no attempt",
    async ({ stored, lookUp, send }) => {
      const store = fakeStore(stored)
      let storeTakenBack: () => void = () => undefined
      store.settle = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            storeTakenBack = resolve
          }),
      )
      const told = jest.fn()

      const guarded = guardSendWith(
        depsWith(store, { lookUp: jest.fn(async () => lookUp) }),
      )({
        attempt: attemptTo(),
        send,
        answerOf: ({ answer }: { answer: SendAnswer }) => answer,
      }).then(told)
      await flush()

      expect(store.settle).toHaveBeenCalled()
      expect(told).not.toHaveBeenCalled()
      storeTakenBack()
      await guarded
      expect(told).toHaveBeenCalled()
    },
  )
})

describe("reconcileWith", () => {
  /** Last tried right at the end of the hold: a landed payment of it is taken back. */
  const PAST_THE_HOLD = NOW_MS - HELD_AFTER_LANDING_MS
  const SAME_REQUEST = { request: { entered: "SAT:1000", settlement: "BTC:1000" } }

  const withEarlier = (earlier: Partial<CustodialSendAttempt> = {}) =>
    fakeStore([
      [
        "user:alice",
        storedAttempt({
          firstSentAtMs: PAST_THE_HOLD,
          lastSentAtMs: PAST_THE_HOLD,
          ...earlier,
        }),
      ],
    ])

  /** A send to Alice under way, answered when the test says, on a clock it moves. */
  const sendUnderWay = async (lookUp: LedgerLookup) => {
    const clock = { nowMs: NOW_MS }
    const store = fakeStore()
    const deps = depsWith(store, {
      nowMs: () => clock.nowMs,
      lookUp: jest.fn(async () => lookUp),
    })
    const inFlight = heldSend()
    const guarded = guardSendWith(deps)({
      attempt: attemptTo(),
      send: inFlight.send,
      answerOf: ({ answer }: { answer: SendAnswer }) => answer,
    })
    await flush()
    return { clock, store, deps, inFlight, guarded }
  }

  it("lets a later send of the same amount go out once the earlier payment landed past the hold", async () => {
    const store = withEarlier(SAME_REQUEST)
    const deps = depsWith(store, { lookUp: jest.fn(async () => FOUND) })
    const { send, answerOf } = sendAnswering()

    await reconcileWith(deps)()
    const guarded = await guardSendWith(deps)({ attempt: attemptTo(), send, answerOf })

    expect(guarded.kind).toBe("sent")
    expect(send).toHaveBeenCalledTimes(1)
    expect(deps.lookUp).toHaveBeenCalledTimes(1)
  })

  it("keeps a recent lost send whose payment landed, so the same amount again is shown as that payment", async () => {
    const store = withEarlier({ ...SAME_REQUEST, lastSentAtMs: PAST_THE_HOLD + 1 })
    const deps = depsWith(store, { lookUp: jest.fn(async () => FOUND) })
    const { send, answerOf } = sendAnswering()

    await reconcileWith(deps)()
    expect(store.settle).not.toHaveBeenCalled()
    const guarded = await guardSendWith(deps)({ attempt: attemptTo(), send, answerOf })

    expect(guarded).toEqual({ kind: "foundThisSend", payment: paymentFound })
    expect(send).not.toHaveBeenCalled()
  })

  it("counts the hold from the attempt's latest try, and looks nothing up inside it", async () => {
    const store = withEarlier({ firstSentAtMs: PAST_THE_HOLD - 1, lastSentAtMs: NOW_MS })
    const deps = depsWith(store, { lookUp: jest.fn(async () => FOUND) })

    await reconcileWith(deps)()

    expect(deps.lookUp).not.toHaveBeenCalled()
    expect(store.held.size).toBe(1)
  })

  it.each([
    { when: "right at its end", lastSentAtMs: PAST_THE_HOLD, isTakenBack: true },
    { when: "a moment before", lastSentAtMs: PAST_THE_HOLD + 1, isTakenBack: false },
  ])(
    "takes a landed payment's attempt back from the end of the hold: $when",
    async ({ lastSentAtMs, isTakenBack }) => {
      const store = withEarlier({ lastSentAtMs })

      await reconcileWith(depsWith(store, { lookUp: jest.fn(async () => FOUND) }))()

      expect(store.held.has("user:alice")).toBe(!isTakenBack)
    },
  )

  it.each([
    { outcome: "its payment is missing", lookUp: NOT_FOUND },
    { outcome: "its history can't be read", lookUp: UNREADABLE },
  ])("keeps an attempt past the hold while $outcome", async ({ lookUp }) => {
    const store = withEarlier()

    await reconcileWith(depsWith(store, { lookUp: jest.fn(async () => lookUp) }))()

    expect(store.settle).not.toHaveBeenCalled()
    expect(store.held.get("user:alice")?.idempotencyKey).toBe(OTHER_KEY)
  })

  it("leaves a missing payment to the look right before the next send, which still finds it", async () => {
    const store = withEarlier()
    const lookUp = jest
      .fn<Promise<LedgerLookup>, [CustodialSendAttempt]>()
      .mockResolvedValueOnce(NOT_FOUND)
      .mockResolvedValueOnce(FOUND)
    const deps = depsWith(store, { lookUp })
    const { send, answerOf } = sendAnswering()

    await reconcileWith(deps)()
    const guarded = await guardSendWith(deps)({ attempt: attemptTo(), send, answerOf })

    expect(guarded).toEqual({ kind: "foundEarlierPayment", payment: paymentFound })
    expect(send).not.toHaveBeenCalled()
  })

  it("looks each destination up by its own attempt", async () => {
    const toBob = storedAttempt({ idempotencyKey: KEY, lastSentAtMs: PAST_THE_HOLD })
    const store = fakeStore([
      ["user:alice", storedAttempt({ lastSentAtMs: PAST_THE_HOLD })],
      ["user:bob", toBob],
    ])
    const lookUp = jest.fn(async (attempt: CustodialSendAttempt) =>
      attempt === toBob ? UNREADABLE : FOUND,
    )

    await reconcileWith(depsWith(store, { lookUp }))()

    expect(lookUp).toHaveBeenCalledTimes(2)
    expect([...store.held.keys()]).toEqual(["user:bob"])
  })

  it.each([
    { reason: "no account is signed in", accountId: undefined, isRead: true },
    {
      reason: "what an earlier launch kept is not read back",
      accountId: "account-1",
      isRead: false,
    },
  ])("looks nothing up when $reason", async ({ accountId, isRead }) => {
    const store = withEarlier()
    store.isRead = jest.fn(async () => isRead)
    const deps = depsWith(store, { accountId: async () => accountId })

    await reconcileWith(deps)()

    expect(deps.lookUp).not.toHaveBeenCalled()
    expect(store.held.size).toBe(1)
  })

  it("waits for a send under way to the destination, then looks at what it left", async () => {
    const { clock, store, deps, inFlight, guarded } = await sendUnderWay(FOUND)

    const reconciled = reconcileWith(deps)()
    await flush()
    clock.nowMs += HELD_AFTER_LANDING_MS
    inFlight.answer(SendAnswer.Unknown)
    await Promise.all([guarded, reconciled])

    expect(deps.lookUp).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: KEY }),
    )
    expect(store.held.size).toBe(0)
  })

  it("looks nothing up once the send it waited for answered and took its attempt back", async () => {
    const { clock, store, deps, inFlight, guarded } = await sendUnderWay(FOUND)

    const reconciled = reconcileWith(deps)()
    await flush()
    clock.nowMs += HELD_AFTER_LANDING_MS
    inFlight.answer(SendAnswer.WentOut)
    await Promise.all([guarded, reconciled])

    expect(deps.lookUp).not.toHaveBeenCalled()
    expect(store.held.size).toBe(0)
  })

  it("joins a reconcile already waiting at the destination", async () => {
    const { clock, deps, inFlight, guarded } = await sendUnderWay(NOT_FOUND)

    const first = reconcileWith(deps)()
    const second = reconcileWith(deps)()
    await flush()
    clock.nowMs += HELD_AFTER_LANDING_MS
    inFlight.answer(SendAnswer.Unknown)
    await Promise.all([guarded, first, second])

    expect(deps.lookUp).toHaveBeenCalledTimes(1)
  })
})

describe("paymentHashOf", () => {
  it("reads an invoice's payment hash for its network", () => {
    expect(paymentHashOf(MAINNET_INVOICE, "mainnet")).toBe(MAINNET_INVOICE_HASH)
  })

  it("answers nothing for what doesn't decode, instead of throwing", () => {
    expect(paymentHashOf("LNURL1notaninvoice", "mainnet")).toBeUndefined()
  })
})
