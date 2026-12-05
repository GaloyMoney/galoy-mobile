import { ApolloClient, gql } from "@apollo/client"
import {
  SendAttemptByPaymentHashDocument,
  SendAttemptByPaymentHashQuery,
  SendAttemptByPaymentHashQueryVariables,
  SendAttemptsFromWalletDocument,
  SendAttemptsFromWalletQuery,
  SendAttemptsFromWalletQueryVariables,
  SendAttemptsToAddressDocument,
  SendAttemptsToAddressQuery,
  SendAttemptsToAddressQueryVariables,
  SendAttemptTransactionFragment,
  TxDirection,
  TxStatus,
} from "@app/graphql/generated"
import type { FoundPayment } from "@app/types/send-attempt"

import type { AttemptFinder, CustodialSendAttempt } from "./storage"

gql`
  fragment SendAttemptTransaction on Transaction {
    id
    status
    direction
    createdAt
    initiationVia {
      ... on InitiationViaIntraLedger {
        counterPartyWalletId
        counterPartyUsername
      }
    }
  }

  query sendAttemptByPaymentHash($walletId: WalletId!, $paymentHash: PaymentHash!) {
    me {
      id
      defaultAccount {
        id
        walletById(walletId: $walletId) {
          id
          transactionsByPaymentHash(paymentHash: $paymentHash) {
            ...SendAttemptTransaction
          }
        }
      }
    }
  }

  query sendAttemptsToAddress(
    $walletId: WalletId!
    $address: OnChainAddress!
    $first: Int
    $after: String
  ) {
    me {
      id
      defaultAccount {
        id
        walletById(walletId: $walletId) {
          id
          transactionsByAddress(address: $address, first: $first, after: $after) {
            pageInfo {
              hasNextPage
              endCursor
            }
            edges {
              node {
                ...SendAttemptTransaction
              }
            }
          }
        }
      }
    }
  }

  query sendAttemptsFromWallet($walletIds: [WalletId!], $first: Int, $after: String) {
    me {
      id
      defaultAccount {
        id
        transactions(first: $first, after: $after, walletIds: $walletIds) {
          pageInfo {
            hasNextPage
            endCursor
          }
          edges {
            node {
              ...SendAttemptTransaction
            }
          }
        }
      }
    }
  }
`

/**
 * What the wallet's history says of an attempt: its payment found, read to before the
 * attempt without it, or not readable (a request that failed, or more sends since the
 * attempt than a look reads).
 */
export type LedgerLookup =
  | { status: "found"; payment: FoundPayment }
  | { status: "notFound" }
  | { status: "unreadable" }

/** How many transactions a page asks for, and how many pages a look reads at most. */
export const LOOKUP_PAGE_SIZE = 50
export const LOOKUP_MAX_PAGES = 4

const NOT_FOUND: LedgerLookup = { status: "notFound" }
const UNREADABLE: LedgerLookup = { status: "unreadable" }

type Page = {
  transactions: ReadonlyArray<SendAttemptTransactionFragment>
  hasNextPage: boolean
  endCursor?: string | null
}

type Connection = {
  pageInfo: { hasNextPage: boolean; endCursor?: string | null }
  edges?: ReadonlyArray<{ node: SendAttemptTransactionFragment }> | null
}

const pageOf = (connection: Connection | null | undefined): Page | undefined => {
  if (!connection) return undefined
  return {
    transactions: (connection.edges ?? []).map(({ node }) => node),
    hasNextPage: connection.pageInfo.hasNextPage,
    endCursor: connection.pageInfo.endCursor,
  }
}

const isOutgoing = (tx: SendAttemptTransactionFragment): boolean =>
  tx.direction === TxDirection.Send

/** Made after the attempt first went out: stamped no earlier than it could be, and none
 *  of what the account already held then. */
const isMadeSince =
  (attempt: CustodialSendAttempt) =>
  (tx: SendAttemptTransactionFragment): boolean => {
    const isLateEnough = tx.createdAt >= attempt.lookBackFromSec
    const wasKnown = attempt.knownTransactionIds.includes(tx.id)
    return isLateEnough && !wasKnown
  }

const isToUser =
  ({ recipientWalletId, username }: { recipientWalletId: string; username: string }) =>
  (tx: SendAttemptTransactionFragment): boolean => {
    const via = tx.initiationVia
    if (via?.__typename !== "InitiationViaIntraLedger") return false
    const isToWallet = via.counterPartyWalletId === recipientWalletId
    const isToUsername =
      via.counterPartyUsername?.toLowerCase() === username.toLowerCase()
    return isToWallet || isToUsername
  }

/** Only a send that went out or is on its way paid, one that failed was given back; the
 *  one that went out wins over one still on its way. */
const foundAmong = (
  transactions: ReadonlyArray<SendAttemptTransactionFragment>,
): LedgerLookup => {
  const sends = transactions.filter(isOutgoing)
  const found =
    sends.find((tx) => tx.status === TxStatus.Success) ??
    sends.find((tx) => tx.status === TxStatus.Pending)
  if (!found) return NOT_FOUND
  const hasSettled = found.status === TxStatus.Success
  return {
    status: "found",
    payment: {
      transactionId: found.id,
      status: hasSettled ? "SUCCESS" : "PENDING",
      createdAt: found.createdAt,
    },
  }
}

/**
 * Reads pages newest first until one reaches back before the attempt, or the history
 * ends. Past the most it reads, the attempt's payment could still be further back, so the
 * history is not readable for it.
 */
const readSince = async (
  attempt: CustodialSendAttempt,
  fetchPage: (after: string | undefined) => Promise<Page | undefined>,
  matches: (tx: SendAttemptTransactionFragment) => boolean,
): Promise<LedgerLookup> => {
  const candidates: SendAttemptTransactionFragment[] = []
  let after: string | undefined
  for (let read = 0; read < LOOKUP_MAX_PAGES; read += 1) {
    const page = await fetchPage(after)
    if (!page) return UNREADABLE
    candidates.push(...page.transactions.filter(matches))
    const oldest = page.transactions[page.transactions.length - 1]
    const reachesBefore =
      oldest !== undefined && oldest.createdAt < attempt.lookBackFromSec
    /** The history ends where there is no next page, or no cursor to read it from. */
    const nextCursor = page.hasNextPage ? page.endCursor : undefined
    if (reachesBefore || !nextCursor) return foundAmong(candidates)
    after = nextCursor
  }
  return UNREADABLE
}

const lookByPaymentHash = async (
  client: ApolloClient<object>,
  attempt: CustodialSendAttempt,
  paymentHash: string,
): Promise<LedgerLookup> => {
  const { data } = await client.query<
    SendAttemptByPaymentHashQuery,
    SendAttemptByPaymentHashQueryVariables
  >({
    query: SendAttemptByPaymentHashDocument,
    variables: { walletId: attempt.sendingWalletId, paymentHash },
    fetchPolicy: "no-cache",
  })
  const transactions = data?.me?.defaultAccount?.walletById?.transactionsByPaymentHash
  if (!transactions) return UNREADABLE
  return foundAmong(transactions)
}

const lookByAddress = (
  client: ApolloClient<object>,
  attempt: CustodialSendAttempt,
  address: string,
): Promise<LedgerLookup> =>
  readSince(
    attempt,
    async (after) => {
      const { data } = await client.query<
        SendAttemptsToAddressQuery,
        SendAttemptsToAddressQueryVariables
      >({
        query: SendAttemptsToAddressDocument,
        variables: {
          walletId: attempt.sendingWalletId,
          address,
          first: LOOKUP_PAGE_SIZE,
          after,
        },
        fetchPolicy: "no-cache",
      })
      return pageOf(data?.me?.defaultAccount?.walletById?.transactionsByAddress)
    },
    isMadeSince(attempt),
  )

const lookByUser = (
  client: ApolloClient<object>,
  attempt: CustodialSendAttempt,
  user: { recipientWalletId: string; username: string },
): Promise<LedgerLookup> => {
  const isNew = isMadeSince(attempt)
  const isToRecipient = isToUser(user)
  return readSince(
    attempt,
    async (after) => {
      const { data } = await client.query<
        SendAttemptsFromWalletQuery,
        SendAttemptsFromWalletQueryVariables
      >({
        query: SendAttemptsFromWalletDocument,
        variables: {
          walletIds: [attempt.sendingWalletId],
          first: LOOKUP_PAGE_SIZE,
          after,
        },
        fetchPolicy: "no-cache",
      })
      return pageOf(data?.me?.defaultAccount?.transactions)
    },
    (tx) => isNew(tx) && isToRecipient(tx),
  )
}

const lookFor = (
  client: ApolloClient<object>,
  attempt: CustodialSendAttempt,
  finder: AttemptFinder,
): Promise<LedgerLookup> => {
  switch (finder.kind) {
    case "paymentHash":
      return lookByPaymentHash(client, attempt, finder.paymentHash)
    case "address":
      return lookByAddress(client, attempt, finder.address)
    case "user":
      return lookByUser(client, attempt, finder)
  }
}

/**
 * Looks for an attempt's payment in the history of the wallet it left from, never a
 * cached copy. A request that fails is no answer, so the history reads as not readable.
 */
export const lookUpSendAttempt = (
  client: ApolloClient<object>,
  attempt: CustodialSendAttempt,
): Promise<LedgerLookup> =>
  lookFor(client, attempt, attempt.finder).catch(() => UNREADABLE)
