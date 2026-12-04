import { gql, useFragment } from "@apollo/client"

import {
  CardTransactionDetailsFragment,
  CardTransactionDetailsFragmentDoc,
  CardTransactionEnrichmentFragment,
  CardTransactionEnrichmentFragmentDoc,
} from "@app/graphql/generated"

/** What a transaction always carries: whether these are cached decides whether it exists. */
gql`
  fragment CardTransactionDetails on CardTransaction {
    id
    amount
    currency
    merchantName
    merchantCategory
    enrichedMerchantCategory
    merchantCategoryCode
    merchantCity
    merchantCountry
    status
    createdAt
  }
`

/** What blink-card added later. A transaction cached by an older app lacks it, which
 *  reads as unknown rather than as a missing transaction. */
gql`
  fragment CardTransactionEnrichment on CardTransaction {
    satsAmount
    btcRate
    cardLastFour
    paymentMethod
    declineReason
  }
`

export type CardTransaction = CardTransactionDetailsFragment &
  CardTransactionEnrichmentFragment

export const useCardTransaction = (transactionId: string) => {
  const from = { __typename: "CardTransaction", id: transactionId }
  const details = useFragment<CardTransactionDetailsFragment>({
    fragment: CardTransactionDetailsFragmentDoc,
    fragmentName: "CardTransactionDetails",
    from,
  })
  const enrichment = useFragment<CardTransactionEnrichmentFragment>({
    fragment: CardTransactionEnrichmentFragmentDoc,
    fragmentName: "CardTransactionEnrichment",
    from,
  })

  if (!details.complete) return { transaction: null }

  const { satsAmount, btcRate, cardLastFour, paymentMethod, declineReason } =
    enrichment.data
  const transaction: CardTransaction = {
    ...details.data,
    satsAmount: satsAmount ?? null,
    btcRate: btcRate ?? null,
    cardLastFour: cardLastFour ?? null,
    paymentMethod: paymentMethod ?? null,
    declineReason: declineReason ?? null,
  }
  return { transaction }
}
