import { DefaultContext } from "@apollo/client"

import { requestSignalContext } from "@app/graphql/request-signal-link"

/** How a card move ended for the member: done, or taken and still on its way. */
export const CardMoveOutcome = {
  Done: "done",
  OnItsWay: "onItsWay",
} as const
export type CardMoveOutcome = (typeof CardMoveOutcome)[keyof typeof CardMoveOutcome]

/**
 * How long a card move may wait on its requests before they're given up. Past the
 * backend's longest hold of a payment (about a minute for the account's lock, then up to
 * 45 seconds for the payment), with room for the reads before it. A request that never
 * settles would otherwise hold the move's turn until the app restarts.
 */
export const CARD_MOVE_TIMEOUT_MS = 3 * 60 * 1000

export type CardMoveDeadline = {
  /** What each of the move's requests goes out with, so the deadline gives it up. */
  context: DefaultContext
  /** Whether the deadline passed, which made a request fail without an answer. */
  hasPassed: () => boolean
  /** Ends the wait once the move is over. */
  clear: () => void
}

/**
 * The deadline of one card move. A request given up reads as one without an answer: the
 * move kept from before it went out stays kept, and the next try sends that same move
 * again, which moves nothing twice.
 */
export const startCardMoveDeadline = (): CardMoveDeadline => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CARD_MOVE_TIMEOUT_MS)
  return {
    context: requestSignalContext(controller.signal),
    hasPassed: () => controller.signal.aborted,
    clear: () => clearTimeout(timer),
  }
}

/** A move's request given up at its deadline, after it went out: what it moved, if
 *  anything, is asked for again under the kept move on the next try. */
export class CardMoveGivenUpError extends Error {
  constructor() {
    super("Card move given up at its deadline")
    this.name = "CardMoveGivenUpError"
  }
}

/**
 * The gap since a move last went out, read from both sides: a clock set back after the
 * send gives a negative gap, which would otherwise read as just sent for as long as the
 * clock takes to catch up.
 */
export const msSinceSent = (sentAtMs: number): number => Math.abs(Date.now() - sentAtMs)
