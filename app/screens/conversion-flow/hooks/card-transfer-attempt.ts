import { recordAppError } from "@app/utils/error-reporting"
import { readString, removeOrThrow, saveJson } from "@app/utils/storage"

/**
 * A move into the Card Balance without a clear answer yet: blink-card's deposit for it,
 * kept from before its invoice is paid until where it stands is known, however long that
 * takes. Paying that same invoice again is safe, since it can only be paid once.
 */
export type CardTopUpAttempt = {
  intentId: string
  destination: string
  amountSats: number
  expiresAt: string
  /** The wallet that pays the invoice, whose own record tells whether the payment left. */
  walletId: string
  /** When its invoice last went out to be paid (ms, this phone's clock). */
  sentAtMs: number
}

/**
 * A move out of the Card Balance without a clear answer yet, under the key it went out
 * with, kept until blink-card answers for it. blink-card keeps one withdrawal per key, and
 * the key only ever goes out with this amount: asking again returns that withdrawal and
 * moves nothing.
 */
export type CardWithdrawalAttempt = {
  idempotencyKey: string
  amountSats: number
  /** When it last went out under its key (ms, this phone's clock). */
  sentAtMs: number
}

type AttemptKind = "topUp" | "withdrawal"

/** A move kept on the phone that no longer reads as one. What it was may still move, so
 *  it isn't taken for nothing kept. */
export class UnreadableCardMoveError extends Error {
  constructor(kind: AttemptKind) {
    super(`Card ${kind} attempt kept unreadable`)
    this.name = "UnreadableCardMoveError"
  }
}

const keyFor = (kind: AttemptKind, ownerId: string) =>
  `cardTransferAttempt:${kind}:${ownerId}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const topUpOf = (value: unknown): CardTopUpAttempt | null => {
  if (!isRecord(value)) return null
  const { intentId, destination, amountSats, expiresAt, walletId, sentAtMs } = value
  const isTopUp =
    typeof intentId === "string" &&
    typeof destination === "string" &&
    typeof amountSats === "number" &&
    typeof expiresAt === "string" &&
    typeof walletId === "string" &&
    typeof sentAtMs === "number"
  if (!isTopUp) return null
  return { intentId, destination, amountSats, expiresAt, walletId, sentAtMs }
}

const withdrawalOf = (value: unknown): CardWithdrawalAttempt | null => {
  if (!isRecord(value)) return null
  const { idempotencyKey, amountSats, sentAtMs } = value
  const isWithdrawal =
    typeof idempotencyKey === "string" &&
    typeof amountSats === "number" &&
    typeof sentAtMs === "number"
  if (!isWithdrawal) return null
  return { idempotencyKey, amountSats, sentAtMs }
}

/** A kept record as JSON, or undefined when it doesn't parse. */
const parsed = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/**
 * What's kept for a move, read as one, or null. A record kept but not readable as a move,
 * whether it doesn't parse or doesn't hold one, is reported and throws
 * `UnreadableCardMoveError`: the move it was may still be credited, so the member is
 * asked before a new one replaces it. A read that fails throws its error.
 */
const loadAttempt = async <T>(
  kind: AttemptKind,
  ownerId: string,
  read: (value: unknown) => T | null,
): Promise<T | null> => {
  const stored = await readString(keyFor(kind, ownerId))
  if (stored.status === "failed") throw stored.err
  if (stored.status === "absent") return null
  const attempt = read(parsed(stored.value))
  if (attempt) return attempt
  const unreadable = new UnreadableCardMoveError(kind)
  recordAppError(unreadable)
  throw unreadable
}

/**
 * The member's move into the Card Balance still without an answer, or null. Time never
 * makes one lapse: only its outcome forgets it. A read that fails throws: it is no answer,
 * and taking it for "nothing kept" could pay a second deposit for the same move.
 */
export const loadCardTopUpAttempt = (ownerId: string): Promise<CardTopUpAttempt | null> =>
  loadAttempt("topUp", ownerId, topUpOf)

/** The member's move out of the Card Balance still without an answer, or null. As for a
 *  top-up, only its outcome forgets it, and a read that fails throws. */
export const loadCardWithdrawalAttempt = (
  ownerId: string,
): Promise<CardWithdrawalAttempt | null> =>
  loadAttempt("withdrawal", ownerId, withdrawalOf)

/** Keeps a move before it goes out. A write that fails throws, so the move doesn't go out
 *  unkept. */
export const saveCardTopUpAttempt = (
  ownerId: string,
  attempt: CardTopUpAttempt,
): Promise<void> => saveJson(keyFor("topUp", ownerId), attempt)

export const saveCardWithdrawalAttempt = (
  ownerId: string,
  attempt: CardWithdrawalAttempt,
): Promise<void> => saveJson(keyFor("withdrawal", ownerId), attempt)

/** Forgets a move once its outcome is known. A removal that fails throws. */
export const forgetCardTopUpAttempt = (ownerId: string): Promise<void> =>
  removeOrThrow(keyFor("topUp", ownerId))

export const forgetCardWithdrawalAttempt = (ownerId: string): Promise<void> =>
  removeOrThrow(keyFor("withdrawal", ownerId))
