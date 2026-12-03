import { loadJsonOrThrow, removeOrThrow, saveJson } from "@app/utils/storage"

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
  /** blink-card answered with the withdrawal and left it in review: it exists under this
   *  key and amount, so asking again only reads where it stands. */
  isReceived: boolean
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
  typeof value.walletId === "string"

const isWithdrawalAttempt = (value: unknown): value is CardWithdrawalAttempt =>
  isRecord(value) &&
  typeof value.idempotencyKey === "string" &&
  typeof value.amountSats === "number" &&
  typeof value.isReceived === "boolean"

/**
 * The member's move into the Card Balance still without an answer, or null. Time never
 * makes one lapse: only its outcome forgets it. A read that fails throws: it is no answer,
 * and taking it for "nothing kept" could pay a second deposit for the same move.
 */
export const loadCardTopUpAttempt = async (
  accountId: string,
): Promise<CardTopUpAttempt | null> => {
  const stored: unknown = await loadJsonOrThrow(keyFor("topUp", accountId))
  return isTopUpAttempt(stored) ? stored : null
}

/** The member's move out of the Card Balance still without an answer, or null. As for a
 *  top-up, only its outcome forgets it, and a read that fails throws. */
export const loadCardWithdrawalAttempt = async (
  accountId: string,
): Promise<CardWithdrawalAttempt | null> => {
  const stored: unknown = await loadJsonOrThrow(keyFor("withdrawal", accountId))
  return isWithdrawalAttempt(stored) ? stored : null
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
