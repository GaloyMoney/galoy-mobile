/**
 * A send whose outcome was lost (it threw after it was sent, or the app closed while it
 * was in flight) may have paid. Before the next send to the same destination goes out,
 * whatever its amount or wallet, the wallet's history is asked whether it did. What the
 * history is asked by depends on the rail.
 */
export type SendAttemptTarget =
  /** An invoice, found by its payment hash: the invoice the sender scanned, or the one an
   *  LNURL or Lightning address answered with for this amount. */
  | { kind: "invoice"; paymentRequest: string }
  /** A bitcoin address, found among the wallet's sends to it. */
  | { kind: "address"; address: string }
  /** A Blink user, found among the wallet's sends to their wallet or username. */
  | { kind: "user"; recipientWalletId: string; username: string }

/**
 * What the sender asked a send for: as they entered it, and as it leaves the wallet. A
 * payment found for the same request is this send's; one found for another request is an
 * earlier, different send to the destination.
 */
export type SendAttemptRequest = { entered: string; settlement: string }

/** A send as the guard needs it: where it goes, what finds it, from which wallet, for
 *  what, and the idempotency key it goes out under. */
export type SendAttempt = {
  destination: string
  target: SendAttemptTarget
  sendingWalletId: string
  request: SendAttemptRequest
  idempotencyKey: string
}

/** A send found in the wallet's history. */
export type FoundPayment = {
  transactionId: string
  status: "SUCCESS" | "PENDING"
  createdAt?: number
}

/** What a send's own answer says of where its money went: out, nowhere, or unknown. */
export const SendAnswer = {
  WentOut: "wentOut",
  DidNotGoOut: "didNotGoOut",
  Unknown: "unknown",
} as const

export type SendAnswer = (typeof SendAnswer)[keyof typeof SendAnswer]

/**
 * How a guarded send ended:
 * - `sent`: it went out, and its own answer is `result`
 * - `foundThisSend`: an earlier attempt of this same request already paid, so nothing more
 *   went out
 * - `foundEarlierPayment`: an earlier attempt to the destination, for another request,
 *   already paid; nothing went out, and the next send is the sender's own choice
 * - `mayStillLand`: an earlier attempt was made too recently to tell it never went out
 * - `historyUnreadable`: an earlier attempt could not be looked for
 * - `notStarted`: the send could not be made safe (its attempt could not be stored, or
 *   the earlier ones read back), so it did not go out
 */
export type GuardedSend<R> =
  | { kind: "sent"; result: R }
  | { kind: "foundThisSend"; payment: FoundPayment }
  | { kind: "foundEarlierPayment"; payment: FoundPayment }
  | { kind: "mayStillLand" }
  | { kind: "historyUnreadable" }
  | { kind: "notStarted" }

export type GuardSendParams<R> = {
  attempt: SendAttempt
  /** Sends the payment. Called at most once, and only once the destination is clear. */
  send: () => Promise<R>
  /** What the send's own answer says of its outcome. */
  answerOf: (result: R) => SendAnswer
}

/** Runs a send so that one whose outcome was lost can never be paid again by another. */
export type SendAttemptGuard = <R>(params: GuardSendParams<R>) => Promise<GuardedSend<R>>

/**
 * Takes back each remembered attempt whose outcome the wallet's history now shows, so one
 * whose payment landed can never be taken for a later send made on purpose. It never
 * rejects: an attempt it can't look for stays for the next send to look for.
 */
export type SendAttemptReconciler = () => Promise<void>
