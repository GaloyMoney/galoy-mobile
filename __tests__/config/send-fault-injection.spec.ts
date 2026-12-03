import { act, renderHook } from "@testing-library/react-native"

import {
  getSendFaultMode,
  resetSendFaultModeForTests,
  SEND_FAULT_MODES,
  SendFaultMode,
  setSendFaultMode,
  useSendFaultMode,
} from "@app/config/send-fault-injection"

const globals = global as unknown as { __DEV__: boolean }

describe("send fault injection", () => {
  beforeEach(() => {
    resetSendFaultModeForTests()
    globals.__DEV__ = true
  })

  afterAll(() => {
    globals.__DEV__ = true
  })

  it("starts off", () => {
    expect(getSendFaultMode()).toBe(SendFaultMode.Off)
  })

  it("offers every way to break a send", () => {
    expect(SEND_FAULT_MODES).toEqual([
      SendFaultMode.Off,
      SendFaultMode.DropAnswer,
      SendFaultMode.FailBeforeSend,
      SendFaultMode.SlowThenDrop,
      SendFaultMode.HistoryDown,
    ])
  })

  it("breaks sends as the switch says, and tells the screen", () => {
    const { result } = renderHook(() => useSendFaultMode())

    act(() => setSendFaultMode(SendFaultMode.DropAnswer))

    expect(getSendFaultMode()).toBe(SendFaultMode.DropAnswer)
    expect(result.current).toBe(SendFaultMode.DropAnswer)
  })

  it("never breaks a send in a release build, whatever the switch held", () => {
    setSendFaultMode(SendFaultMode.DropAnswer)
    globals.__DEV__ = false

    setSendFaultMode(SendFaultMode.FailBeforeSend)

    expect(getSendFaultMode()).toBe(SendFaultMode.Off)
    globals.__DEV__ = true
    expect(getSendFaultMode()).toBe(SendFaultMode.DropAnswer)
  })
})
