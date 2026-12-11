import { useCallback } from "react"
import { ApolloError } from "@apollo/client"

import { CardStatus, useCardUpdateMutation } from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toastShow } from "@app/utils/toast"

/** The card's status as blink-card has it now, or none when it can't be read. */
type ReadFreshCardStatus = (cardId: string) => Promise<CardStatus | undefined>

export const CardStatusChange = {
  Done: "done",
  Failed: "failed",
  /** The answer was lost and the card couldn't be read back: it may have changed. */
  Unconfirmed: "unconfirmed",
} as const

export type CardStatusChangeType =
  (typeof CardStatusChange)[keyof typeof CardStatusChange]

/**
 * Locks a lost or stolen card before its replacement is asked for, and unlocks it when the
 * member goes back and replaces it as damaged instead. A change counts as done only when
 * blink-card answers with the status asked for. When the answer is lost, such as a
 * timeout, blink-card may have made the change, so the card is read back first.
 */
export const useLockCard = (readFreshCardStatus: ReadFreshCardStatus) => {
  const [cardUpdateMutation, { loading }] = useCardUpdateMutation()
  const { LL } = useI18nContext()

  const setCardStatus = useCallback(
    async (
      cardId: string,
      status: CardStatus,
      failedMessage: string,
    ): Promise<CardStatusChangeType> => {
      try {
        const { data, errors } = await cardUpdateMutation({
          variables: { input: { cardId, status } },
        })

        if (errors) {
          toastShow({ message: getErrorMessages(errors), LL })
          return CardStatusChange.Failed
        }

        const isStatusSet = data?.cardUpdate?.status === status
        if (isStatusSet) return CardStatusChange.Done
        toastShow({ message: failedMessage, LL })
        return CardStatusChange.Failed
      } catch (err) {
        const isApolloError = err instanceof ApolloError
        const hasGraphQLErrors = isApolloError && err.graphQLErrors.length > 0
        if (hasGraphQLErrors) {
          toastShow({ message: getErrorMessages(err.graphQLErrors), LL })
          return CardStatusChange.Failed
        }

        const readStatus = await readFreshCardStatus(cardId)
        if (readStatus === status) return CardStatusChange.Done

        const message = err instanceof Error ? err.message : failedMessage
        toastShow({ message, LL })
        const isUnread = readStatus === undefined
        return isUnread ? CardStatusChange.Unconfirmed : CardStatusChange.Failed
      }
    },
    [cardUpdateMutation, readFreshCardStatus, LL],
  )

  const lockCard = useCallback(
    (cardId: string) =>
      setCardStatus(
        cardId,
        CardStatus.Locked,
        LL.CardFlow.ReplaceCard.errors.lockFailed(),
      ),
    [setCardStatus, LL],
  )

  const unlockCard = useCallback(
    (cardId: string) =>
      setCardStatus(
        cardId,
        CardStatus.Active,
        LL.CardFlow.CardDashboard.cardUpdateError(),
      ),
    [setCardStatus, LL],
  )

  return { lockCard, unlockCard, loading }
}
