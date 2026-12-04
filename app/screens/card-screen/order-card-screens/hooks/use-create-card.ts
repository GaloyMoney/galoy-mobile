import { useCallback } from "react"
import { gql } from "@apollo/client"

import {
  CardType,
  ShippingAddressInput,
  useCardCreateMutation,
} from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toastShow } from "@app/utils/toast"

gql`
  mutation cardCreate($input: CardCreateInput!) {
    cardCreate(input: $input) {
      id
      lastFour
      cardType
      status
    }
  }
`

type CreateResult = {
  id: string
  lastFour: string
  cardType: CardType
}

type CreateCardParams = {
  applicationId: string
  shippingAddress: ShippingAddressInput
}

/** The cards and the activation are read again once the order lands, so Home and the
 *  flow see the new card instead of offering the order once more. */
const REFETCH_AFTER_ORDER = ["card", "cardActivation"]

export const useCreateCard = () => {
  const [cardCreateMutation, { loading }] = useCardCreateMutation({
    refetchQueries: REFETCH_AFTER_ORDER,
  })
  const { LL } = useI18nContext()

  const createCard = useCallback(
    async ({
      applicationId,
      shippingAddress,
    }: CreateCardParams): Promise<CreateResult | null> => {
      try {
        const { data, errors } = await cardCreateMutation({
          variables: {
            input: {
              applicationId,
              cardType: CardType.Physical,
              shippingAddress,
            },
          },
        })

        if (errors) {
          toastShow({ message: getErrorMessages(errors), LL })
          return null
        }

        if (!data?.cardCreate) {
          toastShow({
            message: LL.CardFlow.OrderPhysicalCard.errors.createFailed(),
            LL,
          })
          return null
        }

        return {
          id: data.cardCreate.id,
          lastFour: data.cardCreate.lastFour,
          cardType: data.cardCreate.cardType,
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : LL.CardFlow.OrderPhysicalCard.errors.createFailed()
        toastShow({ message, LL })
        return null
      }
    },
    [cardCreateMutation, LL],
  )

  return { createCard, loading }
}
