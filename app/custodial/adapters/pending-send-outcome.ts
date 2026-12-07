import { ApolloClient } from "@apollo/client"
import {
  SendAttemptByPaymentHashDocument,
  SendAttemptByPaymentHashQuery,
  SendAttemptByPaymentHashQueryVariables,
  SendAttemptTransactionFragment,
  TxDirection,
  TxStatus,
} from "@app/graphql/generated"
import type {
  PendingSendLookup,
  PendingSendOutcome,
  PendingSendWatch,
} from "@app/types/pending-send"

import { readNetwork } from "../send-attempts/account-reads"
import { paymentHashOf } from "../send-attempts/guard"

const STILL_PENDING: PendingSendOutcome = { kind: "pending" }

/**
 * What the sends found for the invoice's payment hash say: one that went out settled it,
 * one still on its way keeps it pending, and only failed ones mean it failed. A failed
 * payment's send stays in the history with its status, so nothing found is no answer.
 */
export const outcomeOf = (
  transactions: ReadonlyArray<SendAttemptTransactionFragment>,
): PendingSendOutcome => {
  const sends = transactions.filter((tx) => tx.direction === TxDirection.Send)
  const settled = sends.find((tx) => tx.status === TxStatus.Success)
  if (settled) return { kind: "settled", createdAt: settled.createdAt }
  if (sends.some((tx) => tx.status === TxStatus.Pending)) return STILL_PENDING
  if (sends.some((tx) => tx.status === TxStatus.Failure)) return { kind: "failed" }
  return STILL_PENDING
}

const lookUp = async (
  client: ApolloClient<object>,
  { paymentRequest, sendingWalletId }: PendingSendWatch,
): Promise<PendingSendOutcome> => {
  const network = await readNetwork(client)
  const paymentHash = network && paymentHashOf(paymentRequest, network)
  if (!paymentHash) return STILL_PENDING
  const { data } = await client.query<
    SendAttemptByPaymentHashQuery,
    SendAttemptByPaymentHashQueryVariables
  >({
    query: SendAttemptByPaymentHashDocument,
    variables: { walletId: sendingWalletId, paymentHash },
    fetchPolicy: "no-cache",
  })
  const transactions = data?.me?.defaultAccount?.walletById?.transactionsByPaymentHash
  return transactions ? outcomeOf(transactions) : STILL_PENDING
}

/** Reads a pending custodial send's outcome from the history of the wallet it left from,
 *  never a cached copy. */
export const createCustodialPendingSendLookup =
  (client: ApolloClient<object>): PendingSendLookup =>
  (watch) =>
    lookUp(client, watch).catch(() => STILL_PENDING)
