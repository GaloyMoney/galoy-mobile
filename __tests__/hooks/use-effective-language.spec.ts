import { renderHook, act } from "@testing-library/react-native"

import { AccountType } from "@app/types/wallet"

const mockUseIsAuthed = jest.fn()
const mockUseAccountRegistry = jest.fn()
const mockUseLanguageQuery = jest.fn()
const mockUpdateLanguageMutation = jest.fn()
const mockUseUserUpdateLanguageMutation = jest.fn(
  (): [typeof mockUpdateLanguageMutation, { loading: boolean }] => [
    mockUpdateLanguageMutation,
    { loading: false },
  ],
)
const mockUpdateState = jest.fn()
let mockPersistentState = {
  schemaVersion: 12,
  galoyInstance: { id: "Main" },
  galoyAuthToken: "",
  activeAccountId: undefined as string | undefined,
  selfCustodialLanguageByAccountId: undefined as Record<string, string> | undefined,
  phoneLanguageSentByUserId: undefined as Record<string, string> | undefined,
}

jest.mock("@app/graphql/generated", () => ({
  useLanguageQuery: (...args: unknown[]) => mockUseLanguageQuery(...args),
  useUserUpdateLanguageMutation: () => mockUseUserUpdateLanguageMutation(),
}))

jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => mockUseIsAuthed(),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => mockUseAccountRegistry(),
}))

jest.mock("@app/store/persistent-state", () => ({
  usePersistentStateContext: () => ({
    persistentState: mockPersistentState,
    updateState: mockUpdateState,
  }),
}))

import { useEffectiveLanguage } from "@app/hooks/use-effective-language"

describe("useEffectiveLanguage", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPersistentState = {
      schemaVersion: 12,
      galoyInstance: { id: "Main" },
      galoyAuthToken: "",
      activeAccountId: undefined,
      selfCustodialLanguageByAccountId: undefined,
      phoneLanguageSentByUserId: undefined,
    }
    mockUseLanguageQuery.mockReturnValue({ data: undefined, loading: false })
  })

  describe("custodial path", () => {
    beforeEach(() => {
      mockUpdateLanguageMutation.mockResolvedValue({ data: undefined })
      mockUseIsAuthed.mockReturnValue(true)
      mockUseAccountRegistry.mockReturnValue({
        activeAccount: { type: AccountType.Custodial },
      })
    })

    it("reads language from the GraphQL query", () => {
      mockUseLanguageQuery.mockReturnValue({
        data: { me: { language: "es" } },
        loading: false,
      })

      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("es")
    })

    it("falls back to DEFAULT when query data is missing", () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("DEFAULT")
    })

    it("does not skip the query when authed and custodial", () => {
      renderHook(() => useEffectiveLanguage())

      expect(mockUseLanguageQuery).toHaveBeenCalledWith(
        expect.objectContaining({ skip: false }),
      )
    })

    it("setLanguage runs the GraphQL mutation", async () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("fr")
      })

      expect(mockUpdateLanguageMutation).toHaveBeenCalledWith({
        variables: { input: { language: "fr" } },
      })
    })

    it("setLanguage does not write to persistent state", async () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("fr")
      })

      expect(mockUpdateState).not.toHaveBeenCalled()
    })
  })

  describe("custodial path with the phone's language sent for the member", () => {
    const savedFor = (language: string) => ({
      data: {
        userUpdateLanguage: { errors: [], user: { id: "user-1", language } },
      },
    })

    beforeEach(() => {
      mockUseIsAuthed.mockReturnValue(true)
      mockUseAccountRegistry.mockReturnValue({
        activeAccount: { type: AccountType.Custodial },
      })
      mockPersistentState = {
        ...mockPersistentState,
        phoneLanguageSentByUserId: { "user-1": "es" },
      }
      mockUseLanguageQuery.mockReturnValue({
        data: { me: { id: "user-1", language: "es" } },
        loading: false,
      })
    })

    it("reads core holding it as Default, so the app keeps following the phone", () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("DEFAULT")
    })

    it("reads a language picked since as the pick", () => {
      mockUseLanguageQuery.mockReturnValue({
        data: { me: { id: "user-1", language: "fr" } },
        loading: false,
      })

      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("fr")
    })

    it("forgets it once a pick is saved, so a pick of the same language stays a pick", async () => {
      mockUpdateLanguageMutation.mockResolvedValue(savedFor("es"))
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("es")
      })

      expect(mockUpdateLanguageMutation).toHaveBeenCalledWith({
        variables: { input: { language: "es" } },
      })
      const updater = mockUpdateState.mock.calls[0][0]
      expect(updater(mockPersistentState).phoneLanguageSentByUserId).toEqual({})
    })

    it("keeps it when core refuses the pick", async () => {
      mockUpdateLanguageMutation.mockResolvedValue({
        data: {
          userUpdateLanguage: {
            errors: [{ message: "Invalid value" }],
            user: { id: "user-1", language: "es" },
          },
        },
      })
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("lg")
      })

      expect(mockUpdateState).not.toHaveBeenCalled()
    })

    it("forgets it for the member core saved the pick for", async () => {
      mockUpdateLanguageMutation.mockResolvedValue({
        data: {
          userUpdateLanguage: { errors: [], user: { id: "user-2", language: "fr" } },
        },
      })
      mockPersistentState = {
        ...mockPersistentState,
        phoneLanguageSentByUserId: { "user-1": "es", "user-2": "de" },
      }
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("fr")
      })

      const updater = mockUpdateState.mock.calls[0][0]
      expect(updater(mockPersistentState).phoneLanguageSentByUserId).toEqual({
        "user-1": "es",
      })
    })

    it("keeps it when core saves without naming the member", async () => {
      mockUpdateLanguageMutation.mockResolvedValue({
        data: { userUpdateLanguage: { errors: [], user: null } },
      })
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("fr")
      })

      expect(mockUpdateState).not.toHaveBeenCalled()
    })
  })

  describe("custodial path with nothing sent for the member", () => {
    beforeEach(() => {
      mockUseIsAuthed.mockReturnValue(true)
      mockUseAccountRegistry.mockReturnValue({
        activeAccount: { type: AccountType.Custodial },
      })
    })

    /** What was sent can be recorded while the pick is on its way, so a saved pick always
     *  forgets it, and forgetting nothing leaves the state as it was. */
    it("still forgets what was sent once a pick is saved", async () => {
      mockUpdateLanguageMutation.mockResolvedValue({
        data: {
          userUpdateLanguage: { errors: [], user: { id: "user-1", language: "fr" } },
        },
      })
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("fr")
      })

      const updater = mockUpdateState.mock.calls[0][0]
      expect(updater(mockPersistentState)).toBe(mockPersistentState)
    })
  })

  describe("self-custodial path", () => {
    beforeEach(() => {
      mockUseIsAuthed.mockReturnValue(false)
      mockUseAccountRegistry.mockReturnValue({
        activeAccount: { id: "self-custodial-1", type: AccountType.SelfCustodial },
      })
      mockPersistentState = {
        ...mockPersistentState,
        activeAccountId: "self-custodial-1",
      }
    })

    it("reads language from the per-account persistent map", () => {
      mockPersistentState.selfCustodialLanguageByAccountId = { "self-custodial-1": "ja" }

      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("ja")
    })

    it("falls back to DEFAULT when no per-account value is set", () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.language).toBe("DEFAULT")
    })

    it("skips the GraphQL query in self-custodial mode", () => {
      renderHook(() => useEffectiveLanguage())

      expect(mockUseLanguageQuery).toHaveBeenCalledWith(
        expect.objectContaining({ skip: true }),
      )
    })

    it("setLanguage writes to persistent state under the active id", async () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("ja")
      })

      expect(mockUpdateState).toHaveBeenCalledTimes(1)
      const updater = mockUpdateState.mock.calls[0][0]
      const next = updater(mockPersistentState)
      expect(next.selfCustodialLanguageByAccountId).toEqual({ "self-custodial-1": "ja" })
    })

    it("setLanguage does not call the GraphQL mutation", async () => {
      const { result } = renderHook(() => useEffectiveLanguage())

      await act(async () => {
        await result.current.setLanguage("ja")
      })

      expect(mockUpdateLanguageMutation).not.toHaveBeenCalled()
    })

    it("loading is false even while custodial query reports loading", () => {
      mockUseLanguageQuery.mockReturnValue({ data: undefined, loading: true })

      const { result } = renderHook(() => useEffectiveLanguage())

      expect(result.current.loading).toBe(false)
    })
  })

  it("isolates per-account language when switching active self-custodial accounts", () => {
    mockUseIsAuthed.mockReturnValue(false)
    mockUseAccountRegistry.mockReturnValue({
      activeAccount: { id: "self-custodial-1", type: AccountType.SelfCustodial },
    })
    mockPersistentState = {
      ...mockPersistentState,
      activeAccountId: "self-custodial-1",
      selfCustodialLanguageByAccountId: {
        "self-custodial-1": "es",
        "self-custodial-2": "fr",
      },
    }

    const { result: a } = renderHook(() => useEffectiveLanguage())
    expect(a.current.language).toBe("es")

    mockUseAccountRegistry.mockReturnValue({
      activeAccount: { id: "self-custodial-2", type: AccountType.SelfCustodial },
    })
    mockPersistentState = { ...mockPersistentState, activeAccountId: "self-custodial-2" }

    const { result: b } = renderHook(() => useEffectiveLanguage())
    expect(b.current.language).toBe("fr")
  })
})
