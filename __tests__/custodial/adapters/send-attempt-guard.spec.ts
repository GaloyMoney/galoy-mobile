import { ApolloClient } from "@apollo/client"
import {
  createCustodialSendAttemptGuard,
  createCustodialSendAttemptReconciler,
} from "@app/custodial/adapters/send-attempt-guard"

const mockGuardSendWith = jest.fn()
const mockReconcileWith = jest.fn()

jest.mock("@app/custodial/send-attempts/guard", () => ({
  guardSendWith: (deps: unknown) => mockGuardSendWith(deps),
  reconcileWith: (deps: unknown) => mockReconcileWith(deps),
}))

const mockLookUp = jest.fn()
jest.mock("@app/custodial/send-attempts/ledger-lookup", () => ({
  lookUpSendAttempt: (...args: unknown[]) => mockLookUp(...args),
}))

const mockReads = {
  accountId: jest.fn(),
  network: jest.fn(),
  known: jest.fn(),
}
jest.mock("@app/custodial/send-attempts/account-reads", () => ({
  readAccountId: (client: unknown) => mockReads.accountId(client),
  readNetwork: (client: unknown) => mockReads.network(client),
  readKnownTransactions: (client: unknown) => mockReads.known(client),
}))

const mockStoreFor = jest.fn()
jest.mock("@app/custodial/send-attempts/store", () => ({
  sendAttemptStoreFor: (accountId: string) => mockStoreFor(accountId),
}))

const mockTurns = jest.fn()
jest.mock("@app/custodial/send-attempts/turns", () => ({
  destinationTurns: (...args: unknown[]) => mockTurns(...args),
}))

const mockServerNow = jest.fn()
jest.mock("@app/graphql/server-time", () => ({
  serverNowMs: () => mockServerNow(),
}))

describe("createCustodialSendAttemptGuard", () => {
  const client = { name: "client" } as unknown as ApolloClient<object>

  const deps = () => {
    createCustodialSendAttemptGuard(client)
    return mockGuardSendWith.mock.calls.at(-1)[0]
  }

  it("reads the account, its network and its known transactions through the client", async () => {
    const wired = deps()
    await wired.accountId()
    await wired.network()
    wired.knownTransactions()

    expect(mockReads.accountId).toHaveBeenCalledWith(client)
    expect(mockReads.network).toHaveBeenCalledWith(client)
    expect(mockReads.known).toHaveBeenCalledWith(client)
  })

  it("looks attempts up through the client, in the account's own store", async () => {
    const wired = deps()
    const attempt = { idempotencyKey: "key-1" }

    await wired.lookUp(attempt)
    wired.storeFor("account-1")

    expect(mockLookUp).toHaveBeenCalledWith(client, attempt)
    expect(mockStoreFor).toHaveBeenCalledWith("account-1")
  })

  it("tells the time by the server's clock and the phone's", () => {
    mockServerNow.mockReturnValue(1_800_000_007_000)
    jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)
    const wired = deps()

    expect(wired.serverNowMs()).toBe(1_800_000_007_000)
    expect(wired.nowMs()).toBe(1_800_000_000_000)
  })

  it("waits as long as asked", async () => {
    jest.useFakeTimers()
    const wired = deps()
    const done = jest.fn()

    wired.wait(2000).then(done)
    jest.advanceTimersByTime(1999)
    await Promise.resolve()
    expect(done).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await Promise.resolve()
    await Promise.resolve()

    expect(done).toHaveBeenCalled()
    jest.useRealTimers()
  })

  it("tells a 409 from any other failure", () => {
    const wired = deps()

    expect(
      wired.isIdempotencyConflict(Object.assign(new Error("x"), { statusCode: 409 })),
    ).toBe(true)
    expect(wired.isIdempotencyConflict(new Error("network died"))).toBe(false)
  })

  it("takes turns at each destination with every other custodial send", () => {
    const wired = deps()
    const run = jest.fn()

    wired.turns("account-1\nuser:alice", "key-1", run)

    expect(mockTurns).toHaveBeenCalledWith("account-1\nuser:alice", "key-1", run)
  })

  it("is the guard built on them", () => {
    const guard = jest.fn()
    mockGuardSendWith.mockReturnValueOnce(guard)

    expect(createCustodialSendAttemptGuard(client)).toBe(guard)
  })
})

describe("createCustodialSendAttemptReconciler", () => {
  const client = { name: "client" } as unknown as ApolloClient<object>

  it("is the reconciler built on the guard's own reads, store and turns", async () => {
    const reconciler = jest.fn()
    mockReconcileWith.mockReturnValueOnce(reconciler)

    expect(createCustodialSendAttemptReconciler(client)).toBe(reconciler)
    const wired = mockReconcileWith.mock.calls.at(-1)[0]
    const attempt = { idempotencyKey: "key-1" }
    const run = jest.fn()
    await wired.accountId()
    await wired.lookUp(attempt)
    wired.storeFor("account-1")
    wired.turns("account-1\nuser:alice", "reconcile", run)

    expect(mockReads.accountId).toHaveBeenCalledWith(client)
    expect(mockLookUp).toHaveBeenCalledWith(client, attempt)
    expect(mockStoreFor).toHaveBeenCalledWith("account-1")
    expect(mockTurns).toHaveBeenCalledWith("account-1\nuser:alice", "reconcile", run)
  })
})
