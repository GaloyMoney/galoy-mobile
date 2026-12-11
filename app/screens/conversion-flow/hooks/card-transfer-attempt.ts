import { recordAppError } from "@app/utils/error-reporting"
import { readString, removeOrThrow, saveJson } from "@app/utils/storage"

import { CardMoveOutcome } from "./card-move"

/**
 * A move into the Card Balance kept on the phone: blink-card's deposit for it, kept from
 * before its invoice is paid until blink-card has credited it, however long that takes.
 * Paying that same invoice again is safe, since it can only be paid once.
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
  /** How the wallet answered paying it: done, or on its way. None while no answer said
   *  it was paid. */
  paidAs?: CardMoveOutcome
  /** Whether the member saw how it ended, on the confirmation it was sent from. */
  isOutcomeShown?: boolean
}

/**
 * A move out of the Card Balance kept on the phone, under the key it went out with, until
 * blink-card has finished it and the member saw how it ended. blink-card keeps one
 * withdrawal per key, and the key only ever goes out with this amount: asking again
 * returns that withdrawal and moves nothing.
 */
export type CardWithdrawalAttempt = {
  idempotencyKey: string
  amountSats: number
  /** When it last went out under its key (ms, this phone's clock). */
  sentAtMs: number
  /** How blink-card answered it: done, or on its way. None while it has no answer. */
  answeredAs?: CardMoveOutcome
  /** Whether the member saw how it ended, on the confirmation it was sent from. */
  isOutcomeShown?: boolean
}

/** What's kept per account: the move into the Card Balance, a deposit blink-card couldn't
 *  credit that support is looking at, and the move out of the Card Balance. */
type AttemptKind = "topUp" | "topUpWithSupport" | "withdrawal"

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

const OUTCOMES: readonly unknown[] = Object.values(CardMoveOutcome)

/** Whether an optional field kept with a move reads as one: absent, or of its kind. */
const isOptionalOutcome = (value: unknown): value is CardMoveOutcome | undefined =>
  value === undefined || OUTCOMES.includes(value)
const isOptionalFlag = (value: unknown): value is boolean | undefined =>
  value === undefined || typeof value === "boolean"

const topUpOf = (value: unknown): CardTopUpAttempt | null => {
  if (!isRecord(value)) return null
  const { intentId, destination, amountSats, expiresAt, walletId, sentAtMs } = value
  const { paidAs, isOutcomeShown } = value
  const isTopUp =
    typeof intentId === "string" &&
    typeof destination === "string" &&
    typeof amountSats === "number" &&
    typeof expiresAt === "string" &&
    typeof walletId === "string" &&
    typeof sentAtMs === "number" &&
    isOptionalOutcome(paidAs) &&
    isOptionalFlag(isOutcomeShown)
  if (!isTopUp) return null
  return {
    intentId,
    destination,
    amountSats,
    expiresAt,
    walletId,
    sentAtMs,
    ...(paidAs === undefined ? {} : { paidAs }),
    ...(isOutcomeShown === undefined ? {} : { isOutcomeShown }),
  }
}

const withdrawalOf = (value: unknown): CardWithdrawalAttempt | null => {
  if (!isRecord(value)) return null
  const { idempotencyKey, amountSats, sentAtMs, answeredAs, isOutcomeShown } = value
  const isWithdrawal =
    typeof idempotencyKey === "string" &&
    typeof amountSats === "number" &&
    typeof sentAtMs === "number" &&
    isOptionalOutcome(answeredAs) &&
    isOptionalFlag(isOutcomeShown)
  if (!isWithdrawal) return null
  return {
    idempotencyKey,
    amountSats,
    sentAtMs,
    ...(answeredAs === undefined ? {} : { answeredAs }),
    ...(isOutcomeShown === undefined ? {} : { isOutcomeShown }),
  }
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
 * The member's move into the Card Balance blink-card hasn't credited yet, or null. Time
 * never makes one lapse: only its outcome forgets it. A read that fails throws: it is no
 * answer, and taking it for "nothing kept" could pay a second deposit for the same move.
 */
export const loadCardTopUpAttempt = (ownerId: string): Promise<CardTopUpAttempt | null> =>
  loadAttempt("topUp", ownerId, topUpOf)

/** The member's deposit blink-card couldn't credit, kept while support may still credit
 *  it, until a deposit the member sent on its go-ahead is paid. A read that fails throws. */
export const loadCardTopUpWithSupport = (
  ownerId: string,
): Promise<CardTopUpAttempt | null> => loadAttempt("topUpWithSupport", ownerId, topUpOf)

/** The member's move out of the Card Balance not yet settled, or null. As for a top-up,
 *  only its outcome forgets it, and a read that fails throws. */
export const loadCardWithdrawalAttempt = (
  ownerId: string,
): Promise<CardWithdrawalAttempt | null> =>
  loadAttempt("withdrawal", ownerId, withdrawalOf)

/** Keeps a move before it goes out, and as it goes on. A write that fails throws, so the
 *  move doesn't go out unkept. */
export const saveCardTopUpAttempt = (
  ownerId: string,
  attempt: CardTopUpAttempt,
): Promise<void> => saveJson(keyFor("topUp", ownerId), attempt)

export const saveCardTopUpWithSupport = (
  ownerId: string,
  attempt: CardTopUpAttempt,
): Promise<void> => saveJson(keyFor("topUpWithSupport", ownerId), attempt)

export const saveCardWithdrawalAttempt = (
  ownerId: string,
  attempt: CardWithdrawalAttempt,
): Promise<void> => saveJson(keyFor("withdrawal", ownerId), attempt)

/** Forgets a move once its outcome is known. A removal that fails throws. */
export const forgetCardTopUpAttempt = (ownerId: string): Promise<void> =>
  removeOrThrow(keyFor("topUp", ownerId))

export const forgetCardTopUpWithSupport = (ownerId: string): Promise<void> =>
  removeOrThrow(keyFor("topUpWithSupport", ownerId))

export const forgetCardWithdrawalAttempt = (ownerId: string): Promise<void> =>
  removeOrThrow(keyFor("withdrawal", ownerId))
