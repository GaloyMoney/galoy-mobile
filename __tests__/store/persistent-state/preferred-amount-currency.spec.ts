import {
  getPreferredAmountCurrency,
  PreferredAmountCurrency,
  withPreferredAmountCurrency,
} from "@app/store/persistent-state/preferred-amount-currency"
import { defaultPersistentState } from "@app/store/persistent-state/state-migrations"
import { DefaultAccountId } from "@app/types/wallet"

const SELF_CUSTODIAL_ID = "self-custodial-account"

const stateForAccount = (activeAccountId?: string) => ({
  ...defaultPersistentState,
  activeAccountId,
})

describe("getPreferredAmountCurrency", () => {
  it("is undefined when nothing was ever chosen", () => {
    expect(getPreferredAmountCurrency(stateForAccount(SELF_CUSTODIAL_ID))).toBeUndefined()
  })

  it("falls back to the custodial slot when no self-custodial account is active", () => {
    const state = {
      ...stateForAccount(undefined),
      preferredAmountCurrencyByAccountId: {
        [DefaultAccountId.Custodial]: PreferredAmountCurrency.Default,
      },
    }

    expect(getPreferredAmountCurrency(state)).toBe(PreferredAmountCurrency.Default)
  })
})

describe("withPreferredAmountCurrency", () => {
  it("records the choice under the active account and leaves others alone", () => {
    const state = {
      ...stateForAccount(SELF_CUSTODIAL_ID),
      preferredAmountCurrencyByAccountId: {
        [DefaultAccountId.Custodial]: PreferredAmountCurrency.Display,
      },
    }

    const next = withPreferredAmountCurrency(state, PreferredAmountCurrency.Default)

    expect(next.preferredAmountCurrencyByAccountId).toEqual({
      [DefaultAccountId.Custodial]: PreferredAmountCurrency.Display,
      [SELF_CUSTODIAL_ID]: PreferredAmountCurrency.Default,
    })
  })

  it("returns the same state when the choice is unchanged, so nothing is written", () => {
    const state = withPreferredAmountCurrency(
      stateForAccount(SELF_CUSTODIAL_ID),
      PreferredAmountCurrency.Default,
    )

    expect(withPreferredAmountCurrency(state, PreferredAmountCurrency.Default)).toBe(
      state,
    )
  })
})
