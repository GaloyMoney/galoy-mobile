import React, { PropsWithChildren } from "react"
import { AppState } from "react-native"
import { MockedProvider, MockedResponse } from "@apollo/client/testing"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { createCache } from "@app/graphql/cache"
import { LanguageDocument, UserUpdateLanguageDocument } from "@app/graphql/generated"
import { IsAuthedContextProvider } from "@app/graphql/is-authed-context"
import {
  AccountRegistryContext,
  AccountRegistryResult,
  createCustodialDescriptor,
} from "@app/hooks/use-account-registry"
import { useEffectiveLanguage } from "@app/hooks/use-effective-language"
import { usePhoneLanguageSync } from "@app/hooks/use-phone-language-sync"
import { PersistentStateContext } from "@app/store/persistent-state"
import { getPhoneLanguageSent } from "@app/store/persistent-state/phone-language-sent"
import { PersistentState } from "@app/store/persistent-state/state-migrations"

let mockPhoneLanguage = "es"
jest.mock("@app/utils/locale-detector", () => ({
  ...jest.requireActual("@app/utils/locale-detector"),
  detectDefaultLocale: () => mockPhoneLanguage,
}))

jest.mock("@app/utils/error-logging", () => ({ reportError: jest.fn() }))

const USER_ID = "user-1"
/** Long enough for the other write to be asked for while this one is on its way. */
const ON_ITS_WAY_MS = 40

const custodialAccount = { ...createCustodialDescriptor("Blink"), selected: true }
const registry: AccountRegistryResult = {
  accounts: [custodialAccount],
  activeAccount: custodialAccount,
  selfCustodialEntries: [],
  loading: false,
  setActiveAccountId: () => {},
  reloadSelfCustodialAccounts: async () => {},
}

const baseState: PersistentState = {
  schemaVersion: 24,
  galoyInstance: { id: "Main" },
  galoyAuthToken: "",
}

/** The persisted state, shared by both hooks and kept as the real provider keeps it. */
let latestState: PersistentState = baseState
const StatefulPersistentState: React.FC<
  PropsWithChildren<{ initial: PersistentState }>
> = ({ children, initial }) => {
  const [persistentState, setPersistentState] = React.useState(initial)
  latestState = persistentState
  const updateState = React.useCallback(
    (update: (state: PersistentState | undefined) => PersistentState | undefined) =>
      setPersistentState((prev) => update(prev) ?? prev),
    [],
  )
  return (
    <PersistentStateContext.Provider
      value={{
        persistentState,
        updateState,
        resetState: () => {},
        clearToken: async () => true,
      }}
    >
      {children}
    </PersistentStateContext.Provider>
  )
}

const member = (language: string) => ({ __typename: "User", id: USER_ID, language })

/** The cache as a previous launch left it on disk. */
const restoredCache = (language: string) => {
  const cache = createCache()
  cache.writeQuery({ query: LanguageDocument, data: { me: member(language) } })
  return cache
}

const coreReads = (language: string, delay = 0): MockedResponse => ({
  request: { query: LanguageDocument },
  result: { data: { me: member(language) } },
  delay,
})

const coreSaves = (language: string, delay = 0) => {
  const save = jest.fn(() => ({
    data: {
      userUpdateLanguage: {
        __typename: "UserUpdateLanguagePayload",
        errors: [],
        user: member(language),
      },
    },
  }))
  const response: MockedResponse = {
    request: { query: UserUpdateLanguageDocument, variables: { input: { language } } },
    result: save,
    delay,
  }
  return { save, response }
}

const mountBoth = ({
  cachedLanguage,
  state,
  mocks,
}: {
  cachedLanguage: string
  state: PersistentState
  mocks: MockedResponse[]
}) => {
  const cache = restoredCache(cachedLanguage)
  const wrapper: React.FC<PropsWithChildren> = ({ children }) => (
    <MockedProvider cache={cache} mocks={mocks}>
      <IsAuthedContextProvider value={true}>
        <AccountRegistryContext.Provider value={registry}>
          <StatefulPersistentState initial={state}>{children}</StatefulPersistentState>
        </AccountRegistryContext.Provider>
      </IsAuthedContextProvider>
    </MockedProvider>
  )
  return renderHook(
    () => {
      const effective = useEffectiveLanguage()
      usePhoneLanguageSync()
      return effective
    },
    { wrapper },
  )
}

const sentFor = (language: string): PersistentState => ({
  ...baseState,
  phoneLanguageSentByUserId: { [USER_ID]: language },
})

describe("a pick and the phone-language sync, on the app's cache", () => {
  beforeEach(() => {
    mockPhoneLanguage = "es"
    latestState = baseState
    jest
      .spyOn(AppState, "addEventListener")
      .mockReturnValue({ remove: jest.fn() } as never)
  })

  afterEach(() => jest.restoreAllMocks())

  /** This phone sent Spanish, another phone picked French since, and this one comes back
   *  in German. The restored cache still reads Spanish, which alone would read Default. */
  it("leaves a pick made on another phone that the restored cache doesn't know of", async () => {
    mockPhoneLanguage = "de"
    const german = coreSaves("de")
    const { result } = mountBoth({
      cachedLanguage: "es",
      state: sentFor("es"),
      mocks: [coreReads("fr"), german.response],
    })

    await waitFor(() => expect(result.current.language).toBe("fr"))
    expect(german.save).not.toHaveBeenCalled()
    expect(getPhoneLanguageSent(latestState, USER_ID)).toBe("es")
  })

  it("sends the phone's language once core confirms the member is still on Default", async () => {
    const spanish = coreSaves("es")
    mountBoth({
      cachedLanguage: "",
      state: baseState,
      mocks: [coreReads(""), spanish.response],
    })

    await waitFor(() => expect(getPhoneLanguageSent(latestState, USER_ID)).toBe("es"))
    expect(spanish.save).toHaveBeenCalledTimes(1)
  })

  const picks = [
    { label: "another language", picked: "fr" },
    { label: "the same language", picked: "es" },
  ]

  /** The pick's save is listed after the sync's, so with the same language the sync's
   *  request takes the first and the pick the second. */
  picks.forEach(({ label, picked }) => {
    it(`sends nothing once ${label} is picked while core is being asked`, async () => {
      const spanish = coreSaves("es")
      const pick = coreSaves(picked)
      const { result } = mountBoth({
        cachedLanguage: "",
        state: baseState,
        mocks: [coreReads("", ON_ITS_WAY_MS), spanish.response, pick.response],
      })

      await act(async () => {
        await result.current.setLanguage(picked)
      })

      await waitFor(() => expect(result.current.language).toBe(picked))
      const saveCount = spanish.save.mock.calls.length + pick.save.mock.calls.length
      expect(saveCount).toBe(1)
      expect(getPhoneLanguageSent(latestState, USER_ID)).toBeNull()
    })

    it(`sends ${label}, picked while the phone's is on its way, after it and keeps it a pick`, async () => {
      const spanish = coreSaves("es", ON_ITS_WAY_MS)
      const pick = coreSaves(picked)
      const { result } = mountBoth({
        cachedLanguage: "",
        state: baseState,
        mocks: [coreReads(""), spanish.response, pick.response],
      })
      await waitFor(() => expect(spanish.save).toHaveBeenCalledTimes(1))

      await act(async () => {
        await result.current.setLanguage(picked)
      })

      expect(pick.save).toHaveBeenCalledTimes(1)
      expect(spanish.save.mock.invocationCallOrder[0]).toBeLessThan(
        pick.save.mock.invocationCallOrder[0],
      )
      await waitFor(() => expect(result.current.language).toBe(picked))
      expect(getPhoneLanguageSent(latestState, USER_ID)).toBeNull()
    })
  })
})
