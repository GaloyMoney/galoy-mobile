import { useCallback } from "react"

import { usePreferredAmountCurrencyQuery } from "@app/graphql/generated"
import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  getPreferredAmountCurrency,
  PreferredAmountCurrency,
  withPreferredAmountCurrency,
} from "@app/store/persistent-state/preferred-amount-currency"

const isPreferredAmountCurrency = (
  value: string | null | undefined,
): value is PreferredAmountCurrency =>
  value === PreferredAmountCurrency.Display || value === PreferredAmountCurrency.Default

/**
 * The keypad currency Send and Receive open in, and the setter they save a swap with.
 * Kept in persistent state, so it survives a restart for every account type. Until the
 * account chooses here, a choice an older build left on the Apollo cache still counts:
 * that cache is restored only for the custodial session that wrote it.
 */
export const usePreferredAmountCurrency = () => {
  const { persistentState, updateState } = usePersistentStateContext()
  const { data: legacyData } = usePreferredAmountCurrencyQuery()
  const legacyCurrency = legacyData?.preferredAmountCurrency

  const preferredAmountCurrency =
    getPreferredAmountCurrency(persistentState) ??
    (isPreferredAmountCurrency(legacyCurrency) ? legacyCurrency : undefined)

  const savePreferredAmountCurrency = useCallback(
    (currency: PreferredAmountCurrency) =>
      updateState((prev) => prev && withPreferredAmountCurrency(prev, currency)),
    [updateState],
  )

  return { preferredAmountCurrency, savePreferredAmountCurrency }
}
