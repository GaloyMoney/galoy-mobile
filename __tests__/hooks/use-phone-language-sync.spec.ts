import { AppState, AppStateStatus } from "react-native"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { usePhoneLanguageSync } from "@app/hooks/use-phone-language-sync"
import { getPhoneLanguageSent } from "@app/store/persistent-state/phone-language-sent"
import { PersistentState } from "@app/store/persistent-state/state-migrations"
import { AccountType } from "@app/types/wallet"
import { languageWrites } from "@app/utils/language-writes"

const mockUseLanguageQuery = jest.fn()
const mockUseLanguageLazyQuery = jest.fn()
const mockReadLanguage = jest.fn()
const mockUpdateLanguage = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  useLanguageQuery: (...args: unknown[]) => mockUseLanguageQuery(...args),
  useLanguageLazyQuery: (...args: unknown[]) => mockUseLanguageLazyQuery(...args),
  useUserUpdateLanguageMutation: () => [mockUpdateLanguage],
}))

let mockIsAuthed = true
jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => mockIsAuthed,
}))

let mockAccountType: AccountType = AccountType.Custodial
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ activeAccount: { type: mockAccountType } }),
}))

let mockPersistentState: PersistentState
const mockUpdateState = jest.fn()
jest.mock("@app/store/persistent-state", () => ({
  usePersistentStateContext: () => ({
    persistentState: mockPersistentState,
    updateState: mockUpdateState,
  }),
}))

let mockPhoneLanguage = "es"
jest.mock("@app/utils/locale-detector", () => ({
  detectDefaultLocale: () => mockPhoneLanguage,
}))

const mockReportError = jest.fn()
jest.mock("@app/utils/error-logging", () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}))

const USER_ID = "user-1"
const OTHER_USER_ID = "user-2"

const languageOf = (language: string, id = USER_ID) => ({
  data: { me: { id, language } },
})

/** What the app has cached for the member. */
const cacheHolds = (language: string, id = USER_ID) =>
  mockUseLanguageQuery.mockReturnValue(languageOf(language, id))

/** What core answers when the app asks it over the network. */
const coreAnswers = (language: string, id = USER_ID) =>
  mockReadLanguage.mockResolvedValue(languageOf(language, id))

/** The cache and core agree. */
const coreHolds = (language: string) => {
  cacheHolds(language)
  coreAnswers(language)
}

/** An answer the test hands over when it chooses, to hold a request on its way. */
const deferred = () => {
  let answer: (value: unknown) => void = () => undefined
  const promise = new Promise((resolve) => {
    answer = resolve
  })
  return { promise, answer }
}

/** Applies what the hook records, the way the persistent state does. */
const keepRecords = () =>
  mockUpdateState.mockImplementation(
    (update: (state: PersistentState) => PersistentState) => {
      mockPersistentState = update(mockPersistentState)
    },
  )

const sentBefore = (language: string) => {
  mockPersistentState = {
    ...mockPersistentState,
    phoneLanguageSentByUserId: { [USER_ID]: language },
  }
}

const savedAnswer = { data: { userUpdateLanguage: { errors: [] } } }

const recordedState = () => {
  const updater = mockUpdateState.mock.calls[0][0]
  return updater(mockPersistentState) as PersistentState
}

const emitAppState = (status: AppStateStatus) => {
  const calls = (AppState.addEventListener as jest.Mock).mock.calls
  const handler = calls[calls.length - 1][1] as (state: AppStateStatus) => void
  act(() => handler(status))
}

describe("usePhoneLanguageSync", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsAuthed = true
    mockAccountType = AccountType.Custodial
    mockPhoneLanguage = "es"
    mockPersistentState = {
      schemaVersion: 24,
      galoyInstance: { id: "Main" },
      galoyAuthToken: "",
    }
    mockUpdateLanguage.mockResolvedValue(savedAnswer)
    mockUseLanguageLazyQuery.mockReturnValue([mockReadLanguage])
    jest
      .spyOn(AppState, "addEventListener")
      .mockReturnValue({ remove: jest.fn() } as never)
  })

  afterEach(() => jest.restoreAllMocks())

  describe("on Default", () => {
    it("sends the phone's language, the same way a pick does, and records it", async () => {
      coreHolds("")

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).toHaveBeenCalledWith({
        variables: { input: { language: "es" } },
      })
      expect(getPhoneLanguageSent(recordedState(), USER_ID)).toBe("es")
    })

    it("sends nothing while core already holds the phone's language", () => {
      coreHolds("es")
      sentBefore("es")

      renderHook(() => usePhoneLanguageSync())

      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("sends the new language once the phone's language changed", async () => {
      coreHolds("es")
      sentBefore("es")
      mockPhoneLanguage = "fr"

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).toHaveBeenCalledWith({
        variables: { input: { language: "fr" } },
      })
      expect(getPhoneLanguageSent(recordedState(), USER_ID)).toBe("fr")
    })

    it("sends the new language when the app comes back after the phone's changed", async () => {
      coreHolds("es")
      sentBefore("es")
      renderHook(() => usePhoneLanguageSync())
      expect(mockUpdateLanguage).not.toHaveBeenCalled()

      mockPhoneLanguage = "de"
      emitAppState("active")

      await waitFor(() =>
        expect(mockUpdateLanguage).toHaveBeenCalledWith({
          variables: { input: { language: "de" } },
        }),
      )
    })

    /** Core has notification copy in 8 languages and writes any other in English, so the
     *  app sends the phone's language as it is and leaves the fallback to core. */
    it("sends a language core has no copy for as it is", async () => {
      coreHolds("")
      mockPhoneLanguage = "ja"

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).toHaveBeenCalledWith({
        variables: { input: { language: "ja" } },
      })
    })
  })

  describe("on a pick", () => {
    it("leaves a picked language as it is", () => {
      coreHolds("fr")

      renderHook(() => usePhoneLanguageSync())

      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("leaves a pick that replaced what was sent before", () => {
      coreHolds("fr")
      sentBefore("es")

      renderHook(() => usePhoneLanguageSync())

      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("does not read what was sent for another member as this one's Default", () => {
      coreHolds("es")
      mockPersistentState = {
        ...mockPersistentState,
        phoneLanguageSentByUserId: { "user-2": "es" },
      }
      mockPhoneLanguage = "fr"

      renderHook(() => usePhoneLanguageSync())

      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })
  })

  describe("when core does not take it", () => {
    it("records nothing and does not ask again for the same language", async () => {
      coreHolds("")
      mockPhoneLanguage = "lg"
      mockUpdateLanguage.mockResolvedValue({
        data: { userUpdateLanguage: { errors: [{ message: "Invalid value" }] } },
      })

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockReportError).toHaveBeenCalledTimes(1))
      emitAppState("active")
      await act(async () => undefined)

      expect(mockReadLanguage).toHaveBeenCalledTimes(1)
      expect(mockUpdateLanguage).toHaveBeenCalledTimes(1)
      expect(mockUpdateState).not.toHaveBeenCalled()
    })

    it("asks again on the next return to the foreground after a network failure", async () => {
      coreHolds("")
      const failure = new Error("Network request failed")
      mockUpdateLanguage.mockRejectedValueOnce(failure)

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => {
        expect(mockReportError).toHaveBeenCalledWith("phone language sync", failure)
      })
      emitAppState("active")

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).toHaveBeenCalledTimes(2)
    })

    it("records nothing when core gives no answer, and asks again on the next foreground", async () => {
      coreHolds("")
      mockUpdateLanguage.mockResolvedValueOnce({ data: undefined })

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))
      expect(mockUpdateState).not.toHaveBeenCalled()
      emitAppState("active")

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).toHaveBeenCalledTimes(2)
    })

    it("sends it once while the first is on its way, and asks core again after", async () => {
      coreHolds("")
      const sent = deferred()
      mockUpdateLanguage.mockReturnValue(sent.promise)

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))
      emitAppState("active")
      emitAppState("active")
      coreAnswers("es")
      await act(async () => sent.answer(savedAnswer))

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(2))
      expect(mockUpdateLanguage).toHaveBeenCalledTimes(1)
    })
  })

  describe("asking core before it sends", () => {
    it("asks core over the network, never the cache", async () => {
      coreHolds("")

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
      expect(mockUseLanguageLazyQuery).toHaveBeenCalledWith({
        fetchPolicy: "network-only",
      })
      expect(mockReadLanguage).toHaveBeenCalledTimes(1)
    })

    /** This phone sent Spanish, another phone picked French since, and this one comes
     *  back in German: the cache still reads Spanish, so it alone would read Default. */
    it("leaves a pick from another phone that the cache doesn't know of yet", async () => {
      cacheHolds("es")
      sentBefore("es")
      coreAnswers("fr")
      mockPhoneLanguage = "de"

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).not.toHaveBeenCalled()
      expect(mockUpdateState).not.toHaveBeenCalled()
    })

    it("sends nothing when core can't be asked, and asks again on the next foreground", async () => {
      coreHolds("")
      const offline = new Error("Network request failed")
      mockReadLanguage.mockResolvedValueOnce({ data: undefined, error: offline })

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => {
        expect(mockReportError).toHaveBeenCalledWith("phone language sync", offline)
      })
      expect(mockUpdateLanguage).not.toHaveBeenCalled()
      emitAppState("active")

      await waitFor(() => expect(mockUpdateState).toHaveBeenCalledTimes(1))
    })

    it("sends nothing when core answers without the member", async () => {
      cacheHolds("")
      mockReadLanguage.mockResolvedValue({ data: { me: null } })

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("sends nothing when core answers for another member", async () => {
      cacheHolds("")
      coreAnswers("", OTHER_USER_ID)

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("sends nothing when core already holds the phone's language", async () => {
      cacheHolds("")
      coreAnswers("es")

      renderHook(() => usePhoneLanguageSync())

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(1))
      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })
  })

  describe("with a pick on its way", () => {
    it("sends nothing once a pick is asked for while core is being asked", async () => {
      cacheHolds("")
      const read = deferred()
      mockReadLanguage.mockReturnValueOnce(read.promise)

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(1))
      const picking = languageWrites.writePick(async () => undefined)
      await act(async () => {
        read.answer(languageOf(""))
        await picking
      })

      expect(mockUpdateLanguage).not.toHaveBeenCalled()
    })

    it("records nothing once a pick is asked for while the phone's language is on its way", async () => {
      coreHolds("")
      const sent = deferred()
      mockUpdateLanguage.mockReturnValueOnce(sent.promise)

      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))
      const picking = languageWrites.writePick(async () => undefined)
      await act(async () => {
        sent.answer(savedAnswer)
        await picking
      })

      expect(mockUpdateState).not.toHaveBeenCalled()
    })
  })

  describe("when the member or the phone's language moves while one is on its way", () => {
    it("records nothing for a member who is no longer the one signed in", async () => {
      coreHolds("")
      const sent = deferred()
      mockUpdateLanguage.mockReturnValueOnce(sent.promise)
      const { rerender } = renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))

      mockIsAuthed = false
      mockUseLanguageQuery.mockReturnValue({ data: undefined })
      rerender({})
      await act(async () => sent.answer(savedAnswer))

      expect(mockUpdateState).not.toHaveBeenCalled()
    })

    it("runs the sync asked for meanwhile once the first is done, in the phone's new language", async () => {
      coreHolds("")
      keepRecords()
      const sent = deferred()
      mockUpdateLanguage.mockReturnValueOnce(sent.promise)
      const { rerender } = renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))

      mockPhoneLanguage = "fr"
      rerender({})
      const secondRead = deferred()
      mockReadLanguage.mockReturnValueOnce(secondRead.promise)
      await act(async () => sent.answer(savedAnswer))
      rerender({})
      await act(async () => secondRead.answer(languageOf("es")))

      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(2))
      expect(mockUpdateLanguage).toHaveBeenLastCalledWith({
        variables: { input: { language: "fr" } },
      })
    })

    it("runs the sync asked for meanwhile for the member signed in since", async () => {
      coreHolds("")
      keepRecords()
      const sent = deferred()
      mockUpdateLanguage.mockReturnValueOnce(sent.promise)
      const { rerender } = renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))

      cacheHolds("", OTHER_USER_ID)
      coreAnswers("", OTHER_USER_ID)
      rerender({})
      await act(async () => sent.answer(savedAnswer))

      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(2))
      expect(getPhoneLanguageSent(mockPersistentState, USER_ID)).toBeNull()
      expect(getPhoneLanguageSent(mockPersistentState, OTHER_USER_ID)).toBe("es")
    })

    it("asks nothing again for a language core refused while it was on its way", async () => {
      coreHolds("")
      mockPhoneLanguage = "lg"
      const refused = deferred()
      mockUpdateLanguage.mockReturnValueOnce(refused.promise)
      renderHook(() => usePhoneLanguageSync())
      await waitFor(() => expect(mockUpdateLanguage).toHaveBeenCalledTimes(1))

      emitAppState("active")
      await act(async () =>
        refused.answer({
          data: { userUpdateLanguage: { errors: [{ message: "Invalid value" }] } },
        }),
      )

      await waitFor(() => expect(mockReadLanguage).toHaveBeenCalledTimes(2))
      expect(mockUpdateLanguage).toHaveBeenCalledTimes(1)
    })
  })

  it("asks core nothing for a self-custodial account", () => {
    mockAccountType = AccountType.SelfCustodial
    mockUseLanguageQuery.mockReturnValue({ data: undefined })

    renderHook(() => usePhoneLanguageSync())

    expect(mockUseLanguageQuery).toHaveBeenCalledWith(
      expect.objectContaining({ skip: true }),
    )
    expect(mockUpdateLanguage).not.toHaveBeenCalled()
  })

  it("asks core nothing while signed out", () => {
    mockIsAuthed = false
    mockUseLanguageQuery.mockReturnValue({ data: undefined })

    renderHook(() => usePhoneLanguageSync())

    expect(mockUseLanguageQuery).toHaveBeenCalledWith(
      expect.objectContaining({ skip: true }),
    )
    expect(mockUpdateLanguage).not.toHaveBeenCalled()
  })
})
