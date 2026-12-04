import { useEffect } from "react"

import { act, renderHook } from "@testing-library/react-native"
import { useNavigation } from "@react-navigation/native"

import { useHomeOnBackWhileSending } from "@app/screens/send-bitcoin-screen/hooks/use-home-on-back-after-send"

type BeforeRemove = (event: {
  data: { action: { type: string } }
  preventDefault: () => void
}) => void

const mockDispatch = jest.fn()
const mockSetOptions = jest.fn()
const mockListeners: BeforeRemove[] = []

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    dispatch: mockDispatch,
    setOptions: mockSetOptions,
    addListener: (_: string, listener: BeforeRemove) => {
      mockListeners.push(listener)
      return () => mockListeners.splice(mockListeners.indexOf(listener), 1)
    },
  }),
}))

const BACKWARD_ACTIONS = ["GO_BACK", "POP"]

const remove = (type: string) => {
  const preventDefault = jest.fn()
  mockListeners.forEach((listener) =>
    listener({ data: { action: { type } }, preventDefault }),
  )
  return preventDefault
}

describe("useHomeOnBackWhileSending", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockListeners.length = 0
  })

  it("leaves back and the swipe alone while no send is in flight", () => {
    renderHook(() => useHomeOnBackWhileSending(false))

    expect(remove("GO_BACK")).not.toHaveBeenCalled()
    expect(mockSetOptions).not.toHaveBeenCalled()
  })

  BACKWARD_ACTIONS.forEach((type) => {
    it(`sends ${type} Home while a send is in flight, never to a screen that builds it again`, () => {
      renderHook(() => useHomeOnBackWhileSending(true))

      expect(remove(type)).toHaveBeenCalled()
      expect(mockDispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "POP_TO",
          payload: expect.objectContaining({
            name: "Primary",
            params: { screen: "Home" },
          }),
        }),
      )
      expect(mockSetOptions).toHaveBeenCalledWith({ gestureEnabled: false })
    })
  })

  it("lets the reset to the completed screen and the sheet's exits through", () => {
    renderHook(() => useHomeOnBackWhileSending(true))

    for (const type of ["RESET", "POP_TO", "POP_TO_TOP"]) {
      expect(remove(type)).not.toHaveBeenCalled()
    }
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it("takes over back as soon as a send goes out", () => {
    const { rerender } = renderHook(
      ({ isSendInFlight }: { isSendInFlight: boolean }) =>
        useHomeOnBackWhileSending(isSendInFlight),
      { initialProps: { isSendInFlight: false } },
    )
    expect(remove("GO_BACK")).not.toHaveBeenCalled()

    rerender({ isSendInFlight: true })

    expect(remove("GO_BACK")).toHaveBeenCalled()
  })

  it("gives back and the swipe back once the send has an outcome", () => {
    const { rerender } = renderHook(
      ({ isSendInFlight }: { isSendInFlight: boolean }) =>
        useHomeOnBackWhileSending(isSendInFlight),
      { initialProps: { isSendInFlight: true } },
    )
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })

    rerender({ isSendInFlight: false })

    expect(remove("GO_BACK")).not.toHaveBeenCalled()
    expect(mockDispatch).not.toHaveBeenCalled()
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: true })
  })

  it("leaves the swipe off when Sent's hold takes over in the same commit", async () => {
    /** Sent's hold as the screen wires it: declared first, taking the swipe once settled. */
    const useReviewHolds = (isSettled: boolean) => {
      const navigation = useNavigation()
      useEffect(() => {
        if (isSettled) navigation.setOptions({ gestureEnabled: false })
      }, [isSettled, navigation])
      useHomeOnBackWhileSending(!isSettled)
    }
    const { rerender } = renderHook(
      ({ isSettled }: { isSettled: boolean }) => useReviewHolds(isSettled),
      { initialProps: { isSettled: false } },
    )

    rerender({ isSettled: true })
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20)
      })
    })

    expect(mockSetOptions).toHaveBeenCalledWith({ gestureEnabled: true })
    expect(mockSetOptions).toHaveBeenLastCalledWith({ gestureEnabled: false })
  })
})
