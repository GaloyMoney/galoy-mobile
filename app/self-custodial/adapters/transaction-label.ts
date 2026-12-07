import { type TransactionLabelStore } from "@app/types/transaction-label"

import {
  peekTransactionLabels,
  readTransactionLabels,
  type TransactionLabels,
  writeTransactionLabel,
} from "../storage/transaction-labels"

/** Only the map's own text: an id like "constructor" must not read the object's prototype. */
const labelOf = (labels: TransactionLabels | undefined, txId: string) => {
  if (!labels) return undefined
  const label = Object.prototype.hasOwnProperty.call(labels, txId) ? labels[txId] : ""
  return typeof label === "string" ? label : ""
}

/** A {@link TransactionLabelStore} over the account's encrypted labels on this device. */
export const createSelfCustodialTransactionLabelStore = (
  accountId: string,
): TransactionLabelStore => ({
  load: async (txId) => labelOf(await readTransactionLabels(accountId), txId),
  cached: (txId) => labelOf(peekTransactionLabels(accountId), txId),
  save: (txId, label) => writeTransactionLabel(accountId, txId, label),
})
