import { WalletCurrency } from "@app/graphql/generated"
import {
  getLastTransferChoice,
  withLastTransferChoice,
} from "@app/store/persistent-state/last-transfer-choice"
import { defaultPersistentState } from "@app/store/persistent-state/state-migrations"
import { DefaultAccountId } from "@app/types/wallet"

const SELF_CUSTODIAL_ID = "self-custodial-account"
const OTHER_SELF_CUSTODIAL_ID = "other-self-custodial-account"

const stateForAccount = (activeAccountId?: string) => ({
  ...defaultPersistentState,
  activeAccountId,
})

describe("getLastTransferChoice", () => {
  it("returns no choice when nothing was ever chosen", () => {
    expect(getLastTransferChoice(stateForAccount(SELF_CUSTODIAL_ID))).toEqual({})
  })

  it("returns the same object identity so consumers can memoize on it", () => {
    const state = stateForAccount(SELF_CUSTODIAL_ID)

    expect(getLastTransferChoice(state)).toBe(getLastTransferChoice(state))
  })

  it("reads the choice stored for the active account", () => {
    const state = {
      ...stateForAccount(SELF_CUSTODIAL_ID),
      lastTransferChoiceByAccountId: {
        [SELF_CUSTODIAL_ID]: { fromCurrency: WalletCurrency.Usd },
        [OTHER_SELF_CUSTODIAL_ID]: { fromCurrency: WalletCurrency.Btc },
      },
    }

    expect(getLastTransferChoice(state).fromCurrency).toBe(WalletCurrency.Usd)
  })

  it("falls back to the custodial slot when no self-custodial account is active", () => {
    const state = {
      ...stateForAccount(undefined),
      lastTransferChoiceByAccountId: {
        [DefaultAccountId.Custodial]: { fromCurrency: WalletCurrency.Usd },
      },
    }

    expect(getLastTransferChoice(state).fromCurrency).toBe(WalletCurrency.Usd)
  })
})

describe("withLastTransferChoice", () => {
  it("records a choice under the active account", () => {
    const next = withLastTransferChoice(stateForAccount(SELF_CUSTODIAL_ID), {
      fromCurrency: WalletCurrency.Usd,
    })

    expect(next.lastTransferChoiceByAccountId).toEqual({
      [SELF_CUSTODIAL_ID]: { fromCurrency: WalletCurrency.Usd },
    })
  })

  it("merges into the account's earlier choices instead of replacing them", () => {
    const first = withLastTransferChoice(stateForAccount(SELF_CUSTODIAL_ID), {
      fromCurrency: WalletCurrency.Usd,
    })
    const second = withLastTransferChoice(first, { inputCurrency: "display" })

    expect(getLastTransferChoice(second)).toEqual({
      fromCurrency: WalletCurrency.Usd,
      inputCurrency: "display",
    })
  })

  it("leaves other accounts' choices alone", () => {
    const state = {
      ...stateForAccount(SELF_CUSTODIAL_ID),
      lastTransferChoiceByAccountId: {
        [OTHER_SELF_CUSTODIAL_ID]: { fromCurrency: WalletCurrency.Btc },
      },
    }

    const next = withLastTransferChoice(state, { fromCurrency: WalletCurrency.Usd })

    expect(next.lastTransferChoiceByAccountId?.[OTHER_SELF_CUSTODIAL_ID]).toEqual({
      fromCurrency: WalletCurrency.Btc,
    })
  })

  it("returns the same state when the choice is unchanged, so nothing is written", () => {
    const state = withLastTransferChoice(stateForAccount(SELF_CUSTODIAL_ID), {
      fromCurrency: WalletCurrency.Usd,
    })

    expect(withLastTransferChoice(state, { fromCurrency: WalletCurrency.Usd })).toBe(
      state,
    )
  })
})
