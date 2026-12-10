import { InMemoryCache, gql } from "@apollo/client"
import { relayStylePagination } from "@apollo/client/utilities"

gql`
  query realtimePrice {
    me {
      id
      defaultAccount {
        id
        realtimePrice {
          btcSatPrice {
            base
            offset
          }
          denominatorCurrency
          id
          timestamp
          usdCentPrice {
            base
            offset
          }
        }
      }
    }
  }

  query realtimePriceUnauthed($currency: DisplayCurrency) {
    realtimePrice(currency: $currency) {
      btcSatPrice {
        base
        offset
      }
      denominatorCurrency
      id
      timestamp
      usdCentPrice {
        base
        offset
      }
    }
  }
`

/** A member's card activation as the cache holds it: it has no id of its own, so it is
 *  stored whole on the account. */
type CachedActivation = { setupCompletedAt?: string | null } | null | undefined

export const createCache = () =>
  new InMemoryCache({
    possibleTypes: {
      // TODO: add other possible types
      Account: ["ConsumerAccount"],
    },
    typePolicies: {
      Globals: {
        // singleton: only cache latest version:
        // https://www.apollographql.com/docs/react/caching/cache-configuration/#customizing-cache-ids
        keyFields: [],
      },
      RealtimePrice: {
        keyFields: [],
      },
      Contact: {
        fields: {
          prettyName: {
            read(_, { readField }) {
              return readField("id") || readField("name")
            },
          },
        },
      },
      UserContact: {
        fields: {
          transactions: relayStylePagination(),
        },
      },
      Earn: {
        fields: {
          completed: {
            read: (value) => value ?? false,
          },
        },
      },
      TxLastSeen: {
        keyFields: ["accountId"],
      },
      CardTransaction: {
        /** What blink-card added later. A transaction an older app cached lacks these,
         *  which reads as unknown, so the cached list and details still show. */
        fields: {
          satsAmount: {
            read: (value) => value ?? null,
          },
          btcRate: {
            read: (value) => value ?? null,
          },
          cardLastFour: {
            read: (value) => value ?? null,
          },
          paymentMethod: {
            read: (value) => value ?? null,
          },
          declineReason: {
            read: (value) => value ?? null,
          },
        },
      },
      ConsumerAccount: {
        fields: {
          /** A completed card activation stays complete, as blink-card keeps it: a read
           *  or a step update sent before the completion that answers after it, still
           *  without its date, must not reopen it. */
          cardActivation: {
            merge: (existing: CachedActivation, incoming: CachedActivation) => {
              const isCompleteInCache = Boolean(existing?.setupCompletedAt)
              const wouldReopen = isCompleteInCache && !incoming?.setupCompletedAt
              return wouldReopen ? existing : incoming
            },
          },
        },
      },
      Card: {
        /** A card's limits and toggles come as whole lists without ids, so the latest
         *  list replaces the cached one, a lifted limit included. */
        fields: {
          spendingLimits: { merge: false },
          spendingToggles: { merge: false },
        },
      },
      Query: {
        fields: {
          // local only fields
          // Legacy: the setting lives in PersistentState now, this is read once on
          // upgrade so users who set it on an older build keep it.
          hideBalance: {
            read: (value) => value ?? false,
          },
          beta: {
            read: (value) => value ?? false,
          },
          countryCode: {
            read: (value) => value ?? "SV",
          },
          region: {
            read: (value) => value ?? null,
          },
          introducingCirclesModalShown: {
            read: (value) => value ?? false,
          },
          innerCircleValue: {
            read: (value) => value ?? -1,
          },
          upgradeModalLastShownAt: {
            read: (value) => value ?? null,
          },
          preferredAmountCurrency: {
            read: (value) => value ?? null,
          },
          deviceSessionCount: {
            read: (value) => value ?? 0,
          },
          cardTransactionsPaginated: relayStylePagination(["cardId"]),
          txLastSeen: {
            keyArgs: ["accountId"],
            read(value, { args }) {
              if (value) return value
              return {
                __typename: "TxLastSeen",
                accountId: args?.accountId || "",
                btcId: "",
                usdId: "",
              }
            },
          },
        },
      },
      Wallet: {
        fields: {
          transactions: relayStylePagination(),
        },
      },
      Account: {
        fields: {
          transactions: relayStylePagination(["walletIds"]),
        },
      },
    },
  })
