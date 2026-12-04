/**
 * The card's transaction list against the app's real cache and no network, as the
 * dashboard opens on a cache an older app persisted, before any refresh answers.
 */
import React from "react"
import { ApolloClient, ApolloLink, ApolloProvider, Observable, gql } from "@apollo/client"
import { act, renderHook } from "@testing-library/react-native"

import { createCache } from "@app/graphql/cache"
import { useCardTransactions } from "@app/screens/card-screen/card-dashboard-screen/hooks/use-card-transactions"

jest.mock("@app/graphql/is-authed-context", () => ({
  ...jest.requireActual("@app/graphql/is-authed-context"),
  useIsAuthed: () => true,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: { common: { today: () => "Today", yesterday: () => "Yesterday" } },
    locale: "en",
  }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatCurrency: ({ amountInMajorUnits }: { amountInMajorUnits: number }) =>
      `$${amountInMajorUnits.toFixed(2)}`,
  }),
}))

jest.mock("@app/components/transaction-date/transaction-date", () => ({
  formatDateForTransaction: () => "2 hours ago",
}))

/** The list as an app from before blink-card's newer fields asked for it and cached it. */
const PRE_UPGRADE_LIST = gql`
  query cardTransactionsPaginated($cardId: ID!, $first: Int!, $after: String) {
    cardTransactionsPaginated(cardId: $cardId, first: $first, after: $after) {
      edges {
        cursor
        node {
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
          cardId
        }
      }
      pageInfo {
        endCursor
        hasNextPage
        hasPreviousPage
        startCursor
      }
    }
  }
`

const preUpgradeList = {
  cardTransactionsPaginated: {
    __typename: "CardTransactionConnection",
    edges: [
      {
        __typename: "CardTransactionEdge",
        cursor: "cursor-1",
        node: {
          __typename: "CardTransaction",
          id: "tx-1",
          amount: 1234,
          currency: "USD",
          merchantName: "Corner Store",
          merchantCategory: "Grocery",
          enrichedMerchantCategory: null,
          merchantCategoryCode: "5411",
          merchantCity: "Austin",
          merchantCountry: "US",
          status: "COMPLETED",
          createdAt: new Date().toISOString(),
          cardId: "card-1",
        },
      },
    ],
    pageInfo: {
      __typename: "PageInfo",
      endCursor: "cursor-1",
      hasNextPage: false,
      hasPreviousPage: false,
      startCursor: "cursor-1",
    },
  },
}

/** No network: every request stays pending, as offline. */
const offlineLink = new ApolloLink(() => new Observable(() => undefined))

describe("useCardTransactions on a cache an older app persisted", () => {
  it("shows the cached history while offline", async () => {
    const cache = createCache()
    cache.writeQuery({
      query: PRE_UPGRADE_LIST,
      variables: { cardId: "card-1", first: 20 },
      data: preUpgradeList,
    })
    const client = new ApolloClient({ cache, link: offlineLink })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApolloProvider client={client}>{children}</ApolloProvider>
    )

    const { result } = renderHook(() => useCardTransactions("card-1"), { wrapper })
    await act(async () => {})

    expect(JSON.stringify(result.current.transactions)).toContain("Corner Store")
  })
})
