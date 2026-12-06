import { useCallback } from "react"
import { gql } from "@apollo/client"

import { useCardHolderKycQuery } from "@app/graphql/generated"

gql`
  query cardHolderKyc($cardId: ID!) {
    cardHolder(cardId: $cardId) {
      dateOfBirth
      address {
        line1
        line2
        city
        region
        postalCode
        countryCode
      }
    }
  }
`

/**
 * The date of birth and address the issuer verified at KYC. Asked for apart from the
 * cardholder's name and kept out of the Apollo cache, which is persisted to disk in
 * plaintext: none of it outlives the screen that shows it.
 */
export const useCardHolderKyc = (cardId: string | undefined) => {
  const { data, loading, error, refetch } = useCardHolderKycQuery({
    variables: { cardId: cardId ?? "" },
    skip: !cardId,
    fetchPolicy: "no-cache",
    notifyOnNetworkStatusChange: true,
  })

  /** Apollo clears the error while a retry loads, so the loader replaces the failure. */
  const hasFailed = Boolean(error)

  const retry = useCallback(() => {
    // A failed retry lands in `error`, which the screen shows.
    refetch().catch(() => undefined)
  }, [refetch])

  /** Null for each the issuer keeps none of; unknown until the answer arrives. */
  const dateOfBirth = data?.cardHolder.dateOfBirth ?? null
  const address = data?.cardHolder.address ?? null

  return { dateOfBirth, address, loading, hasFailed, retry }
}
