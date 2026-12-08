import { ApolloLink, execute, FetchResult, gql, Observable } from "@apollo/client"
import { it } from "@jest/globals"
import {
  resetSendFaultModeForTests,
  SendFaultMode,
  setSendFaultMode,
} from "@app/config/send-fault-injection"
import {
  isSendFaultInjectionAvailable,
  sendFaultInjectionLinksFor,
  SLOW_DROP_DELAY_MS,
} from "@app/graphql/send-fault-injection-link"

const globals = global as unknown as { __DEV__: boolean }

/** The link a dev build's client for staging carries. */
const faultLink = (): ApolloLink => {
  const [link] = sendFaultInjectionLinksFor("Staging")
  return link
}

const ANSWER: FetchResult = { data: { intraLedgerPaymentSend: { status: "SUCCESS" } } }

const operation = (name: string, kind: "mutation" | "query") => ({
  query: gql(`${kind} ${name} { __typename }`),
})

/** Runs an operation through the link to a backend that answers it, and reports what
 *  the app sees and whether the backend was reached. */
const run = (name: string, kind: "mutation" | "query" = "mutation") => {
  const reached = jest.fn()
  const backend = new ApolloLink(
    () =>
      new Observable<FetchResult>((observer) => {
        reached()
        observer.next(ANSWER)
        observer.complete()
      }),
  )
  const seen = new Promise<{ result?: FetchResult; error?: unknown }>((resolve) => {
    execute(ApolloLink.from([faultLink(), backend]), operation(name, kind)).subscribe({
      next: (result) => resolve({ result }),
      error: (error) => resolve({ error }),
    })
  })
  return { seen, reached }
}

describe("the send fault link", () => {
  beforeEach(() => {
    resetSendFaultModeForTests()
    globals.__DEV__ = true
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("passes a send through as it is while off", async () => {
    const { seen, reached } = run("intraLedgerPaymentSend")

    expect(await seen).toEqual({ result: ANSWER })
    expect(reached).toHaveBeenCalled()
  })

  it("drops a send's answer once the backend has it, failing as a lost connection", async () => {
    setSendFaultMode(SendFaultMode.DropAnswer)

    const { seen, reached } = run("onChainPaymentSend")
    const { error } = await seen

    expect(reached).toHaveBeenCalled()
    expect(error).toEqual(new TypeError("Network request failed"))
  })

  it("fails a send before it leaves the phone", async () => {
    setSendFaultMode(SendFaultMode.FailBeforeSend)

    const { seen, reached } = run("lnInvoicePaymentSend")

    expect((await seen).error).toEqual(new TypeError("Network request failed"))
    expect(reached).not.toHaveBeenCalled()
  })

  it("holds a send's answer, then drops it", async () => {
    jest.useFakeTimers()
    setSendFaultMode(SendFaultMode.SlowThenDrop)
    const settled = jest.fn()

    const { seen, reached } = run("lnInvoicePaymentSendAll")
    seen.then(settled)
    await jest.advanceTimersByTimeAsync(SLOW_DROP_DELAY_MS - 1)
    expect(settled).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)

    expect((await seen).error).toEqual(new TypeError("Network request failed"))
    expect(reached).toHaveBeenCalled()
  })

  it("passes the backend's own failure through", async () => {
    setSendFaultMode(SendFaultMode.DropAnswer)
    const backend = new ApolloLink(
      () =>
        new Observable<FetchResult>((observer) => {
          observer.error(new Error("backend down"))
        }),
    )

    const error = await new Promise((resolve) => {
      execute(
        ApolloLink.from([faultLink(), backend]),
        operation("intraLedgerPaymentSend", "mutation"),
      ).subscribe({ error: resolve })
    })

    expect(error).toEqual(new Error("backend down"))
  })

  it("lets a send go when only the history is down", async () => {
    setSendFaultMode(SendFaultMode.HistoryDown)

    expect(await run("intraLedgerPaymentSend").seen).toEqual({ result: ANSWER })
  })

  it.each([
    "sendAttemptByPaymentHash",
    "sendAttemptsToAddress",
    "sendAttemptsFromWallet",
  ])("fails the look %s while the history is down", async (name) => {
    setSendFaultMode(SendFaultMode.HistoryDown)

    const { seen, reached } = run(name, "query")

    expect((await seen).error).toEqual(new TypeError("Network request failed"))
    expect(reached).not.toHaveBeenCalled()
  })

  it("leaves every other operation alone, whatever the switch says", async () => {
    setSendFaultMode(SendFaultMode.FailBeforeSend)

    expect(await run("homeAuthed", "query").seen).toEqual({ result: ANSWER })
  })

  it("stops holding an answer once nobody waits for it", () => {
    jest.useFakeTimers()
    setSendFaultMode(SendFaultMode.SlowThenDrop)
    const backend = new ApolloLink(
      () =>
        new Observable<FetchResult>((observer) => {
          observer.next(ANSWER)
          observer.complete()
        }),
    )
    const error = jest.fn()

    const subscription = execute(
      ApolloLink.from([faultLink(), backend]),
      operation("intraLedgerPaymentSend", "mutation"),
    ).subscribe({ error })
    subscription.unsubscribe()
    jest.advanceTimersByTime(SLOW_DROP_DELAY_MS)

    expect(error).not.toHaveBeenCalled()
  })
})

describe("isSendFaultInjectionAvailable", () => {
  afterEach(() => {
    globals.__DEV__ = true
  })

  it("is available to a dev build talking to staging", () => {
    expect(isSendFaultInjectionAvailable("Staging")).toBe(true)
  })

  it.each(["Main", "Local", "Custom"])("is never available against %s", (instanceId) => {
    expect(isSendFaultInjectionAvailable(instanceId)).toBe(false)
  })

  it("is never available to a release build", () => {
    globals.__DEV__ = false

    expect(isSendFaultInjectionAvailable("Staging")).toBe(false)
  })
})

describe("sendFaultInjectionLinksFor", () => {
  afterEach(() => {
    globals.__DEV__ = true
  })

  it("gives a dev build's client for staging the fault link", () => {
    expect(sendFaultInjectionLinksFor("Staging")).toHaveLength(1)
  })

  it("gives any other client none", () => {
    expect(sendFaultInjectionLinksFor("Main")).toEqual([])
    globals.__DEV__ = false
    expect(sendFaultInjectionLinksFor("Staging")).toEqual([])
  })
})
