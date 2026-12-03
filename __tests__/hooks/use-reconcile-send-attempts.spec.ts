import { it } from "@jest/globals"
import { renderHook } from "@testing-library/react-native"

import { useReconcileSendAttempts } from "@app/hooks/use-reconcile-send-attempts"

const mockClient = { name: "client" }
jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useApolloClient: () => mockClient,
}))

const mockIsSelfCustodial = jest.fn()
jest.mock("@app/hooks/use-is-self-custodial-account", () => ({
  useIsSelfCustodialAccount: () => mockIsSelfCustodial(),
}))

const mockReconcile = jest.fn(async () => undefined)
const mockCreateReconciler = jest.fn((_client: unknown) => mockReconcile)
jest.mock("@app/custodial/adapters/send-attempt-guard", () => ({
  createCustodialSendAttemptReconciler: (client: unknown) => mockCreateReconciler(client),
}))

/** Runs the effect as a focused screen would: on focus, and again whenever it changes. */
const mockIsFocused = { current: true }
jest.mock("@react-navigation/native", () => {
  const { useEffect } = jest.requireActual("react")
  return {
    useFocusEffect: (effect: () => void) => {
      useEffect(() => {
        if (mockIsFocused.current) effect()
      }, [effect])
    },
  }
})

type Shown = ReadonlyArray<unknown> | null | undefined

const shown: Shown = [{ node: { id: "tx-1" } }]

describe("useReconcileSendAttempts", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsFocused.current = true
    mockIsSelfCustodial.mockReturnValue(false)
  })

  it("reconciles a custodial account's attempts on the app's client once its history is shown", () => {
    renderHook(() => useReconcileSendAttempts(shown))

    expect(mockCreateReconciler).toHaveBeenCalledWith(mockClient)
    expect(mockReconcile).toHaveBeenCalledTimes(1)
  })

  it("reconciles again when the list shown changes, and not on a render that keeps it", () => {
    const { rerender } = renderHook(
      ({ transactions }: { transactions: Shown }) =>
        useReconcileSendAttempts(transactions),
      { initialProps: { transactions: shown } },
    )
    rerender({ transactions: shown })
    expect(mockReconcile).toHaveBeenCalledTimes(1)

    rerender({ transactions: [{ node: { id: "tx-2" } }] })
    expect(mockReconcile).toHaveBeenCalledTimes(2)
    expect(mockCreateReconciler).toHaveBeenCalledTimes(1)
  })

  it.each<[string, Shown]>([
    ["no history is shown yet", undefined],
    ["the history could not be loaded", null],
  ])("reconciles nothing while %s", (_, transactions) => {
    renderHook(() => useReconcileSendAttempts(transactions))

    expect(mockReconcile).not.toHaveBeenCalled()
  })

  it("reconciles nothing from behind another screen", () => {
    mockIsFocused.current = false

    renderHook(() => useReconcileSendAttempts(shown))

    expect(mockReconcile).not.toHaveBeenCalled()
  })

  it("leaves a self-custodial account's sends to the wallet, which keeps its own", () => {
    mockIsSelfCustodial.mockReturnValue(true)

    renderHook(() => useReconcileSendAttempts(shown))

    expect(mockCreateReconciler).not.toHaveBeenCalled()
    expect(mockReconcile).not.toHaveBeenCalled()
  })
})
