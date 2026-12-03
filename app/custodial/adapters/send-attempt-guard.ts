import { ApolloClient } from "@apollo/client"
import { isIdempotencyConflict } from "@app/graphql/is-idempotency-conflict"
import { serverNowMs } from "@app/graphql/server-time"
import type { SendAttemptGuard, SendAttemptReconciler } from "@app/types/send-attempt"

import {
  readAccountId,
  readKnownTransactions,
  readNetwork,
} from "../send-attempts/account-reads"
import { GuardDeps, guardSendWith, reconcileWith } from "../send-attempts/guard"
import { lookUpSendAttempt } from "../send-attempts/ledger-lookup"
import { sendAttemptStoreFor } from "../send-attempts/store"
import { destinationTurns } from "../send-attempts/turns"

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** The account, its history and the server's clock, read through the backend the client
 *  talks to; the attempts kept on the device, in the turns every custodial send takes. */
const custodialDepsOf = (client: ApolloClient<object>): GuardDeps => ({
  accountId: () => readAccountId(client),
  network: () => readNetwork(client),
  knownTransactions: () => readKnownTransactions(client),
  lookUp: (attempt) => lookUpSendAttempt(client, attempt),
  storeFor: (accountId) => sendAttemptStoreFor(accountId),
  serverNowMs: () => serverNowMs(),
  nowMs: () => Date.now(),
  wait,
  isIdempotencyConflict,
  turns: destinationTurns,
})

/** The custodial send guard. */
export const createCustodialSendAttemptGuard = (
  client: ApolloClient<object>,
): SendAttemptGuard => guardSendWith(custodialDepsOf(client))

/** Reconciles the custodial attempts with the history, through the same reads and store
 *  as the guard, so both tell an attempt's outcome alike. */
export const createCustodialSendAttemptReconciler = (
  client: ApolloClient<object>,
): SendAttemptReconciler => reconcileWith(custodialDepsOf(client))
