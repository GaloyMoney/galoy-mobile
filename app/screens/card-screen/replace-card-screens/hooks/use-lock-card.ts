import { useCallback } from "react"

import { CardStatus, useCardUpdateMutation } from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toastShow } from "@app/utils/toast"

/** Locks a lost or stolen card before its replacement is asked for, and unlocks it when
 *  the member goes back and replaces it as damaged instead. */
export const useLockCard = () => {
  const [cardUpdateMutation, { loading }] = useCardUpdateMutation()
  const { LL } = useI18nContext()

  const setCardStatus = useCallback(
    async (
      cardId: string,
      status: CardStatus,
      failedMessage: string,
    ): Promise<boolean> => {
      try {
        const { data, errors } = await cardUpdateMutation({
          variables: { input: { cardId, status } },
        })

        if (errors) {
          toastShow({ message: getErrorMessages(errors), LL })
          return false
        }

        if (!data?.cardUpdate) {
          toastShow({ message: failedMessage, LL })
          return false
        }

        return true
      } catch (err) {
        if (err instanceof Error) {
          toastShow({ message: err.message, LL })
        }
        return false
      }
    },
    [cardUpdateMutation, LL],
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
