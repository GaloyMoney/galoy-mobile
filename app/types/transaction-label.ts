/**
 * The private label a user gives a payment ("Add note to self"). Never sent with the
 * payment and never shown to the other side: only the account that wrote it reads it.
 */

/** The longest label the field accepts and a store keeps. */
export const TRANSACTION_LABEL_MAX_LENGTH = 140

/**
 * Where an account's labels live. Self-custodial keeps them encrypted on this device
 * (`app/self-custodial/adapters/transaction-label.ts`); custodial has no store until the
 * backend saves them, so its label lasts only while the screen is open.
 */
export type TransactionLabelStore = {
  /** The label, "" when there is none, or undefined when the store can't be read now. */
  load: (txId: string) => Promise<string | undefined>
  /** The label without waiting, when the store already holds it in memory; else undefined. */
  cached: (txId: string) => string | undefined
  /** Whether the label was stored. An empty label removes it. */
  save: (txId: string, label: string) => Promise<boolean>
}
