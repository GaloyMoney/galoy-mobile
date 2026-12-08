import { useCallback } from "react"
import { gql } from "@apollo/client"

import {
  CardDeliveryOption,
  CardReplacementReason,
  useCardReplaceMutation,
} from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useI18nContext } from "@app/i18n/i18n-react"
import { ShippingAddress } from "@app/screens/card-screen/types"
import { toastShow } from "@app/utils/toast"

import { Issue, IssueType } from "../steps/types"

gql`
  mutation cardReplace($input: CardReplaceInput!) {
    cardReplace(input: $input) {
      id
    }
  }
`

const REPLACEMENT_REASONS: Record<IssueType, CardReplacementReason> = {
  [Issue.Lost]: CardReplacementReason.Lost,
  [Issue.Stolen]: CardReplacementReason.Stolen,
  [Issue.Damaged]: CardReplacementReason.Damaged,
}

type ReplaceCardRequest = {
  cardId: string
  issue: IssueType
  shippingAddress: ShippingAddress
  phoneNumber: string
}

export const useReplaceCard = () => {
  const [cardReplaceMutation, { loading }] = useCardReplaceMutation()
  const { LL } = useI18nContext()

  const replaceCard = useCallback(
    async ({
      cardId,
      issue,
      shippingAddress,
      phoneNumber,
    }: ReplaceCardRequest): Promise<boolean> => {
      try {
        const { data, errors } = await cardReplaceMutation({
          variables: {
            input: {
              cardId,
              reason: REPLACEMENT_REASONS[issue],
              shippingAddress: { ...shippingAddress, phoneNumber },
              /** blink-card ships every replacement by courier, its only option. */
              deliveryOption: CardDeliveryOption.Courier,
            },
          },
        })

        if (errors) {
          toastShow({ message: getErrorMessages(errors), LL })
          return false
        }

        if (!data?.cardReplace) {
          toastShow({ message: LL.CardFlow.ReplaceCard.errors.replaceFailed(), LL })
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
    [cardReplaceMutation, LL],
  )

  return { replaceCard, loading }
}
