import { CardCollateralWithdrawalStatus } from "@app/graphql/generated"

import { CardMoveOutcome } from "./card-move"
import { CardWithdrawalAttempt } from "./card-transfer-attempt"
import { CardMoveAcknowledgement } from "./use-card-move-confirmation"

/**
 * How long after a move last went out the same amount again is a retry of it, which sends
 * its key again. A retry follows the error it answers within minutes, from the screen or
 * after a relaunch; past this, the same amount is a new move made on purpose, as the
 * app's custodial sends hold a landed payment in front of the next one for as long. The
 * kept move is then asked for first.
 */
export const CARD_WITHDRAWAL_RETRY_MS = 50 * 60 * 1000

/** The member's move out of the Card Balance kept on the phone, from before it goes out
 *  until blink-card has finished it and the member saw how it ended. */
export type WithdrawalState = { current: CardWithdrawalAttempt | null }

/** What a transition reads besides the state: the amount swiped, what the member
 *  confirmed for it, and the phone's clock. */
export type WithdrawalContext = {
  amountSats: number
  acknowledgement?: CardMoveAcknowledgement
  nowMs: number
}

/** blink-card's refusals by their code. Each is final for the key it went out with: the
 *  same key gets it again, so the move isn't kept for a retry. */
export const WithdrawalRefusal = {
  InsufficientBalance: "INSUFFICIENT_CARD_BALANCE",
  Refused: "CARD_WITHDRAWAL_REFUSED",
  /** Withdrawals are switched off. blink-card looks the key up first and returns the
   *  withdrawal it already made under it, so this answer means it has none. */
  Disabled: "CARD_WITHDRAWALS_DISABLED",
} as const
const FINAL_REFUSALS: readonly string[] = Object.values(WithdrawalRefusal)

/** How blink-card answered a withdrawal: its status, a refusal by its code, an answer
 *  without a withdrawal, or none at all (lost, or given up at the move's deadline). */
export type WithdrawalAnswer =
  | { kind: "status"; status: CardCollateralWithdrawalStatus }
  | { kind: "refusal"; code: string; message: string }
  | { kind: "empty" }
  | { kind: "noAnswer"; isGivenUpAfterSent: boolean; failure?: string }

/** Why the kept move is asked for: it's the move swiped, sent again as a retry, or an
 *  earlier one asked for before a new move goes out. */
export type WithdrawalPhase = "new" | "retry" | "settle"

/** blink-card's answer, and why the move was asked for. */
export type WithdrawalReply = { answer: WithdrawalAnswer; phase: WithdrawalPhase }

/** What the member is told when a move stops. */
export type WithdrawalMessage =
  | { kind: "arrived" }
  | { kind: "pending" }
  | { kind: "inReview" }
  | { kind: "refusal"; code: string; message: string }
  | { kind: "error" }
  | { kind: "failure"; text: string }

/** What the move does next. `sendNew` goes out under a key minted for it. */
export type WithdrawalStep =
  | { kind: "sendNew" }
  | { kind: "send"; attempt: CardWithdrawalAttempt; phase: WithdrawalPhase }
  | { kind: "ask"; acknowledgement: CardMoveAcknowledgement }
  | { kind: "tell"; message: WithdrawalMessage }
  | { kind: "succeed"; outcome: CardMoveOutcome }

export type WithdrawalTransition = { state: WithdrawalState; step: WithdrawalStep }

const EMPTY: WithdrawalState = { current: null }

/**
 * The gap since a move last went out, read from both sides: a clock set back after the
 * send gives a negative gap, which would otherwise read as just sent for as long as the
 * clock takes to catch up.
 */
const msSince = (sentAtMs: number, nowMs: number) => Math.abs(nowMs - sentAtMs)

const tell = (
  state: WithdrawalState,
  message: WithdrawalMessage,
): WithdrawalTransition => ({
  state,
  step: { kind: "tell", message },
})

/**
 * A swipe on the confirmation: what the kept move leaves it to do.
 * - Answered but its outcome never seen: shown now, and nothing more moves. A finished
 *   one is then forgotten.
 * - On its way and seen: asked for again, before a new move goes out.
 * - Without an answer: the same amount soon after is a retry and sends its key again;
 *   any other move asks for it first.
 * - Nothing kept: a new move goes out.
 */
export const onSwipe = (
  state: WithdrawalState,
  ctx: WithdrawalContext,
): WithdrawalTransition => {
  const { current } = state
  if (!current) return { state, step: { kind: "sendNew" } }
  const isUnseenOutcome = Boolean(current.answeredAs && !current.isOutcomeShown)
  if (isUnseenOutcome) {
    const isDone = current.answeredAs === CardMoveOutcome.Done
    if (isDone) return tell(EMPTY, { kind: "arrived" })
    return tell({ current: { ...current, isOutcomeShown: true } }, { kind: "pending" })
  }
  if (current.answeredAs === CardMoveOutcome.Done) return onSwipe(EMPTY, ctx)
  if (current.answeredAs) {
    return { state, step: { kind: "send", attempt: current, phase: "settle" } }
  }
  const isRecent = msSince(current.sentAtMs, ctx.nowMs) < CARD_WITHDRAWAL_RETRY_MS
  const isRetry = isRecent && current.amountSats === ctx.amountSats
  if (isRetry) {
    const resent = { ...current, sentAtMs: ctx.nowMs }
    return {
      state: { current: resent },
      step: { kind: "send", attempt: resent, phase: "retry" },
    }
  }
  return { state, step: { kind: "send", attempt: current, phase: "settle" } }
}

/** A kept record that can't be read: what it was may still move, so only the member's
 *  go-ahead for it lets a new move replace it. */
export const onKeptUnreadable = (ctx: WithdrawalContext): WithdrawalTransition => {
  if (ctx.acknowledgement?.kind === "unreadable") return onSwipe(EMPTY, ctx)
  return { state: EMPTY, step: { kind: "ask", acknowledgement: { kind: "unreadable" } } }
}

/** A new move minted for the swipe: kept before it goes out. */
export const onMinted = (attempt: CardWithdrawalAttempt): WithdrawalTransition => ({
  state: { current: attempt },
  step: { kind: "send", attempt, phase: "new" },
})

const isFinalRefusal = (answer: WithdrawalAnswer) =>
  (answer.kind === "status" &&
    answer.status === CardCollateralWithdrawalStatus.Refused) ||
  (answer.kind === "refusal" && FINAL_REFUSALS.includes(answer.code))

/**
 * How blink-card answered the move swiped, or its retry.
 * - Completed or on its way: the move ends as such, kept until its outcome is seen.
 * - In review: support settles it outside blink-card, so the member is told and it's
 *   forgotten.
 * - Refused for good: nothing moved, so it's forgotten.
 * - Another refusal, an answer without a withdrawal, or none: it stays kept, and the next
 *   try sends its key again.
 */
const onSentAnswer = (
  state: WithdrawalState,
  answer: WithdrawalAnswer,
): WithdrawalTransition => {
  const { current } = state
  if (isFinalRefusal(answer)) {
    return tell(EMPTY, refusalOf(answer))
  }
  if (
    answer.kind === "status" &&
    answer.status === CardCollateralWithdrawalStatus.InReview
  ) {
    return tell(EMPTY, { kind: "inReview" })
  }
  if (answer.kind === "status" && current) {
    const isDone = answer.status === CardCollateralWithdrawalStatus.Completed
    const outcome = isDone ? CardMoveOutcome.Done : CardMoveOutcome.OnItsWay
    const answered = { ...current, answeredAs: outcome, isOutcomeShown: false }
    return { state: { current: answered }, step: { kind: "succeed", outcome } }
  }
  return tell(state, noOutcomeMessage(answer))
}

/**
 * How blink-card answered the kept move, asked for before a new one goes out.
 * - Refused for good: nothing moved, so it's forgotten and the new move goes out.
 * - In review: the member is told and it's forgotten; nothing more moves.
 * - Still being finished: it stays kept, and the member tries again later.
 * - Completed: forgotten. Seen as on its way, the new move goes out; never told, the
 *   member is told it went through, and nothing more moves.
 * - Anything else: it stays kept, and nothing more moves.
 */
const onSettleAnswer = (
  state: WithdrawalState,
  answer: WithdrawalAnswer,
  ctx: WithdrawalContext,
): WithdrawalTransition => {
  const { current } = state
  if (!current || isFinalRefusal(answer)) return onSwipe(EMPTY, ctx)
  /** Any other refusal of a kept move reads as an error: it isn't the move swiped. */
  if (answer.kind === "refusal") return tell(state, { kind: "error" })
  if (answer.kind !== "status") return tell(state, noOutcomeMessage(answer))
  if (answer.status === CardCollateralWithdrawalStatus.InReview) {
    return tell(EMPTY, { kind: "inReview" })
  }
  if (answer.status === CardCollateralWithdrawalStatus.Completed) {
    const wasSeen = Boolean(current.answeredAs && current.isOutcomeShown)
    if (wasSeen) return onSwipe(EMPTY, ctx)
    return tell(EMPTY, { kind: "arrived" })
  }
  const onItsWay = {
    ...current,
    answeredAs: CardMoveOutcome.OnItsWay,
    isOutcomeShown: true,
  }
  return tell({ current: onItsWay }, { kind: "pending" })
}

/** How blink-card answered a move it was asked for. */
export const onAnswer = (
  state: WithdrawalState,
  { answer, phase }: WithdrawalReply,
  ctx: WithdrawalContext,
): WithdrawalTransition =>
  phase === "settle" ? onSettleAnswer(state, answer, ctx) : onSentAnswer(state, answer)

const refusalOf = (answer: WithdrawalAnswer): WithdrawalMessage => {
  if (answer.kind === "refusal") {
    return { kind: "refusal", code: answer.code, message: answer.message }
  }
  return { kind: "refusal", code: WithdrawalRefusal.Refused, message: "" }
}

/** What the member is told for an answer that settles nothing. */
const noOutcomeMessage = (answer: WithdrawalAnswer): WithdrawalMessage => {
  if (answer.kind === "refusal") {
    return { kind: "refusal", code: answer.code, message: answer.message }
  }
  if (answer.kind === "noAnswer" && answer.isGivenUpAfterSent) return { kind: "pending" }
  if (answer.kind === "noAnswer" && answer.failure) {
    return { kind: "failure", text: answer.failure }
  }
  return { kind: "error" }
}

/** The member saw how the move under this key ended: a finished one is forgotten, one
 *  still on its way stays kept until blink-card finishes it. A move kept since is another
 *  one, and stays as it is. */
export const onOutcomeShown = (
  state: WithdrawalState,
  idempotencyKey: string,
): WithdrawalState => {
  const { current } = state
  const isThatMove = current?.idempotencyKey === idempotencyKey
  if (!current?.answeredAs || !isThatMove) return state
  if (current.answeredAs === CardMoveOutcome.Done) return EMPTY
  return { current: { ...current, isOutcomeShown: true } }
}
