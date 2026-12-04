import { useState } from "react"
import Crypto from "react-native-quick-crypto"
import { ApolloError, gql } from "@apollo/client"

import {
  CardCollateralWithdrawalStatus,
  HomeAuthedDocument,
  useCardCollateralWithdrawMutation,
} from "@app/graphql/generated"
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { haptics } from "@app/utils/haptics"

import {
  CardWithdrawalAttempt,
  forgetCardWithdrawalAttempt,
  loadCardWithdrawalAttempt,
  saveCardWithdrawalAttempt,
} from "./card-transfer-attempt"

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

export type CardWithdrawal = {
  execute: (request: { amountSats: number }) => Promise<void>
  loading: boolean
  errorMessage?: string
}

/** blink-card's refusals by their code. Each is final for the key it went out with: the
 *  same key gets it again, so the move isn't kept for a retry. */
const Refusal = {
  InsufficientBalance: "INSUFFICIENT_CARD_BALANCE",
  Refused: "CARD_WITHDRAWAL_REFUSED",
  /** Withdrawals are switched off. blink-card answers this before it looks the key up,
   *  so it is final only for a key never sent before: one sent earlier may still have
   *  moved, and stays kept. */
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
  onSuccess: () => void
}): CardWithdrawal => {
  const { LL } = useI18nContext()
  const guard = useInFlightGuard()
  const { activeAccount } = useAccountRegistry()
  const accountId = activeAccount?.id
  const [withdraw, { loading }] = useCardCollateralWithdrawMutation()
  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const fail = (message: string) => {
    setErrorMessage(message)
    haptics.error()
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

  /** Asks for the kept move exactly as it went out. A refusal reads as its code; any
   *  other request without an answer throws, and the move stays kept. */
  const ask = async ({
    idempotencyKey,
    amountSats,
  }: CardWithdrawalAttempt): Promise<Answer> => {
    try {
      const { data } = await withdraw({
        variables: { input: { amountSats, idempotencyKey } },
        refetchQueries: [HomeAuthedDocument],
      })
      return data?.cardCollateralWithdraw.status
    } catch (err) {
      const refusal = refusalOf(err)
      if (refusal) return refusal
      throw err
    }
  }

  /** blink-card has the withdrawal either way, so the member is told even when it
   *  couldn't be kept as received. */
  const keepInReview = async (ownerId: string, attempt: CardWithdrawalAttempt) => {
    try {
      await saveCardWithdrawalAttempt(ownerId, { ...attempt, isReceived: true })
    } catch (err) {
      recordAppError(toError(err))
    }
    recordAppError(new Error("Card withdrawal in review"))
    fail(LL.CardFlow.CardBalanceTransfer.inReview())
  }

  /** What this move's answer leaves: done, refused and forgotten, kept in review, or
   *  kept for a retry when it came without a withdrawal. */
  const conclude = async (
    ownerId: string,
    sent: CardWithdrawalAttempt,
    answer: Answer,
  ) => {
    if (MOVED_STATUSES.has(answer)) {
      await forgetQuietly(ownerId)
      haptics.success()
      onSuccess()
      return
    }
    if (isRefused(answer)) {
      await forgetQuietly(ownerId)
      fail(messageOfRefusal(answer, LL))
      return
    }
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      await keepInReview(ownerId, sent)
      return
    }
    fail(LL.common.error())
  }

  /**
   * Asks for the kept move again, exactly as it went out: blink-card returns it when it
   * has it, and otherwise carries it out now, as the member asked then. Whether the move
   * asked for now can go out: only once blink-card refused the kept one. Moved, the member
   * is told; in review, or switched off before its answer was read, it stays kept; and
   * nothing more moves.
   */
  const settle = async (ownerId: string, kept: CardWithdrawalAttempt) => {
    const answer = await ask(kept)
    if (answer === Refusal.Disabled) {
      fail(messageOfRefusal(answer, LL))
      return false
    }
    if (isRefused(answer)) return true
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      await keepInReview(ownerId, kept)
      return false
    }
    if (MOVED_STATUSES.has(answer)) {
      await forgetQuietly(ownerId)
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferArrived())
      return false
    }
    fail(LL.common.error())
    return false
  }

  const move = async (ownerId: string, amountSats: number) => {
    const kept = await loadCardWithdrawalAttempt(ownerId)

    /** The same amount after a lost answer is a retry. One left in review was answered,
     *  so the same amount again is read as a new move. */
    const isRetry = kept !== null && !kept.isReceived && kept.amountSats === amountSats
    if (kept && isRetry) {
      const answer = await ask(kept)
      /** Switched off, blink-card doesn't look the key up, so the kept move stays kept. */
      if (answer === Refusal.Disabled) {
        fail(messageOfRefusal(answer, LL))
        return
      }
      await conclude(ownerId, kept, answer)
      return
    }
    if (kept && !(await settle(ownerId, kept))) return

    /** Minted at the swipe, not while rendering: a throw from the native call is caught
     *  and shown, where during render it would unmount the app. Kept before it goes out,
     *  replacing a kept move blink-card refused. */
    const sent: CardWithdrawalAttempt = {
      idempotencyKey: Crypto.randomUUID(),
      amountSats,
      isReceived: false,
    }
    await saveCardWithdrawalAttempt(ownerId, sent)
    await conclude(ownerId, sent, await ask(sent))
  }

  const execute = async ({ amountSats }: { amountSats: number }) => {
    await guard.run(async () => {
      setErrorMessage(undefined)
      if (!accountId) {
        fail(LL.common.error())
        return
      }
      try {
        await move(accountId, amountSats)
      } catch (err) {
        const withdrawalError = toError(err)
        recordAppError(withdrawalError)
        fail(withdrawalError.message)
      }
    })
  }

  return { execute, loading, errorMessage }
}
