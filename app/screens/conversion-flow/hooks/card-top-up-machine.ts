import { CardCollateralDepositIntentStatus, TxStatus } from "@app/graphql/generated"

import { CardMoveOutcome } from "./card-move"
import { CardTopUpAttempt } from "./card-transfer-attempt"
import { CardMoveAcknowledgement } from "./use-card-move-confirmation"

/**
 * How long after the kept invoice last went out its payment can still be missing from the
 * wallet's record while it lands. The backend holds a payment up to about a minute for
 * the account's lock, then up to 45 seconds for the payment itself, so the app's custodial
 * sends rule one out only three minutes on; a top-up waits as long.
 */
export const CARD_TOP_UP_RULE_OUT_MS = 3 * 60 * 1000

/**
 * What's kept on the phone for the member's top-ups. `current` is the deposit of the move
 * under way, kept from before its invoice is paid until blink-card has credited it.
 * `withSupport` is a deposit blink-card couldn't credit: support may still credit it, so
 * a new deposit goes out only on the member's go-ahead, and it's kept until the deposit
 * sent on that go-ahead is paid.
 */
export type TopUpState = {
  current: CardTopUpAttempt | null
  withSupport: CardTopUpAttempt | null
}

export type TopUpRequest = { walletId: string; amountSats: number }

/** What a transition reads besides the state: the move swiped, what the member confirmed
 *  for it, and the phone's clock. */
export type TopUpContext = {
  request: TopUpRequest
  acknowledgement?: CardMoveAcknowledgement
  nowMs: number
}

/** What the member is told when a move stops without sending. */
export type TopUpMessage =
  | { kind: "arrived" }
  | { kind: "pending" }
  | { kind: "error" }
  | { kind: "failure"; text: string }

/** What the move does next. */
export type TopUpStep =
  | { kind: "create" }
  | { kind: "pay"; attempt: CardTopUpAttempt; isResent: boolean }
  | { kind: "readDeposit"; attempt: CardTopUpAttempt; isAfterAlreadyPaid: boolean }
  | { kind: "readWallet"; attempt: CardTopUpAttempt }
  | { kind: "ask"; acknowledgement: CardMoveAcknowledgement; pendingAmountSats?: number }
  | { kind: "tell"; message: TopUpMessage }
  | { kind: "succeed"; outcome: CardMoveOutcome }

export type TopUpTransition = { state: TopUpState; step: TopUpStep }

/** blink-card's answer about the current deposit, and whether it was read after its
 *  invoice came back already paid. */
export type TopUpDepositRead = {
  status: CardCollateralDepositIntentStatus | undefined
  isAfterAlreadyPaid: boolean
}

/** How the wallet answered paying the current deposit's invoice. */
export type TopUpPaymentAnswer =
  | { kind: "paid"; outcome: CardMoveOutcome }
  | { kind: "alreadyPaid" }
  | { kind: "unpaid"; failure?: string }
  | { kind: "noAnswer"; isGivenUp: boolean; failure?: string }

/**
 * The gap since a deposit's invoice last went out, read from both sides: a clock set back
 * after the send gives a negative gap, which would otherwise read as just sent for as
 * long as the clock takes to catch up.
 */
const msSince = (sentAtMs: number, nowMs: number) => Math.abs(nowMs - sentAtMs)

/** The current deposit known paid. While a deposit is with support, the current one is
 *  the one sent on the member's go-ahead for it, so that go-ahead was used, and the one
 *  with support is let go. */
const knownPaid = (current: CardTopUpAttempt | null): TopUpState => ({
  current,
  withSupport: null,
})

const tell = (state: TopUpState, message: TopUpMessage): TopUpTransition => ({
  state,
  step: { kind: "tell", message },
})

/** Whether the member said to send anyway of this very deposit. */
const isGoAheadFor = (
  attempt: CardTopUpAttempt,
  acknowledgement?: CardMoveAcknowledgement,
) =>
  acknowledgement?.kind === "failedDeposit" &&
  acknowledgement.intentId === attempt.intentId

const askAbout = (state: TopUpState, failed: CardTopUpAttempt): TopUpTransition => ({
  state,
  step: {
    kind: "ask",
    acknowledgement: { kind: "failedDeposit", intentId: failed.intentId },
    pendingAmountSats: failed.amountSats,
  },
})

/**
 * A swipe on the confirmation: what the kept moves leave it to do.
 * - The current deposit, paid but its outcome never seen, is shown now and nothing more
 *   moves: the member left the confirmation before it ended.
 * - Paid and seen, blink-card is asked whether it credited it before anything more moves.
 * - Not paid yet: the same amount from the same wallet while its invoice can still be
 *   paid is a retry and pays it again. Any other move asks blink-card first.
 * - Nothing current: a deposit with support waits for the member's go-ahead, and
 *   otherwise a new deposit starts.
 */
export const onSwipe = (state: TopUpState, ctx: TopUpContext): TopUpTransition => {
  const { current, withSupport } = state
  const isUnseenOutcome = Boolean(current?.paidAs && !current.isOutcomeShown)
  if (current && isUnseenOutcome) {
    const shown = { ...state, current: { ...current, isOutcomeShown: true } }
    const isOnItsWay = current.paidAs === CardMoveOutcome.OnItsWay
    return tell(shown, isOnItsWay ? { kind: "pending" } : { kind: "arrived" })
  }
  if (current?.paidAs) {
    return {
      state,
      step: { kind: "readDeposit", attempt: current, isAfterAlreadyPaid: false },
    }
  }
  if (current) {
    const isPayable = Date.parse(current.expiresAt) > ctx.nowMs
    const isSameMove =
      current.amountSats === ctx.request.amountSats &&
      current.walletId === ctx.request.walletId
    const isRetry = isSameMove && isPayable
    if (isRetry) {
      const resent = { ...current, sentAtMs: ctx.nowMs }
      return {
        state: { ...state, current: resent },
        step: { kind: "pay", attempt: resent, isResent: true },
      }
    }
    return {
      state,
      step: { kind: "readDeposit", attempt: current, isAfterAlreadyPaid: false },
    }
  }
  const isWithSupportUnconfirmed =
    withSupport !== null && !isGoAheadFor(withSupport, ctx.acknowledgement)
  if (withSupport && isWithSupportUnconfirmed) return askAbout(state, withSupport)
  return { state, step: { kind: "create" } }
}

/**
 * A kept record that can't be read: what it was may still move, so only the member's
 * go-ahead for it lets a move replace it.
 */
export const onKeptUnreadable = (
  state: TopUpState,
  ctx: TopUpContext,
): TopUpTransition => {
  if (ctx.acknowledgement?.kind === "unreadable") return onSwipe(state, ctx)
  return { state, step: { kind: "ask", acknowledgement: { kind: "unreadable" } } }
}

/**
 * Where blink-card has the current deposit, read before a move, or after its invoice came
 * back already paid.
 * - Credited: forgotten. Never paid as far as this phone knows, the member is told it
 *   went through; paid and seen, the move goes on.
 * - Couldn't be credited: support may still credit it, so it's kept with support, and a
 *   new deposit waits for the member's go-ahead for it.
 * - Being credited, or paid and still waiting for its payment: the member tries again in
 *   a few minutes, so a failure still to come is seen before anything more moves.
 * - Paid but expired, or unknown: a late payment is credited outside it, so it's
 *   forgotten and the move goes on.
 * - Not paid yet and waiting, expired or unknown: the wallet's record decides.
 * After an already paid invoice, any answer but a failure ends the move as paid.
 */
export const onDepositStatus = (
  state: TopUpState,
  { status, isAfterAlreadyPaid }: TopUpDepositRead,
  ctx: TopUpContext,
): TopUpTransition => {
  const { current } = state
  if (!current) return onSwipe(state, ctx)

  if (status === CardCollateralDepositIntentStatus.Failed) {
    const withSupported = { current: null, withSupport: current }
    if (isGoAheadFor(current, ctx.acknowledgement)) {
      return { state: withSupported, step: { kind: "create" } }
    }
    return askAbout(withSupported, current)
  }

  if (isAfterAlreadyPaid) {
    const isCredited = status === CardCollateralDepositIntentStatus.Consumed
    const outcome = isCredited ? CardMoveOutcome.Done : CardMoveOutcome.OnItsWay
    return onPaid(state, outcome)
  }

  const forgotten = { ...state, current: null }
  if (status === CardCollateralDepositIntentStatus.Consumed) {
    if (current.paidAs) return onSwipe(forgotten, ctx)
    return tell(knownPaid(null), { kind: "arrived" })
  }
  if (status === CardCollateralDepositIntentStatus.Processing) {
    return tell(knownPaid(current), { kind: "pending" })
  }
  if (current.paidAs) {
    if (status === CardCollateralDepositIntentStatus.Pending) {
      return tell(state, { kind: "pending" })
    }
    return onSwipe(forgotten, ctx)
  }
  return { state, step: { kind: "readWallet", attempt: current } }
}

/**
 * The paying wallet's record of the current deposit's invoice, read while blink-card
 * hasn't seen its payment. Paid: it went through, and is kept as paid and seen until
 * blink-card credits it. Still on its way, or sent too recently to rule out: the member
 * tries again later. Nothing left the wallet and its last send is too old to still be
 * landing: it's forgotten, and the move goes on.
 */
export const onWalletRecord = (
  state: TopUpState,
  payment: TxStatus | undefined,
  ctx: TopUpContext,
): TopUpTransition => {
  const { current } = state
  if (!current) return onSwipe(state, ctx)
  if (payment === TxStatus.Success) {
    const paid = { ...current, paidAs: CardMoveOutcome.Done, isOutcomeShown: true }
    return tell(knownPaid(paid), { kind: "arrived" })
  }
  if (payment === TxStatus.Pending) return tell(state, { kind: "pending" })
  const isStillLanding = msSince(current.sentAtMs, ctx.nowMs) < CARD_TOP_UP_RULE_OUT_MS
  if (isStillLanding) return tell(state, { kind: "pending" })
  return onSwipe({ ...state, current: null }, ctx)
}

/** A new deposit blink-card made: kept as the current one before its invoice is paid. */
export const onDepositCreated = (
  state: TopUpState,
  attempt: CardTopUpAttempt,
): TopUpTransition => ({
  state: { ...state, current: attempt },
  step: { kind: "pay", attempt, isResent: false },
})

/** The current deposit paid: kept until blink-card credits it, and its outcome not seen
 *  yet. A deposit with support is let go: the member's go-ahead for it was used. */
const onPaid = (state: TopUpState, outcome: CardMoveOutcome): TopUpTransition => {
  const { current } = state
  if (!current) return { state, step: { kind: "succeed", outcome } }
  const paid = { ...current, paidAs: outcome, isOutcomeShown: false }
  return { state: knownPaid(paid), step: { kind: "succeed", outcome } }
}

/**
 * How the wallet answered paying the current deposit's invoice.
 * - Paid, or on its way: the move ends as such, and the deposit stays kept.
 * - Already paid: blink-card is asked first, so a deposit it couldn't credit isn't shown
 *   as done.
 * - Answered unpaid on its first send: nothing moved, so it's forgotten. Sent again, the
 *   first send may still land, so it stays kept.
 * - No answer: it stays kept, and the next try sends it again.
 */
export const onPaymentAnswer = (
  state: TopUpState,
  answer: TopUpPaymentAnswer,
  isResent: boolean,
): TopUpTransition => {
  const { current } = state
  if (answer.kind === "paid") return onPaid(state, answer.outcome)
  if (answer.kind === "alreadyPaid" && current) {
    return {
      state,
      step: { kind: "readDeposit", attempt: current, isAfterAlreadyPaid: true },
    }
  }
  if (answer.kind === "alreadyPaid") return onPaid(state, CardMoveOutcome.Done)
  if (answer.kind === "noAnswer") {
    if (answer.isGivenUp) return tell(state, { kind: "pending" })
    return tell(state, failureOf(answer.failure))
  }
  const message = failureOf(answer.failure)
  if (isResent) return tell(state, message)
  return tell({ ...state, current: null }, message)
}

const failureOf = (failure?: string): TopUpMessage =>
  failure ? { kind: "failure", text: failure } : { kind: "error" }

/** The member saw how the move with this deposit ended. It stays kept until blink-card
 *  credits it. A deposit kept since is another move, and stays as it is. */
export const onOutcomeShown = (state: TopUpState, intentId: string): TopUpState => {
  const { current } = state
  const isThatMove = current?.intentId === intentId
  if (!current?.paidAs || !isThatMove) return state
  return { ...state, current: { ...current, isOutcomeShown: true } }
}
