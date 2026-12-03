import { ApolloClient } from "@apollo/client"
import { isIdempotencyConflict } from "@app/graphql/is-idempotency-conflict"
import { serverNowMs } from "@app/graphql/server-time"
import type { SendAttemptGuard } from "@app/types/send-attempt"

import {
  readAccountId,
  readKnownTransactions,
  readNetwork,
} from "../send-attempts/account-reads"
import { guardSendWith } from "../send-attempts/guard"
import { lookUpSendAttempt } from "../send-attempts/ledger-lookup"
import { sendAttemptStoreFor } from "../send-attempts/store"
import { destinationTurns } from "../send-attempts/turns"

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

/** The custodial send guard, reading the account, its history and the server's clock
 *  through the backend the client talks to. */
export const createCustodialSendAttemptGuard = (
  client: ApolloClient<object>,
): SendAttemptGuard =>
  guardSendWith({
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
