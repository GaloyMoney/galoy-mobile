import { useCallback } from "react"
import { GraphQLFormattedError } from "graphql"
import { ApolloError, gql } from "@apollo/client"

import {
  CardDeliveryOption,
  CardReplacementReason,
  ShippingAddressInput,
  useCardReplaceMutation,
} from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toastShow } from "@app/utils/toast"

import { Issue, IssueType } from "../steps/types"

gql`
  mutation cardReplace($input: CardReplaceInput!) {
    cardReplace(input: $input) {
      id
    }
  }
`

const REPLACEMENT_ALREADY_REQUESTED = "REPLACEMENT_ALREADY_REQUESTED"

const REPLACEMENT_REASONS: Record<IssueType, CardReplacementReason> = {
  [Issue.Lost]: CardReplacementReason.Lost,
  [Issue.Stolen]: CardReplacementReason.Stolen,
  [Issue.Damaged]: CardReplacementReason.Damaged,
}

export const ReplaceCardOutcome = {
  Requested: "requested",
  AlreadyRequested: "alreadyRequested",
  Failed: "failed",
} as const

export type ReplaceCardOutcomeType =
  (typeof ReplaceCardOutcome)[keyof typeof ReplaceCardOutcome]

export type ReplaceCardRequest = {
  cardId: string
  issue: IssueType
  /** None for a virtual card, which has nothing to ship. */
  shippingAddress?: ShippingAddressInput
}

const hasAlreadyRequestedCode = (errors: readonly GraphQLFormattedError[]): boolean =>
  errors.some(({ extensions }) => extensions?.code === REPLACEMENT_ALREADY_REQUESTED)

/**
 * Asks blink-card to replace the card with the reason, the address and the delivery the
 * member chose. Courier is the one delivery the flow offers and blink-card takes, and a
 * virtual card goes with neither address nor delivery. A card has one open request:
 * sending the same one again gets it back, and a different one while it is open is
 * refused as already requested.
 */
export const useReplaceCard = () => {
  const [cardReplaceMutation, { loading }] = useCardReplaceMutation()
  const { LL } = useI18nContext()

  const refuseAsAlreadyRequested = useCallback(() => {
    toastShow({ message: LL.CardFlow.ReplaceCard.errors.alreadyRequested(), LL })
    return ReplaceCardOutcome.AlreadyRequested
  }, [LL])

  const replaceCard = useCallback(
    async ({
      cardId,
      issue,
      shippingAddress,
    }: ReplaceCardRequest): Promise<ReplaceCardOutcomeType> => {
      const shipment = shippingAddress
        ? { shippingAddress, deliveryOption: CardDeliveryOption.Courier }
        : {}

      try {
        const { data, errors } = await cardReplaceMutation({
          variables: {
            input: { cardId, reason: REPLACEMENT_REASONS[issue], ...shipment },
          },
        })

        if (errors && hasAlreadyRequestedCode(errors)) return refuseAsAlreadyRequested()

        if (errors) {
          toastShow({ message: getErrorMessages(errors), LL })
          return ReplaceCardOutcome.Failed
        }

        if (!data?.cardReplace) {
          toastShow({ message: LL.CardFlow.ReplaceCard.errors.replaceFailed(), LL })
          return ReplaceCardOutcome.Failed
        }

        return ReplaceCardOutcome.Requested
      } catch (err) {
        if (err instanceof ApolloError && hasAlreadyRequestedCode(err.graphQLErrors))
          return refuseAsAlreadyRequested()

        if (err instanceof Error) {
          toastShow({ message: err.message, LL })
        }
        return ReplaceCardOutcome.Failed
      }
    },
    [cardReplaceMutation, refuseAsAlreadyRequested, LL],
  )

  return { replaceCard, loading }
}
