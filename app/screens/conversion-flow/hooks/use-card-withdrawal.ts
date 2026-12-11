import { useState, useSyncExternalStore } from "react"
import Crypto from "react-native-quick-crypto"
import { ApolloError, gql } from "@apollo/client"

import {
  CardCollateralWithdrawalStatus,
  HomeAuthedDocument,
  useCardCollateralWithdrawMutation,
} from "@app/graphql/generated"
import { createInFlightGuard, InFlightStatus } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { haptics } from "@app/utils/haptics"

import {
  CardMoveDeadline,
  CardMoveGivenUpError,
  CardMoveOutcome,
  msSinceSent,
  startCardMoveDeadline,
} from "./card-move"
import {
  CardWithdrawalAttempt,
  forgetCardWithdrawalAttempt,
  loadCardWithdrawalAttempt,
  saveCardWithdrawalAttempt,
  UnreadableCardMoveError,
} from "./card-transfer-attempt"
import {
  CardMoveAcknowledgement,
  CardMoveConfirmation,
  useCardMoveConfirmation,
} from "./use-card-move-confirmation"
import { useCardMoveOwner } from "./use-card-move-owner"

gql`
  mutation cardCollateralWithdraw($input: CardCollateralWithdrawInput!) {
    cardCollateralWithdraw(input: $input) {
      id
      amountSats
      status
      requestedAt
    }
  }
`

type CardWithdrawalRequest = { amountSats: number }

/** A withdrawal the member asked for, with what they confirmed to send it. */
type WithdrawalMove = CardWithdrawalRequest & {
  acknowledgement?: CardMoveAcknowledgement
}

export type CardWithdrawal = {
  execute: (request: CardWithdrawalRequest) => Promise<void>
  loading: boolean
  errorMessage?: string
  /** A withdrawal held for the member's go-ahead, with what they're shown. */
  confirmation?: CardMoveConfirmation
  /** Sends the held withdrawal, as the member confirmed it. */
  confirm: () => Promise<void>
  /** Drops the held withdrawal: nothing is sent, and what's kept stays. */
  dismiss: () => void
}

/** blink-card's refusals by their code. Each is final for the key it went out with: the
 *  same key gets it again, so the move isn't kept for a retry. */
const Refusal = {
  InsufficientBalance: "INSUFFICIENT_CARD_BALANCE",
  Refused: "CARD_WITHDRAWAL_REFUSED",
  /** Withdrawals are switched off. blink-card looks the key up first and returns the
   *  withdrawal it already made under it, so this answer means it has none. */
  Disabled: "CARD_WITHDRAWALS_DISABLED",
} as const
type Refusal = (typeof Refusal)[keyof typeof Refusal]
const REFUSALS: readonly string[] = Object.values(Refusal)

/** How blink-card answered a withdrawal: its status, a refusal, or nothing for an answer
 *  without a withdrawal. */
type Answer = CardCollateralWithdrawalStatus | Refusal | undefined
type RefusedAnswer = Refusal | typeof CardCollateralWithdrawalStatus.Refused

/** On its way or already in the wallet: either way the move is done for the member. */
const MOVED_STATUSES: ReadonlySet<Answer> = new Set([
  CardCollateralWithdrawalStatus.Completed,
  CardCollateralWithdrawalStatus.Processing,
])

/**
 * How long after a move last went out the same amount again is a retry of it. A retry
 * follows the error it answers within minutes, from the screen or after a relaunch; past
 * this, the same amount is a new move made on purpose, as the app's custodial sends hold
 * a landed payment in front of the next one for as long.
 */
export const CARD_WITHDRAWAL_RETRY_MS = 50 * 60 * 1000

/** One withdrawal at a time on this phone, whichever screen it was swiped on: a
 *  confirmation left and opened again while one is out could otherwise read nothing
 *  kept and send a second one. The move's deadline bounds how long it holds the turn. */
const withdrawalGuard = createInFlightGuard()

const refusalOf = (err: unknown): Refusal | undefined => {
  if (!(err instanceof ApolloError)) return undefined
  const codes = err.graphQLErrors.map(({ extensions }) => extensions?.code)
  return Object.values(Refusal).find((refusal) => codes.includes(refusal))
}

/** A withdrawal refused, by its code or by its status, which covers any refusal. */
const isRefused = (answer: Answer): answer is RefusedAnswer =>
  answer === CardCollateralWithdrawalStatus.Refused ||
  (answer !== undefined && REFUSALS.includes(answer))

const messageOfRefusal = (answer: RefusedAnswer, LL: TranslationFunctions): string => {
  if (answer === Refusal.InsufficientBalance) {
    return LL.CardFlow.CardBalanceTransfer.insufficient()
  }
  if (answer === Refusal.Disabled) return LL.CardFlow.CardBalanceTransfer.unavailable()
  return LL.CardFlow.CardBalanceTransfer.refused()
}

/**
 * Moves sats from the Card Balance back to the member's Bitcoin wallet, sat for sat.
 *
 * Each move goes out under its own key, kept on the phone with its amount from before
 * it's sent until blink-card answers for it, however long that takes, so leaving the
 * screen or restarting the app doesn't lose it. A key only ever goes out with the amount
 * it was kept with: a retry of that amount sends it again, and blink-card returns the
 * withdrawal it already made instead of moving the sats twice. Any other move first asks
 * for the kept one again, exactly as it went out, and goes out only once blink-card
 * refused that one.
 */
export const useCardWithdrawal = ({
  onSuccess,
}: {
  onSuccess: (outcome: CardMoveOutcome) => void
}): CardWithdrawal => {
  const { LL } = useI18nContext()
  const readOwner = useCardMoveOwner()
  const [withdraw, { loading: isWithdrawing }] = useCardCollateralWithdrawMutation()
  /** A withdrawal swiped on another screen and still out shows here as one in progress. */
  const isTurnTaken = useSyncExternalStore(
    withdrawalGuard.subscribe,
    withdrawalGuard.isRunning,
  )
  const [errorMessage, setErrorMessage] = useState<string | undefined>()
  const held = useCardMoveConfirmation<CardWithdrawalRequest>()

  const fail = (message: string) => {
    setErrorMessage(message)
    haptics.error()
  }

  /** The kept move, or null when nothing is kept, or when the member said to go ahead of
   *  one kept that can't be read. Otherwise the move is held for their go-ahead, since
   *  what was kept may still move, and undefined says so. */
  const keptFor = async (
    ownerId: string,
    request: CardWithdrawalRequest,
    acknowledgement?: CardMoveAcknowledgement,
  ): Promise<CardWithdrawalAttempt | null | undefined> => {
    try {
      return await loadCardWithdrawalAttempt(ownerId)
    } catch (err) {
      if (!(err instanceof UnreadableCardMoveError)) throw err
      if (acknowledgement?.kind === "unreadable") return null
      held.hold(request, { kind: "unreadable" })
      haptics.error()
      return undefined
    }
  }

  /** A move left kept after its outcome is known is only asked for again on the next
   *  move, so a removal that fails is reported and the move goes on. */
  const forgetQuietly = async (ownerId: string) => {
    try {
      await forgetCardWithdrawalAttempt(ownerId)
    } catch (err) {
      recordAppError(toError(err))
    }
  }

  /** What the member is told when the move ended without an answer. Given up at its
   *  deadline after it went out, it stays kept for the next try; given up before, nothing
   *  went out. */
  const failureMessage = (err: unknown, deadline: CardMoveDeadline): string => {
    if (err instanceof CardMoveGivenUpError) {
      return LL.CardFlow.CardBalanceTransfer.earlierTransferPending()
    }
    if (deadline.hasPassed()) return LL.common.error()
    return toError(err).message
  }

  /** Asks for the kept move exactly as it went out. A refusal reads as its code; any
   *  other request without an answer throws, and the move stays kept. */
  const ask = async (
    { idempotencyKey, amountSats }: CardWithdrawalAttempt,
    deadline: CardMoveDeadline,
  ): Promise<Answer> => {
    try {
      const { data } = await withdraw({
        variables: { input: { amountSats, idempotencyKey } },
        refetchQueries: [HomeAuthedDocument],
        context: deadline.context,
      })
      return data?.cardCollateralWithdraw.status
    } catch (err) {
      const refusal = refusalOf(err)
      if (refusal) return refusal
      if (deadline.hasPassed()) throw new CardMoveGivenUpError()
      throw err
    }
  }

  /** A withdrawal in review stays there for good: support settles it outside blink-card,
   *  and its key keeps answering in review. That answer is the outcome: the member is told
   *  once and the move is forgotten, so the next one goes out under its own key. */
  const tellInReview = async (ownerId: string) => {
    await forgetQuietly(ownerId)
    recordAppError(new Error("Card withdrawal in review"))
    fail(LL.CardFlow.CardBalanceTransfer.inReview())
  }

  /** What this move's answer leaves: done, refused or in review, each forgotten, or kept
   *  for a retry when it came without a withdrawal. Completed is done; processing is
   *  blink-card's to finish, so it's on its way. */
  const conclude = async (ownerId: string, answer: Answer) => {
    if (MOVED_STATUSES.has(answer)) {
      await forgetQuietly(ownerId)
      haptics.success()
      const isCompleted = answer === CardCollateralWithdrawalStatus.Completed
      onSuccess(isCompleted ? CardMoveOutcome.Done : CardMoveOutcome.OnItsWay)
      return
    }
    if (isRefused(answer)) {
      await forgetQuietly(ownerId)
      fail(messageOfRefusal(answer, LL))
      return
    }
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      await tellInReview(ownerId)
      return
    }
    fail(LL.common.error())
  }

  /**
   * Asks for the kept move again, exactly as it went out: blink-card returns it when it
   * has it, and otherwise carries it out now, as the member asked then. Whether the move
   * asked for now can go out: only once blink-card refused the kept one. Completed or in
   * review, the member is told and it's forgotten; still being finished, it stays kept,
   * since it can yet end refused or in review; and nothing more moves.
   */
  const settle = async (
    ownerId: string,
    kept: CardWithdrawalAttempt,
    deadline: CardMoveDeadline,
  ) => {
    const answer = await ask(kept, deadline)
    if (isRefused(answer)) return true
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      await tellInReview(ownerId)
      return false
    }
    if (answer === CardCollateralWithdrawalStatus.Processing) {
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
      return false
    }
    if (answer === CardCollateralWithdrawalStatus.Completed) {
      await forgetQuietly(ownerId)
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferArrived())
      return false
    }
    fail(LL.common.error())
    return false
  }

  const move = async (
    ownerId: string,
    { amountSats, acknowledgement }: WithdrawalMove,
    deadline: CardMoveDeadline,
  ) => {
    const kept = await keptFor(ownerId, { amountSats }, acknowledgement)
    if (kept === undefined) return

    /** A move is kept only until it's answered, so the same amount again soon after is
     *  a retry. Sent again, it's kept with the time it went out. */
    const isRecent =
      kept !== null && msSinceSent(kept.sentAtMs) < CARD_WITHDRAWAL_RETRY_MS
    const isRetry = isRecent && kept.amountSats === amountSats
    if (kept && isRetry) {
      const resent: CardWithdrawalAttempt = { ...kept, sentAtMs: Date.now() }
      await saveCardWithdrawalAttempt(ownerId, resent)
      await conclude(ownerId, await ask(resent, deadline))
      return
    }
    if (kept && !(await settle(ownerId, kept, deadline))) return

    /** Minted at the swipe, not while rendering: a throw from the native call is caught
     *  and shown, where during render it would unmount the app. Kept before it goes out,
     *  replacing a kept move blink-card refused. */
    const sent: CardWithdrawalAttempt = {
      idempotencyKey: Crypto.randomUUID(),
      amountSats,
      sentAtMs: Date.now(),
    }
    await saveCardWithdrawalAttempt(ownerId, sent)
    await conclude(ownerId, await ask(sent, deadline))
  }

  const run = async (
    { amountSats }: CardWithdrawalRequest,
    acknowledgement?: CardMoveAcknowledgement,
  ) => {
    setErrorMessage(undefined)
    const result = await withdrawalGuard.attempt(async () => {
      const deadline = startCardMoveDeadline()
      try {
        const ownerId = await readOwner(deadline.context)
        if (!ownerId) {
          fail(LL.common.error())
          return
        }
        await move(ownerId, { amountSats, acknowledgement }, deadline)
      } catch (err) {
        recordAppError(toError(err))
        fail(failureMessage(err, deadline))
      } finally {
        deadline.clear()
      }
    })
    if (result.status === InFlightStatus.AlreadyRunning) {
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
    }
  }

  const execute = (request: CardWithdrawalRequest) => run(request)

  const confirm = async () => {
    const heldMove = held.release()
    if (heldMove) await run(heldMove.request, heldMove.acknowledgement)
  }

  const loading = isWithdrawing || isTurnTaken
  return {
    execute,
    loading,
    errorMessage,
    confirmation: held.confirmation,
    confirm,
    dismiss: held.drop,
  }
}
