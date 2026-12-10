import { gql } from "@apollo/client"

import { useIsAuthed } from "@app/graphql/is-authed-context"
import { ApplicationStatus, CardType, useCardQuery } from "@app/graphql/generated"
import { activationCards, isCardUsable } from "@app/utils/card-activation"

gql`
  query card {
    me {
      id
      defaultAccount {
        id
        ... on ConsumerAccount {
          cards {
            id
            lastFour
            cardType
            status
            createdAt
            dailyLimitCents
            monthlyLimitCents
          }
          cardConsumerApplications {
            id
            applicationStatus
          }
        }
      }
    }
  }
`

export const useCardData = ({ skip = false }: { skip?: boolean } = {}) => {
  const isAuthed = useIsAuthed()

  const { data, loading, error, refetch } = useCardQuery({
    skip: !isAuthed || skip,
    fetchPolicy: "network-only",
    nextFetchPolicy: "cache-first",
  })

  /** False until the query answers, so a first lookup that fails is never read as an
   *  account without a card. Apollo keeps the last answer when a later fetch fails. */
  const hasLoaded = data !== undefined
  const account = data?.me?.defaultAccount

  const cards = account?.cards
  /** The card the member pays with, the one Home's Card line and the card screens show:
   *  the newest usable one, so a newer row blink-card gave up on, or a physical card
   *  still waiting for its PIN, never hides it. */
  const usableCard = cards?.find(({ status }) => isCardUsable(status))
  /** With no usable card, the newest one, so the card screens can say it can't be used. */
  const card = usableCard ?? cards?.[0]
  /** A failed order or a canceled card is no card to hold or to set a PIN on. */
  const liveCards = activationCards(cards ?? [])
  const hasPhysicalCard = liveCards.some((c) => c.cardType === CardType.Physical)
  /** The card a PIN goes on: the newest one blink-card has not given up on. */
  const pinCard = liveCards[0]

  const applicationId =
    account?.cardConsumerApplications?.find(
      (a) => a.applicationStatus === ApplicationStatus.Approved,
    )?.id ?? null

  return {
    card,
    usableCard,
    cards,
    pinCard,
    hasPhysicalCard,
    applicationId,
    hasLoaded,
    loading,
    error,
    refetch,
  }
}
