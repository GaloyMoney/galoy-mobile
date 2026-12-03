import { renderHook } from "@testing-library/react-native"

import { useSendAttemptGuard } from "@app/hooks/use-send-attempt-guard"
import { SendAnswer } from "@app/types/send-attempt"

const mockClient = { name: "client" }
jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useApolloClient: () => mockClient,
}))

const mockIsSelfCustodial = jest.fn()
jest.mock("@app/hooks/use-is-self-custodial-account", () => ({
  useIsSelfCustodialAccount: () => mockIsSelfCustodial(),
}))

const mockCustodialGuard = jest.fn()
const mockCreateGuard = jest.fn((_client: unknown) => mockCustodialGuard)
jest.mock("@app/custodial/adapters/send-attempt-guard", () => ({
  createCustodialSendAttemptGuard: (client: unknown) => mockCreateGuard(client),
}))

const attempt = {
  destination: "alice",
  target: { kind: "user" as const, recipientWalletId: "wallet-alice", username: "alice" },
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:1", settlement: "BTC:1" },
  idempotencyKey: "key-1",
}

describe("useSendAttemptGuard", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("guards a custodial account's sends with the custodial guard, on the app's client", () => {
    mockIsSelfCustodial.mockReturnValue(false)

    const { result } = renderHook(() => useSendAttemptGuard())

    expect(result.current).toBe(mockCustodialGuard)
    expect(mockCreateGuard).toHaveBeenCalledWith(mockClient)
  })

  it("only sends for a self-custodial account, whose sends guard themselves", async () => {
    mockIsSelfCustodial.mockReturnValue(true)
    const send = jest.fn().mockResolvedValue("sent")

    const { result } = renderHook(() => useSendAttemptGuard())
    const guarded = await result.current({
      attempt,
      send,
      answerOf: () => SendAnswer.WentOut,
    })

    expect(guarded).toEqual({ kind: "sent", result: "sent" })
    expect(mockCreateGuard).not.toHaveBeenCalled()
  })

  it("keeps one guard across renders", () => {
    mockIsSelfCustodial.mockReturnValue(false)

    const { result, rerender } = renderHook(() => useSendAttemptGuard())
    const first = result.current
    rerender({})

    expect(result.current).toBe(first)
    expect(mockCreateGuard).toHaveBeenCalledTimes(1)
  })
})
