import { ApolloLink, FetchResult, NextLink, Observable, Operation } from "@apollo/client"
import { getSendFaultMode, SendFaultMode } from "@app/config/send-fault-injection"

/** The custodial payment mutations, by operation name. */
const PAYMENT_MUTATIONS: ReadonlySet<string> = new Set([
  "intraLedgerPaymentSend",
  "intraLedgerUsdPaymentSend",
  "lnInvoicePaymentSend",
  "lnInvoicePaymentSendAll",
  "lnNoAmountInvoicePaymentSend",
  "lnNoAmountUsdInvoicePaymentSend",
  "onChainPaymentSend",
  "onChainPaymentSendAll",
  "onChainUsdPaymentSend",
  "onChainUsdPaymentSendAsBtcDenominated",
])

/** The looks a send makes for an earlier one, by operation name. */
const SEND_LOOKUPS: ReadonlySet<string> = new Set([
  "sendAttemptByPaymentHash",
  "sendAttemptsToAddress",
  "sendAttemptsFromWallet",
])

/** How long a slow send's answer is held before it is dropped: long enough to close the
 *  app, or leave review and send again, while the send is still in flight. */
export const SLOW_DROP_DELAY_MS = 90_000

/** What a phone that lost its connection sees: fetch's own failure. */
const networkFailure = () => new TypeError("Network request failed")

const failed = (): Observable<FetchResult> =>
  new Observable((observer) => {
    observer.error(networkFailure())
  })

/** Lets the operation reach the backend, drops its answer, and fails `delayMs` later. */
const answerDropped = (
  operation: Operation,
  forward: NextLink,
  delayMs: number,
): Observable<FetchResult> =>
  new Observable((observer) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const subscription = forward(operation).subscribe({
      error: (err) => observer.error(err),
      complete: () => {
        timer = setTimeout(() => observer.error(networkFailure()), delayMs)
      },
    })
    return () => {
      clearTimeout(timer)
      subscription.unsubscribe()
    }
  })

/** Whether the client may carry the link: a dev build talking to staging, only. */
export const isSendFaultInjectionAvailable = (instanceId: string): boolean =>
  __DEV__ && instanceId === "Staging"

/**
 * Breaks custodial sends as the developer screen's switch says (send-fault-injection),
 * passing every other operation through as it is.
 */
const createSendFaultInjectionLink = (): ApolloLink =>
  new ApolloLink((operation, forward) => {
    const mode = getSendFaultMode()
    const isLookup = SEND_LOOKUPS.has(operation.operationName)
    const isLookupFailing = isLookup && mode === SendFaultMode.HistoryDown
    if (isLookupFailing) return failed()
    if (!PAYMENT_MUTATIONS.has(operation.operationName)) return forward(operation)

    switch (mode) {
      case SendFaultMode.FailBeforeSend:
        return failed()
      case SendFaultMode.DropAnswer:
        return answerDropped(operation, forward, 0)
      case SendFaultMode.SlowThenDrop:
        return answerDropped(operation, forward, SLOW_DROP_DELAY_MS)
      default:
        return forward(operation)
    }
  })

/** The links a client for the instance carries to break sends: the fault link for a dev
 *  build talking to staging, and none for any other. */
export const sendFaultInjectionLinksFor = (instanceId: string): ApolloLink[] =>
  isSendFaultInjectionAvailable(instanceId) ? [createSendFaultInjectionLink()] : []
