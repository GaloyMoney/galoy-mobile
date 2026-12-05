import { act, renderHook } from "@testing-library/react-native"

import { usePreferredAmountCurrency } from "@app/hooks/use-preferred-amount-currency"
import { PreferredAmountCurrency } from "@app/store/persistent-state/preferred-amount-currency"
import { PersistentState } from "@app/store/persistent-state/state-migrations"
import { DefaultAccountId } from "@app/types/wallet"

const mockUpdateState = jest.fn()
let mockPersistentState: PersistentState
let mockLegacyCurrency: string | null | undefined

jest.mock("@app/store/persistent-state", () => ({
  usePersistentStateContext: () => ({
    persistentState: mockPersistentState,
    updateState: mockUpdateState,
  }),
}))

jest.mock("@app/graphql/generated", () => ({
  usePreferredAmountCurrencyQuery: () => ({
    data: { preferredAmountCurrency: mockLegacyCurrency },
  }),
}))

const SELF_CUSTODIAL_ID = "self-custodial-account"

const baseState: PersistentState = {
  schemaVersion: 24,
  galoyInstance: { id: "Main" },
  galoyAuthToken: "",
}

/** Runs the updater the hook handed to `updateState` against a state. */
const applyLastUpdate = (state: PersistentState | undefined) =>
  mockUpdateState.mock.calls[mockUpdateState.mock.calls.length - 1][0](state)

describe("usePreferredAmountCurrency", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPersistentState = { ...baseState }
    mockLegacyCurrency = null
  })

  it("is unset when nothing was ever chosen", () => {
    const { result } = renderHook(() => usePreferredAmountCurrency())

    expect(result.current.preferredAmountCurrency).toBeUndefined()
  })

  it("reads the active account's choice from persistent state", () => {
    mockPersistentState = {
      ...baseState,
      activeAccountId: SELF_CUSTODIAL_ID,
      preferredAmountCurrencyByAccountId: {
        [SELF_CUSTODIAL_ID]: PreferredAmountCurrency.Default,
        [DefaultAccountId.Custodial]: PreferredAmountCurrency.Display,
      },
    }

    const { result } = renderHook(() => usePreferredAmountCurrency())

    expect(result.current.preferredAmountCurrency).toBe(PreferredAmountCurrency.Default)
  })

  it("falls back to an older build's choice on the Apollo cache until one is saved", () => {
    mockLegacyCurrency = PreferredAmountCurrency.Default

    const { result } = renderHook(() => usePreferredAmountCurrency())

    expect(result.current.preferredAmountCurrency).toBe(PreferredAmountCurrency.Default)
  })

  it("prefers the persisted choice over the legacy one", () => {
    mockLegacyCurrency = PreferredAmountCurrency.Default
    mockPersistentState = {
      ...baseState,
      preferredAmountCurrencyByAccountId: {
        [DefaultAccountId.Custodial]: PreferredAmountCurrency.Display,
      },
    }

    const { result } = renderHook(() => usePreferredAmountCurrency())

    expect(result.current.preferredAmountCurrency).toBe(PreferredAmountCurrency.Display)
  })

  it("ignores a legacy value that is not a known currency", () => {
    mockLegacyCurrency = "sats"

    const { result } = renderHook(() => usePreferredAmountCurrency())

    expect(result.current.preferredAmountCurrency).toBeUndefined()
  })

  it("saves the choice under the active account", () => {
    mockPersistentState = { ...baseState, activeAccountId: SELF_CUSTODIAL_ID }
    const { result } = renderHook(() => usePreferredAmountCurrency())

    act(() => result.current.savePreferredAmountCurrency(PreferredAmountCurrency.Default))

    expect(
      applyLastUpdate(mockPersistentState).preferredAmountCurrencyByAccountId,
    ).toEqual({ [SELF_CUSTODIAL_ID]: PreferredAmountCurrency.Default })
  })
})
