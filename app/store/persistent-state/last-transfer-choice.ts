import type { WalletCurrency } from "@app/graphql/generated"

import { resolveAccountKey } from "./account-key"
import { PersistentState } from "./state-migrations"

/** The currency a Transfer amount was last typed in: a balance's, or the display currency.
 *  Kept as a currency rather than a field, since flipping the direction moves a balance's
 *  field from the top row to the bottom one. */
export type TransferInputCurrency = WalletCurrency | "display"

export type LastTransferChoice = {
  /** The balance Transfer last moved money out of; the other one receives. */
  fromCurrency?: WalletCurrency
  inputCurrency?: TransferInputCurrency
}

/** Module-level fallback so consumers can memoize on the object identity. */
const NO_CHOICE: LastTransferChoice = {}

/**
 * The direction and input currency the active account last left Transfer on. Kept per
 * account, since a custodial and a self-custodial account hold different balances. The
 * screen still checks the choice against the balances before opening on it: these are
 * preferences, not overrides.
 */
export const getLastTransferChoice = (state: PersistentState): LastTransferChoice =>
  state.lastTransferChoiceByAccountId?.[resolveAccountKey(state)] ?? NO_CHOICE

/** Merges `choice` into the active account's record. Returns `state` itself when nothing
 *  changes, so a repeated choice does not write the store again. */
export const withLastTransferChoice = (
  state: PersistentState,
  choice: LastTransferChoice,
): PersistentState => {
  const key = resolveAccountKey(state)
  const current = state.lastTransferChoiceByAccountId?.[key] ?? NO_CHOICE
  const next = { ...current, ...choice }
  const changed = (Object.keys(choice) as (keyof LastTransferChoice)[]).some(
    (field) => current[field] !== next[field],
  )
  if (!changed) return state

  return {
    ...state,
    lastTransferChoiceByAccountId: {
      ...state.lastTransferChoiceByAccountId,
      [key]: next,
    },
  }
}
