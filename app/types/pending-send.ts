/**
 * A Lightning send that came back pending, as the pending screen follows it: the invoice
 * it paid and the wallet it left from (blink-wip#2223).
 */
export type PendingSendWatch = {
  paymentRequest: string
  sendingWalletId: string
}

/** What one look at the wallet's history says became of a pending send. */
export type PendingSendOutcome =
  | { kind: "settled"; createdAt?: number }
  | { kind: "failed" }
  | { kind: "pending" }

/**
 * Looks once at what became of a pending send. Never throws: a look that fails, or finds
 * nothing of this send, reads as still pending.
 */
export type PendingSendLookup = (watch: PendingSendWatch) => Promise<PendingSendOutcome>
