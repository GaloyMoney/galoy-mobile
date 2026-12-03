import { ApolloClient, gql } from "@apollo/client"
import {
  Network,
  SendAttemptAccountDocument,
  SendAttemptAccountQuery,
  SendAttemptKnownTransactionsDocument,
  SendAttemptKnownTransactionsQuery,
  SendAttemptNetworkDocument,
  SendAttemptNetworkQuery,
} from "@app/graphql/generated"

import type { KnownTransactions } from "./guard"

gql`
  query sendAttemptAccount {
    me {
      id
      defaultAccount {
        id
      }
    }
  }

  query sendAttemptNetwork {
    globals {
      network
    }
  }

  query sendAttemptKnownTransactions {
    me {
      id
      defaultAccount {
        id
        transactions(first: 20) {
          edges {
            node {
              id
              createdAt
            }
          }
        }
      }
    }
  }
`

/** The signed-in account, as the app already holds it, asked for only when it does not. */
export const readAccountId = async (
  client: ApolloClient<object>,
): Promise<string | undefined> => {
  try {
    const { data } = await client.query<SendAttemptAccountQuery>({
      query: SendAttemptAccountDocument,
      fetchPolicy: "cache-first",
    })
    return data?.me?.defaultAccount?.id
  } catch {
    return undefined
  }
}

/** The network the backend runs on, which an invoice's payment hash is read for. */
export const readNetwork = async (
  client: ApolloClient<object>,
): Promise<Network | undefined> => {
  try {
    const { data } = await client.query<SendAttemptNetworkQuery>({
      query: SendAttemptNetworkDocument,
      fetchPolicy: "cache-first",
    })
    return data?.globals?.network
  } catch {
    return undefined
  }
}

const NONE_KNOWN: KnownTransactions = { ids: [] }

/** The account's latest transactions as the app holds them now, without asking: none
 *  when it holds none. */
export const readKnownTransactions = (
  client: ApolloClient<object>,
): KnownTransactions => {
  try {
    const data = client.readQuery<SendAttemptKnownTransactionsQuery>({
      query: SendAttemptKnownTransactionsDocument,
    })
    const nodes =
      data?.me?.defaultAccount?.transactions?.edges?.map(({ node }) => node) ?? []
    if (nodes.length === 0) return NONE_KNOWN
    return {
      ids: nodes.map(({ id }) => id),
      newestCreatedAtSec: Math.max(...nodes.map(({ createdAt }) => createdAt)),
    }
  } catch {
    return NONE_KNOWN
  }
}
