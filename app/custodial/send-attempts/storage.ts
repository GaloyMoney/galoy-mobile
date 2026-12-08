import type { SendAttemptRequest } from "@app/types/send-attempt"
import { reportError } from "@app/utils/error-logging"
import { loadJsonOrThrow, removeOrThrow, saveJson } from "@app/utils/storage"

/** What finds an attempt's payment in the wallet's history, as stored: an invoice by its
 *  payment hash, a bitcoin address, or a Blink user by their wallet and username. */
export type AttemptFinder =
  | { kind: "paymentHash"; paymentHash: string }
  | { kind: "address"; address: string }
  | { kind: "user"; recipientWalletId: string; username: string }

/**
 * A custodial send that went out and has no answer yet, or got none it could trust: what
 * finds its payment, the wallet it left from and what it was asked for, the key it went
 * out under, and the times that bound the look for it.
 */
export type CustodialSendAttempt = {
  idempotencyKey: string
  finder: AttemptFinder
  sendingWalletId: string
  request: SendAttemptRequest
  /** When it first went out under its key, by this phone's clock (ms): a retry under the
   *  same key is let through while the backend still refuses a duplicate of it. */
  firstSentAtMs: number
  /** When it last went out (ms, this phone's clock): what the wait before it can be ruled
   *  out counts from, and what it lapses by. */
  lastSentAtMs: number
  /** The earliest the server can have stamped its payment (unix seconds, server clock). */
  lookBackFromSec: number
  /** The account's transactions known as it first went out: none of them is its payment. */
  knownTransactionIds: ReadonlyArray<string>
}

/**
 * How long an attempt outlives the app, from when it last went out: past the longest a
 * Lightning payment can stay pending, as the self-custodial attempts do. Not for good: an
 * attempt the history can never answer would hold its destination forever.
 */
export const SEND_ATTEMPTS_TTL_MS = 14 * 24 * 60 * 60 * 1000

const keyFor = (accountId: string) => `custodialSendAttempts:${accountId}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const isString = (value: unknown): value is string => typeof value === "string"

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value)

const isFinder = (value: unknown): value is AttemptFinder => {
  if (!isRecord(value)) return false
  switch (value.kind) {
    case "paymentHash":
      return isString(value.paymentHash)
    case "address":
      return isString(value.address)
    case "user":
      return isString(value.recipientWalletId) && isString(value.username)
    default:
      return false
  }
}

const isRequest = (value: unknown): value is SendAttemptRequest =>
  isRecord(value) && isString(value.entered) && isString(value.settlement)

const isAttempt = (value: unknown): value is CustodialSendAttempt => {
  if (!isRecord(value)) return false
  const hasTimes =
    isNumber(value.firstSentAtMs) &&
    isNumber(value.lastSentAtMs) &&
    isNumber(value.lookBackFromSec)
  const hasKnownIds =
    Array.isArray(value.knownTransactionIds) && value.knownTransactionIds.every(isString)
  const hasSend =
    isString(value.idempotencyKey) &&
    isString(value.sendingWalletId) &&
    isFinder(value.finder) &&
    isRequest(value.request)
  return hasTimes && hasKnownIds && hasSend
}

const isFresh = (attempt: CustodialSendAttempt, nowMs: number): boolean =>
  nowMs - attempt.lastSentAtMs < SEND_ATTEMPTS_TTL_MS

/**
 * The attempts an account left when the app last ran, by destination: each that reads as
 * one and is not past its time. A malformed or stale one is dropped without the others.
 * A read that fails is reported and thrown: it is no answer, and a caller that took it for
 * "nothing stored" would write over what an earlier launch kept.
 */
export const loadSendAttempts = async (
  accountId: string,
  nowMs: number = Date.now(),
): Promise<Map<string, CustodialSendAttempt>> => {
  try {
    const parsed: unknown = await loadJsonOrThrow(keyFor(accountId))
    if (!isRecord(parsed)) return new Map()
    const kept = Object.entries(parsed).filter(
      (entry): entry is [string, CustodialSendAttempt] =>
        isAttempt(entry[1]) && isFresh(entry[1], nowMs),
    )
    return new Map(kept)
  } catch (err) {
    reportError("Custodial send attempts load", err)
    throw err
  }
}

/**
 * Keeps an account's attempts for the next time the app runs. A write that fails is
 * reported and thrown: what it did not keep, the next launch does not know.
 */
export const saveSendAttempts = async (
  accountId: string,
  attempts: ReadonlyMap<string, CustodialSendAttempt>,
): Promise<void> => {
  try {
    if (attempts.size === 0) {
      await removeOrThrow(keyFor(accountId))
      return
    }
    await saveJson(keyFor(accountId), Object.fromEntries(attempts))
  } catch (err) {
    reportError("Custodial send attempts save", err)
    throw err
  }
}
