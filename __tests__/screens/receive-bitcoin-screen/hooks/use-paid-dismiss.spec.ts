import { renderHook } from "@testing-library/react-native"

import { usePaidDismiss } from "@app/screens/receive-bitcoin-screen/hooks/use-paid-dismiss"
import {
  PaymentRequestState,
  PaymentRequestStateType,
} from "@app/screens/receive-bitcoin-screen/payment/index.types"

const mockPopTo = jest.fn()
const mockDispatch = jest.fn()
const mockGetState = jest.fn()

jest.mock("@react-navigation/native", () => ({
  StackActions: jest.requireActual("@react-navigation/native").StackActions,
  useNavigation: () => ({
    popTo: mockPopTo,
    dispatch: mockDispatch,
    getState: mockGetState,
  }),
  useRoute: () => ({ key: "receive-key" }),
}))

const stack = (...routes: Array<[string, string]>) => ({
  key: "root-key",
  routes: routes.map(([name, key]) => ({ name, key })),
})

const popOf = (count: number) => ({
  type: "POP",
  payload: { count },
  source: "receive-key",
  target: "root-key",
})

const renderDismiss = (initial: PaymentRequestStateType) =>
  renderHook(({ state }: { state: PaymentRequestStateType }) => usePaidDismiss(state), {
    initialProps: { state: initial },
  })

describe("usePaidDismiss", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockGetState.mockReturnValue(
      stack(["Primary", "home-key"], ["receiveBitcoin", "receive-key"]),
    )
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("shows the success badge on a plain receive and goes back after 5 s", () => {
    const { result, rerender } = renderDismiss(PaymentRequestState.Created)

    rerender({ state: PaymentRequestState.Paid })

    expect(result.current).toEqual({ completed: true, converting: false })
    jest.advanceTimersByTime(4999)
    expect(mockDispatch).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockDispatch).toHaveBeenCalledWith(popOf(1))
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  it("shows Converting while a Dollar receive converts", () => {
    const { result, rerender } = renderDismiss(PaymentRequestState.Created)

    rerender({ state: PaymentRequestState.Converting })

    expect(result.current).toEqual({ completed: false, converting: true })
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  it("skips the success badge and goes straight to Home once the conversion settles", () => {
    const { result, rerender } = renderDismiss(PaymentRequestState.Created)

    rerender({ state: PaymentRequestState.Converting })
    rerender({ state: PaymentRequestState.Paid })

    expect(result.current).toEqual({ completed: false, converting: true })
    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockDispatch).toHaveBeenCalledWith(popOf(1))
    jest.advanceTimersByTime(5000)
    expect(mockDispatch).toHaveBeenCalledTimes(1)
    expect(mockPopTo).not.toHaveBeenCalled()
  })

  it("pops every screen between Home and this receive once the conversion settles", () => {
    mockGetState.mockReturnValue(
      stack(
        ["Primary", "home-key"],
        ["scanningQRCode", "scan-key"],
        ["receiveBitcoin", "receive-key"],
        ["transactionDetail", "detail-key"],
      ),
    )
    const { rerender } = renderDismiss(PaymentRequestState.Created)

    rerender({ state: PaymentRequestState.Converting })
    rerender({ state: PaymentRequestState.Paid })

    expect(mockDispatch).toHaveBeenCalledWith(popOf(2))
  })

  it("falls back to popping to Home when no Home sits under this receive", () => {
    mockGetState.mockReturnValue(stack(["receiveBitcoin", "receive-key"]))
    const { rerender } = renderDismiss(PaymentRequestState.Created)

    rerender({ state: PaymentRequestState.Converting })
    rerender({ state: PaymentRequestState.Paid })

    expect(mockPopTo).toHaveBeenCalledWith("Primary")
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  describe("a wait that isn't a conversion, as a card deposit's credit", () => {
    const renderCredit = () =>
      renderHook(
        ({ state }: { state: PaymentRequestStateType }) =>
          usePaidDismiss(state, { isConversion: false }),
        { initialProps: { state: PaymentRequestState.Created } },
      )

    it("shows the wait, then the success badge, and goes back where it was opened", () => {
      const { result, rerender } = renderCredit()

      rerender({ state: PaymentRequestState.Converting })
      expect(result.current).toEqual({ completed: false, converting: true })
      rerender({ state: PaymentRequestState.Paid })

      expect(result.current).toEqual({ completed: true, converting: false })
      expect(mockDispatch).not.toHaveBeenCalled()
      jest.advanceTimersByTime(5000)
      expect(mockDispatch).toHaveBeenCalledWith(popOf(1))
      expect(mockPopTo).not.toHaveBeenCalled()
    })
  })

  it("does nothing before the request is paid", () => {
    renderDismiss(PaymentRequestState.Created)

    jest.advanceTimersByTime(5000)

    expect(mockDispatch).not.toHaveBeenCalled()
    expect(mockPopTo).not.toHaveBeenCalled()
  })
})
