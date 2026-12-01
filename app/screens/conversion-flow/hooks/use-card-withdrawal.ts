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

const INSUFFICIENT_CARD_BALANCE = "INSUFFICIENT_CARD_BALANCE"
/** What blink-card answers a key it already holds for another amount with. A fresh key
 *  and a positive amount give it no other reason to. */
const INVALID_INPUT = "INVALID_INPUT"

/** blink-card holds a withdrawal under the key for another amount. */
const KEY_TAKEN = "KEY_TAKEN"

/** How blink-card answered a withdrawal: its status, the key held for another amount, or
 *  nothing for an answer without a withdrawal. */
type Answer = CardCollateralWithdrawalStatus | typeof KEY_TAKEN | undefined

/** On its way or already in the wallet: either way the move is done for the member. */
const MOVED_STATUSES: ReadonlySet<Answer> = new Set([
  CardCollateralWithdrawalStatus.Completed,
  CardCollateralWithdrawalStatus.Processing,
])

const hasCode = (err: unknown, code: string): boolean =>
  err instanceof ApolloError &&
  err.graphQLErrors.some(({ extensions }) => extensions?.code === code)

/**
 * Moves sats from the Card Balance back to the member's Bitcoin wallet, sat for sat.
 *
 * Each move goes out under a key kept on the phone from before it's sent until it has a
 * clear answer, so leaving the screen or restarting the app doesn't lose it. A retry of
 * the same amount sends the same key, and blink-card returns the withdrawal it already
 * made instead of moving the sats twice. One left in review stays kept: the next move
 * first reads where it stands and doesn't start another while it's in review.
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

  /** A move left kept after its outcome is known is only read again on the next move, so
   *  a removal that fails is reported and the move goes on. */
  const forgetQuietly = async (ownerId: string) => {
    try {
      await forgetCardWithdrawalAttempt(ownerId)
    } catch (err) {
      recordAppError(toError(err))
    }
  }

  /** A refusal for the balance reads as REFUSED. A request without an answer throws. */
  const ask = async (idempotencyKey: string, amountSats: number): Promise<Answer> => {
    try {
      const { data } = await withdraw({
        variables: { input: { amountSats, idempotencyKey } },
        refetchQueries: [HomeAuthedDocument],
      })
      return data?.cardCollateralWithdraw.status
    } catch (err) {
      if (hasCode(err, INSUFFICIENT_CARD_BALANCE)) {
        return CardCollateralWithdrawalStatus.Refused
      }
      if (hasCode(err, INVALID_INPUT)) return KEY_TAKEN
      throw err
    }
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
    if (answer === CardCollateralWithdrawalStatus.Refused) {
      await forgetQuietly(ownerId)
      fail(LL.CardFlow.CardBalanceTransfer.insufficient())
      return
    }
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      /** blink-card has the withdrawal either way, so the member is told even when it
       *  couldn't be kept as received. */
      try {
        await saveCardWithdrawalAttempt(ownerId, { ...sent, isReceived: true })
      } catch (err) {
        recordAppError(toError(err))
      }
      recordAppError(new Error("Card withdrawal in review"))
      fail(LL.CardFlow.CardBalanceTransfer.inReview())
      return
    }
    /** The key is held for another amount, which nothing kept names: the earlier move
     *  went out, and the next one starts over. */
    if (answer === KEY_TAKEN) await forgetQuietly(ownerId)
    fail(LL.common.error())
  }

  /**
   * Reads where a withdrawal left in review stands, asking for it again under its own key
   * and amount, which moves nothing. Whether the move asked for now can go out: only once
   * blink-card refused the earlier one. In review, or moved, the member is told and
   * nothing more moves.
   */
  const settleReceived = async (
    ownerId: string,
    kept: CardWithdrawalAttempt,
  ): Promise<boolean> => {
    const answer = await ask(kept.idempotencyKey, kept.amountSats)
    if (answer === CardCollateralWithdrawalStatus.Refused) {
      await forgetCardWithdrawalAttempt(ownerId)
      return true
    }
    if (answer === CardCollateralWithdrawalStatus.InReview) {
      fail(LL.CardFlow.CardBalanceTransfer.inReview())
      return false
    }
    if (MOVED_STATUSES.has(answer)) {
      await forgetQuietly(ownerId)
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferArrived())
      return false
    }
    if (answer === KEY_TAKEN) await forgetQuietly(ownerId)
    fail(LL.common.error())
    return false
  }

  /**
   * A kept move without an answer and another amount: this move goes out under its key.
   * Had the earlier one never reached blink-card, this one takes the key and goes out as
   * asked. Had it, blink-card refuses the key for this amount, and the earlier one is read
   * as left in review. Whether that's what happened: when not, this move is concluded.
   */
  const isEarlierReceived = async (
    ownerId: string,
    kept: CardWithdrawalAttempt,
    amountSats: number,
  ): Promise<boolean> => {
    const answer = await ask(kept.idempotencyKey, amountSats)
    if (answer !== KEY_TAKEN) {
      await conclude(ownerId, { ...kept, amountSats }, answer)
      return false
    }
    await saveCardWithdrawalAttempt(ownerId, { ...kept, isReceived: true })
    return true
  }

  const move = async (ownerId: string, amountSats: number) => {
    let kept = await loadCardWithdrawalAttempt(ownerId)

    const isOtherAmount = kept !== null && kept.amountSats !== amountSats
    if (kept && !kept.isReceived && isOtherAmount) {
      if (!(await isEarlierReceived(ownerId, kept, amountSats))) return
      kept = { ...kept, isReceived: true }
    }
    if (kept?.isReceived) {
      if (!(await settleReceived(ownerId, kept))) return
      kept = null
    }

    /** Minted at the swipe, not while rendering: a throw from the native call is caught
     *  and shown, where during render it would unmount the app. */
    const sent: CardWithdrawalAttempt = kept ?? {
      idempotencyKey: Crypto.randomUUID(),
      amountSats,
      isReceived: false,
      recordedAtMs: Date.now(),
    }
    if (!kept) await saveCardWithdrawalAttempt(ownerId, sent)
    await conclude(ownerId, sent, await ask(sent.idempotencyKey, amountSats))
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
