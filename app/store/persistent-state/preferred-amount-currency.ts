import { resolveAccountKey } from "./account-key"
import { PersistentState } from "./state-migrations"

/** The currency an amount keypad opens in: the display currency, or the wallet's own
 *  unit (SAT for Bitcoin, USD for Dollar). */
export const PreferredAmountCurrency = {
  Display: "display",
  Default: "default",
} as const
export type PreferredAmountCurrency =
  (typeof PreferredAmountCurrency)[keyof typeof PreferredAmountCurrency]

/**
 * The keypad currency the active account last chose, shared by Send and Receive. Kept
 * per account, since each account has its own display currency. Undefined until a
 * choice is made.
 */
export const getPreferredAmountCurrency = (
  state: PersistentState,
): PreferredAmountCurrency | undefined =>
  state.preferredAmountCurrencyByAccountId?.[resolveAccountKey(state)]

/** Returns `state` itself when the choice is unchanged, so nothing is written again. */
export const withPreferredAmountCurrency = (
  state: PersistentState,
  currency: PreferredAmountCurrency,
): PersistentState => {
  if (getPreferredAmountCurrency(state) === currency) return state

  return {
    ...state,
    preferredAmountCurrencyByAccountId: {
      ...state.preferredAmountCurrencyByAccountId,
      [resolveAccountKey(state)]: currency,
    },
  }
}
