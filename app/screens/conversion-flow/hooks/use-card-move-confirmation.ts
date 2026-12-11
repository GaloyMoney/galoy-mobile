import { useState } from "react"

/** What a card move held for the member's go-ahead shows them. */
export type CardMoveConfirmation = {
  /** The sats of a kept top-up support is looking at, which may still be credited. None
   *  when what's kept can't be read. */
  pendingAmountSats?: number
}

/**
 * What the member confirmed, tied to what they were shown: the deposit support is looking
 * at, or a kept move that can't be read. Once what's kept is something else, the move
 * asks again.
 */
export type CardMoveAcknowledgement =
  | { kind: "failedDeposit"; intentId: string }
  | { kind: "unreadable" }

type HeldMove<Request> = {
  request: Request
  acknowledgement: CardMoveAcknowledgement
  confirmation: CardMoveConfirmation
}

/**
 * A card move held until the member says to send it anyway: what was kept from before may
 * still be credited, or can't be read, so sending it may move both. Dropped, the move
 * sends nothing and what's kept stays, so the next try asks again.
 */
export const useCardMoveConfirmation = <Request>() => {
  const [held, setHeld] = useState<HeldMove<Request>>()

  const hold = (
    request: Request,
    acknowledgement: CardMoveAcknowledgement,
    confirmation: CardMoveConfirmation = {},
  ) => setHeld({ request, acknowledgement, confirmation })

  const drop = () => setHeld(undefined)

  /** The held move, let go of: the member said to send it. */
  const release = () => {
    setHeld(undefined)
    return held
  }

  return { confirmation: held?.confirmation, hold, drop, release }
}
