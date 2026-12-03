import { Network } from "@app/graphql/generated"
import {
  FoundPayment,
  GuardedSend,
  GuardSendParams,
  SendAnswer,
  SendAttempt,
  SendAttemptGuard,
  SendAttemptReconciler,
  SendAttemptRequest,
  SendAttemptTarget,
} from "@app/types/send-attempt"
import { destinationKeyOf } from "@app/utils/send-destination-key"
import {
  getHashFromInvoice,
  Network as NetworkLibGaloy,
} from "@blinkbitcoin/blink-client"

import type { LedgerLookup } from "./ledger-lookup"
import type { AttemptFinder, CustodialSendAttempt } from "./storage"
import type { SendAttemptStore } from "./store"
import type { DestinationTurns } from "./turns"

/**
 * How long after an attempt last went out its payment can still be missing from the
 * history while it lands. The backend holds a payment up to about a minute for the
 * account's lock, then up to 45 seconds for the payment itself; an attempt still missing
 * three minutes on never reached it.
 */
export const RULE_OUT_AFTER_MS = 3 * 60 * 1000

/**
 * The backend refuses a second request under a key for an hour, answering it with a 409,
 * so within it a retry under the attempt's own key needs no look first: a duplicate is
 * refused, and the 409 is looked into. Shorter than the hour, so a retry never goes out
 * under a key the backend has already forgotten.
 */
export const RETRY_UNDER_KEY_WINDOW_MS = 50 * 60 * 1000

/**
 * How long after its latest try a lost send whose payment landed stays held, even once
 * Home shows the history. Its sender may not have noticed the payment and still be
 * retrying it, from the send screens or after a relaunch, which opens on Home. Past it, a
 * send of the same amount to the destination is a new one made on purpose, and goes out.
 */
export const HELD_AFTER_LANDING_MS = 50 * 60 * 1000

/** How far before the server's clock reading an attempt's payment can be stamped: the
 *  reading carries the latency of the response it came with, and a one-second resolution. */
export const LOOK_BACK_MARGIN_SEC = 120

/** How far back the look reaches when neither the server's clock nor a known
 *  transaction says when the attempt was made: wide, since the phone's clock can be off. */
export const LOOK_BACK_WITHOUT_CLOCK_SEC = 24 * 60 * 60

/** A 409 races the request it repeats, so its payment may take a moment to show: looked
 *  for this many times, this far apart. */
export const CONFLICT_LOOKS = 3
export const CONFLICT_LOOK_DELAY_MS = 2000

/** The account's transactions as the app already holds them, with the newest one's time
 *  (unix seconds, server clock). */
export type KnownTransactions = {
  ids: ReadonlyArray<string>
  newestCreatedAtSec?: number
}

export type GuardDeps = {
  accountId: () => Promise<string | undefined>
  network: () => Promise<Network | undefined>
  knownTransactions: () => KnownTransactions
  lookUp: (attempt: CustodialSendAttempt) => Promise<LedgerLookup>
  storeFor: (accountId: string) => SendAttemptStore
  serverNowMs: () => number | undefined
  nowMs: () => number
  wait: (ms: number) => Promise<void>
  isIdempotencyConflict: (err: unknown) => boolean
  turns: DestinationTurns
}

/** What reconciling the stored attempts with the history reads and writes through. */
export type ReconcileDeps = Pick<
  GuardDeps,
  "accountId" | "lookUp" | "storeFor" | "nowMs" | "turns"
>

const NOT_STARTED = { kind: "notStarted" } as const
const MAY_STILL_LAND = { kind: "mayStillLand" } as const
const HISTORY_UNREADABLE = { kind: "historyUnreadable" } as const
const RULED_OUT = { kind: "ruledOut" } as const

type Refusal = Exclude<GuardedSend<never>, { kind: "sent" }>

/**
 * What the history says of an earlier attempt: its payment, its absence once it can no
 * longer land, or no answer yet, because it may still land or the history can't be read.
 */
type EarlierOutcome =
  | { kind: "paid"; payment: FoundPayment }
  | typeof RULED_OUT
  | typeof MAY_STILL_LAND
  | typeof HISTORY_UNREADABLE

/** Where an attempt is held: what it is read and taken back through, and its destination. */
type AttemptPlace<D> = { deps: D; store: SendAttemptStore; destination: string }

/** One send's place: what it reads and writes through, and the destination it goes to. */
type SendPlace = AttemptPlace<GuardDeps>

/** What a reconcile takes its turn under, so one asked for again while another is queued
 *  or running at the destination joins it. Never an idempotency key, which is a UUID. */
const RECONCILE_TURN = "reconcile"

/** Sends to, and reconciling of, one account's destination take turns under this key. */
const turnKeyOf = (accountId: string, destination: string): string =>
  `${accountId}\n${destination}`

/** An invoice's payment hash, or undefined when it does not decode for the network. */
export const paymentHashOf = (
  paymentRequest: string,
  network: Network,
): string | undefined => {
  try {
    return getHashFromInvoice(paymentRequest, network as NetworkLibGaloy)
  } catch {
    return undefined
  }
}

/**
 * Where an attempt is kept: a Blink user by their username, which the backend matches in
 * any case, so a Lightning address of theirs is the same destination; anything else as
 * the stores of lost sends know it.
 */
const destinationOf = ({ target, destination }: SendAttempt): string => {
  if (target.kind === "user") return `user:${target.username.toLowerCase()}`
  return `to:${destinationKeyOf(destination)}`
}

const finderOf = async (
  target: SendAttemptTarget,
  network: () => Promise<Network | undefined>,
): Promise<AttemptFinder | undefined> => {
  switch (target.kind) {
    case "invoice": {
      const knownNetwork = await network()
      if (!knownNetwork) return undefined
      const paymentHash = paymentHashOf(target.paymentRequest, knownNetwork)
      if (!paymentHash) return undefined
      return { kind: "paymentHash", paymentHash }
    }
    case "address":
      return { kind: "address", address: target.address }
    case "user":
      return {
        kind: "user",
        recipientWalletId: target.recipientWalletId,
        username: target.username,
      }
  }
}

/**
 * The earliest the server can stamp a payment made now: its own clock as the latest
 * response read it, less the reading's margin; failing that, the newest transaction the
 * account already holds, which a new payment cannot predate; failing both, a day back on
 * the phone's clock.
 */
const lookBackFromSec = (
  serverNowMs: number | undefined,
  newestKnownSec: number | undefined,
  nowMs: number,
): number => {
  if (serverNowMs !== undefined) {
    return Math.floor(serverNowMs / 1000) - LOOK_BACK_MARGIN_SEC
  }
  if (newestKnownSec !== undefined) return newestKnownSec
  return Math.floor(nowMs / 1000) - LOOK_BACK_WITHOUT_CLOCK_SEC
}

/** The same send asked again: for the same amount as entered, or as it leaves the
 *  wallet, so a switch of wallet for the same amount is still the same send. */
const isSameRequest = (earlier: SendAttemptRequest, now: SendAttemptRequest): boolean =>
  earlier.entered === now.entered || earlier.settlement === now.settlement

/**
 * Guards custodial sends so that one whose outcome was lost can never be paid again by
 * another to the same destination, for another amount, from another wallet, or after the
 * app was closed.
 *
 * The key a send goes out under protects a retry of that same payment: the backend refuses
 * a duplicate. A new amount or wallet is a new payment under a new key, so the attempt
 * itself is remembered, by destination, from just before it goes out until its answer
 * comes back. The next send to the destination looks for it first, unless it is a retry
 * under its own key, and goes out only once the attempt is known not to have paid. Sends
 * to one destination take turns, so each reads what the one before it left.
 */
export const guardSendWith =
  (deps: GuardDeps): SendAttemptGuard =>
  async (params) => {
    const accountId = await deps.accountId()
    if (!accountId) return NOT_STARTED
    const destination = destinationOf(params.attempt)
    return deps.turns(
      turnKeyOf(accountId, destination),
      params.attempt.idempotencyKey,
      () => guardTurn(deps, { accountId, destination }, params),
    )
  }

/** One send's turn at its destination: from reading what the send before it left, to
 *  its own answer. */
const guardTurn = async <R>(
  deps: GuardDeps,
  { accountId, destination }: { accountId: string; destination: string },
  { attempt, send, answerOf }: GuardSendParams<R>,
): Promise<GuardedSend<R>> => {
  const store = deps.storeFor(accountId)
  /** Nothing goes out before what an earlier launch kept is read back: one of its
   *  attempts may be this send's, paid already. */
  const isStoredRead = await store.isRead()
  if (!isStoredRead) return NOT_STARTED

  const place: SendPlace = { deps, store, destination }
  const earlier = store.get(destination)
  const retried = retriedAttemptOf(earlier, attempt, deps.nowMs())
  const mustClearEarlier = earlier !== undefined && retried === undefined
  if (mustClearEarlier) {
    const refusal = await clearEarlier(place, earlier, attempt.request)
    if (refusal) return refusal
  }

  const record = retried
    ? { ...retried, lastSentAtMs: deps.nowMs() }
    : await recordOf(deps, attempt)
  if (!record) return NOT_STARTED
  const isStored = await store.writeAhead(destination, record)
  if (!isStored) return NOT_STARTED

  return sendRecorded(place, record, { send, answerOf })
}

/** The earlier attempt this send retries under its own key, while the backend still
 *  refuses a duplicate under it. */
const retriedAttemptOf = (
  earlier: CustodialSendAttempt | undefined,
  attempt: SendAttempt,
  nowMs: number,
): CustodialSendAttempt | undefined => {
  if (!earlier) return undefined
  const isSameKey = earlier.idempotencyKey === attempt.idempotencyKey
  const isKeyRemembered = nowMs - earlier.firstSentAtMs < RETRY_UNDER_KEY_WINDOW_MS
  const isRetry = isSameKey && isKeyRemembered
  return isRetry ? earlier : undefined
}

const outcomeOfEarlier = async (
  deps: Pick<GuardDeps, "lookUp" | "nowMs">,
  earlier: CustodialSendAttempt,
): Promise<EarlierOutcome> => {
  const lookup = await deps.lookUp(earlier)
  if (lookup.status === "unreadable") return HISTORY_UNREADABLE
  if (lookup.status === "found") return { kind: "paid", payment: lookup.payment }
  const isTooRecent = deps.nowMs() - earlier.lastSentAtMs < RULE_OUT_AFTER_MS
  if (isTooRecent) return MAY_STILL_LAND
  return RULED_OUT
}

/**
 * What an earlier attempt to the destination leaves in the way: its payment, found for
 * this request or another, a refusal while it can't be ruled out, or nothing once the
 * history shows it never paid. A history that can't be read is no answer: nothing is
 * sent over it, and the attempt stays to be looked for again.
 */
const clearEarlier = async (
  { deps, store, destination }: SendPlace,
  earlier: CustodialSendAttempt,
  request: SendAttemptRequest,
): Promise<Refusal | undefined> => {
  const outcome = await outcomeOfEarlier(deps, earlier)
  switch (outcome.kind) {
    case "paid": {
      await store.settle(destination, earlier.idempotencyKey)
      const kind = isSameRequest(earlier.request, request)
        ? "foundThisSend"
        : "foundEarlierPayment"
      return { kind, payment: outcome.payment }
    }
    case "ruledOut":
      await store.settle(destination, earlier.idempotencyKey)
      return undefined
    default:
      return outcome
  }
}

const recordOf = async (
  deps: GuardDeps,
  attempt: SendAttempt,
): Promise<CustodialSendAttempt | undefined> => {
  /** An attempt the history could never find is never made. */
  const finder = await finderOf(attempt.target, deps.network)
  if (!finder) return undefined
  const nowMs = deps.nowMs()
  const known = deps.knownTransactions()
  return {
    idempotencyKey: attempt.idempotencyKey,
    finder,
    sendingWalletId: attempt.sendingWalletId,
    request: attempt.request,
    firstSentAtMs: nowMs,
    lastSentAtMs: nowMs,
    lookBackFromSec: lookBackFromSec(deps.serverNowMs(), known.newestCreatedAtSec, nowMs),
    knownTransactionIds: known.ids,
  }
}

/**
 * Sends, with the attempt stored. An answer that settles the outcome either way takes it
 * back; one that doesn't, or a throw, leaves it for the next send to look for. A 409 says
 * a request under the key already reached the backend, so its payment is looked for
 * before the 409 is reported.
 */
const sendRecorded = async <R>(
  { deps, store, destination }: SendPlace,
  record: CustodialSendAttempt,
  { send, answerOf }: Pick<GuardSendParams<R>, "send" | "answerOf">,
): Promise<GuardedSend<R>> => {
  const outcome = await send().then(
    (result) => ({ result }),
    (error: unknown) => ({ error }),
  )
  if ("result" in outcome) {
    const isAnswered = answerOf(outcome.result) !== SendAnswer.Unknown
    if (isAnswered) await store.settle(destination, record.idempotencyKey)
    return { kind: "sent", result: outcome.result }
  }

  const isConflict = deps.isIdempotencyConflict(outcome.error)
  const found = isConflict ? await findAfterConflict(deps, record) : undefined
  if (!found) throw outcome.error
  await store.settle(destination, record.idempotencyKey)
  return { kind: "foundThisSend", payment: found }
}

const findAfterConflict = async (
  deps: GuardDeps,
  record: CustodialSendAttempt,
): Promise<FoundPayment | undefined> => {
  for (let look = 0; look < CONFLICT_LOOKS; look += 1) {
    if (look > 0) await deps.wait(CONFLICT_LOOK_DELAY_MS)
    const lookup = await deps.lookUp(record)
    if (lookup.status === "found") return lookup.payment
  }
  return undefined
}

/**
 * Takes back each stored attempt of the account whose payment landed, once it is past
 * `HELD_AFTER_LANDING_MS`. Left standing, a payment that landed would be taken for a
 * later send of the same amount to the destination, made on purpose, and that send would
 * never go out. A recent one stays, since its sender may still be retrying it; so does
 * one whose payment is missing, ruled out only by the look right before the next send.
 *
 * Meant for when the app shows the sender their history, not for any refresh of it. Each
 * destination is reconciled in its turn, never while a send to it is under way.
 */
export const reconcileWith =
  (deps: ReconcileDeps): SendAttemptReconciler =>
  async () => {
    const accountId = await deps.accountId()
    if (!accountId) return
    const store = deps.storeFor(accountId)
    const isStoredRead = await store.isRead()
    if (!isStoredRead) return
    const reconciles = store
      .destinations()
      .map((destination) =>
        deps.turns(turnKeyOf(accountId, destination), RECONCILE_TURN, () =>
          reconcileTurn({ deps, store, destination }),
        ),
      )
    await Promise.all(reconciles)
  }

const reconcileTurn = async ({
  deps,
  store,
  destination,
}: AttemptPlace<ReconcileDeps>): Promise<void> => {
  const held = store.get(destination)
  if (!held) return
  const isStillHeld = deps.nowMs() - held.lastSentAtMs < HELD_AFTER_LANDING_MS
  if (isStillHeld) return
  const outcome = await outcomeOfEarlier(deps, held)
  if (outcome.kind !== "paid") return
  await store.settle(destination, held.idempotencyKey)
}
