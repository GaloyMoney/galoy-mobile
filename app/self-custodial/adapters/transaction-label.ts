import { type TransactionLabelStore } from "@app/types/transaction-label"

import {
  peekTransactionLabels,
  readTransactionLabels,
  writeTransactionLabel,
} from "../storage/transaction-labels"

/** A {@link TransactionLabelStore} over the account's encrypted labels on this device. */
export const createSelfCustodialTransactionLabelStore = (
  accountId: string,
): TransactionLabelStore => ({
  load: async (txId) => {
    const labels = await readTransactionLabels(accountId)
    return labels ? labels[txId] ?? "" : undefined
  },
  cached: (txId) => {
    const labels = peekTransactionLabels(accountId)
    return labels ? labels[txId] ?? "" : undefined
  },
  save: (txId, label) => writeTransactionLabel(accountId, txId, label),
})
