import { loadJsonOrThrow, removeOrThrow, saveJson } from "@app/utils/storage"

/**
 * How long a move whose answer was lost is kept from its start: long enough for a retry
 * after a lost answer or a restart, short enough that a move made days later isn't read
 * as a retry of it.
 */
export const CARD_TRANSFER_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000

/**
 * A move into the Card Balance without a clear answer yet: blink-card's deposit for it,
 * kept from before its invoice is paid. Paying that same invoice again is safe, since it
 * can only be paid once, and blink-card tells whether it was paid by the deposit's id.
 */
export type CardTopUpAttempt = {
  intentId: string
  destination: string
  amountSats: number
  expiresAt: string
  recordedAtMs: number
}

/**
 * A move out of the Card Balance without a clear answer yet, under the key it went out
 * with. blink-card keeps one withdrawal per key: the same key and amount again returns
 * that withdrawal and moves nothing, and the same key for another amount is refused.
 */
export type CardWithdrawalAttempt = {
  idempotencyKey: string
  amountSats: number
  /** blink-card answered with the withdrawal and left it in review: it exists under this
   *  key and amount, so asking again only reads where it stands. */
  isReceived: boolean
  recordedAtMs: number
}

type AttemptKind = "topUp" | "withdrawal"

const keyFor = (kind: AttemptKind, accountId: string) =>
  `cardTransferAttempt:${kind}:${accountId}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const isTopUpAttempt = (value: unknown): value is CardTopUpAttempt =>
  isRecord(value) &&
  typeof value.intentId === "string" &&
  typeof value.destination === "string" &&
  typeof value.amountSats === "number" &&
  typeof value.expiresAt === "string" &&
  typeof value.recordedAtMs === "number"

const isWithdrawalAttempt = (value: unknown): value is CardWithdrawalAttempt =>
  isRecord(value) &&
  typeof value.idempotencyKey === "string" &&
  typeof value.amountSats === "number" &&
  typeof value.isReceived === "boolean" &&
  typeof value.recordedAtMs === "number"

const isFresh = (recordedAtMs: number, nowMs: number): boolean =>
  nowMs - recordedAtMs < CARD_TRANSFER_ATTEMPT_TTL_MS

/**
 * The member's move into the Card Balance still without an answer, or null. A read that
 * fails throws: it is no answer, and taking it for "nothing kept" could pay a second
 * deposit for the same move.
 */
export const loadCardTopUpAttempt = async (
  accountId: string,
  nowMs: number = Date.now(),
): Promise<CardTopUpAttempt | null> => {
  const stored: unknown = await loadJsonOrThrow(keyFor("topUp", accountId))
  const isKept = isTopUpAttempt(stored) && isFresh(stored.recordedAtMs, nowMs)
  return isKept ? stored : null
}

/**
 * The member's move out of the Card Balance still without an answer, or null. One left
 * in review is kept however old, since asking for it again only reads where it stands. A
 * read that fails throws, as for a top-up.
 */
export const loadCardWithdrawalAttempt = async (
  accountId: string,
  nowMs: number = Date.now(),
): Promise<CardWithdrawalAttempt | null> => {
  const stored: unknown = await loadJsonOrThrow(keyFor("withdrawal", accountId))
  if (!isWithdrawalAttempt(stored)) return null
  const isKept = stored.isReceived || isFresh(stored.recordedAtMs, nowMs)
  return isKept ? stored : null
}

/** Keeps a move before it goes out. A write that fails throws, so the move doesn't go out
 *  unkept. */
export const saveCardTopUpAttempt = (
  accountId: string,
  attempt: CardTopUpAttempt,
): Promise<void> => saveJson(keyFor("topUp", accountId), attempt)

export const saveCardWithdrawalAttempt = (
  accountId: string,
  attempt: CardWithdrawalAttempt,
): Promise<void> => saveJson(keyFor("withdrawal", accountId), attempt)

/** Forgets a move once its outcome is known. A removal that fails throws. */
export const forgetCardTopUpAttempt = (accountId: string): Promise<void> =>
  removeOrThrow(keyFor("topUp", accountId))

export const forgetCardWithdrawalAttempt = (accountId: string): Promise<void> =>
  removeOrThrow(keyFor("withdrawal", accountId))
