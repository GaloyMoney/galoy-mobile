import { AppState, AppStateStatus } from "react-native"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { usePhoneLanguageSync } from "@app/hooks/use-phone-language-sync"
import { getPhoneLanguageSent } from "@app/store/persistent-state/phone-language-sent"
import { PersistentState } from "@app/store/persistent-state/state-migrations"
import { AccountType } from "@app/types/wallet"

const mockUseLanguageQuery = jest.fn()
const mockUpdateLanguage = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  useLanguageQuery: (...args: unknown[]) => mockUseLanguageQuery(...args),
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

const coreHolds = (language: string) =>
  mockUseLanguageQuery.mockReturnValue({ data: { me: { id: USER_ID, language } } })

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

    it("does not send it again while the first is still on its way", async () => {
      coreHolds("")
      let answer = (_value: unknown) => {}
      mockUpdateLanguage.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        }),
      )

      renderHook(() => usePhoneLanguageSync())
      emitAppState("active")
      emitAppState("active")
      await act(async () => answer(savedAnswer))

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
