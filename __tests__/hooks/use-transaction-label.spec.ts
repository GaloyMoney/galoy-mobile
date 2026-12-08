import { Keyboard } from "react-native"

import { act, renderHook, waitFor } from "@testing-library/react-native"

import { useTransactionLabel } from "@app/hooks/use-transaction-label"
import { AccountType } from "@app/types/wallet"

let mockActiveAccount: { id: string; type: AccountType } | undefined
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ activeAccount: mockActiveAccount }),
}))

const mockLoad = jest.fn()
const mockSave = jest.fn()
const mockCached = jest.fn()
jest.mock("@app/self-custodial/adapters/transaction-label", () => ({
  createSelfCustodialTransactionLabelStore: () => ({
    load: (...args: unknown[]) => mockLoad(...args),
    save: (...args: unknown[]) => mockSave(...args),
    cached: (...args: unknown[]) => mockCached(...args),
  }),
}))

let mockNoticeSeen = false
const mockMarkNoticeSeen = jest.fn()
jest.mock("@app/self-custodial/storage/transaction-label-notice", () => ({
  hasSeenTransactionLabelNotice: async () => mockNoticeSeen,
  markTransactionLabelNoticeSeen: (...args: unknown[]) => mockMarkNoticeSeen(...args),
}))

describe("useTransactionLabel", () => {
  beforeEach(() => {
    mockNoticeSeen = false
    mockMarkNoticeSeen.mockReset().mockResolvedValue(true)
    mockActiveAccount = { id: "account-1", type: AccountType.SelfCustodial }
    mockLoad.mockReset().mockResolvedValue("")
    mockSave.mockReset().mockResolvedValue(true)
    mockCached.mockReset().mockReturnValue(undefined)
  })

  it("shows a label already in memory on the first frame, without reading", async () => {
    mockCached.mockReturnValue("Rent")
    const { result } = renderHook(() => useTransactionLabel("tx-1"))

    expect(result.current.label).toBe("Rent")
    await act(async () => {})
    expect(mockLoad).not.toHaveBeenCalled()

    act(() => result.current.setLabel("Rent March"))
    act(() => result.current.save())
    expect(mockSave).toHaveBeenCalledWith("tx-1", "Rent March")
  })

  it("shows the label stored for the payment", async () => {
    mockLoad.mockResolvedValue("Rent")
    const { result } = renderHook(() => useTransactionLabel("tx-1"))

    await waitFor(() => expect(result.current.label).toBe("Rent"))
    expect(mockLoad).toHaveBeenCalledWith("tx-1")
  })

  it("saves the cleaned label, and shows it cleaned", async () => {
    const { result } = renderHook(() => useTransactionLabel("tx-1"))
    await waitFor(() => expect(mockLoad).toHaveBeenCalled())
    await act(async () => {})

    act(() => result.current.setLabel("  Rent\nMarch "))
    act(() => result.current.save())

    expect(mockSave).toHaveBeenCalledWith("tx-1", "Rent March")
    expect(result.current.label).toBe("Rent March")
  })

  it("skips a save when nothing changed", async () => {
    mockLoad.mockResolvedValue("Rent")
    const { result } = renderHook(() => useTransactionLabel("tx-1"))
    await waitFor(() => expect(result.current.label).toBe("Rent"))

    act(() => result.current.save())

    expect(mockSave).not.toHaveBeenCalled()
  })

  it("saves nothing while the store can't be read", async () => {
    mockLoad.mockResolvedValue(undefined)
    const { result } = renderHook(() => useTransactionLabel("tx-1"))
    await act(async () => {})

    act(() => result.current.setLabel("Rent"))
    act(() => result.current.save())

    expect(mockSave).not.toHaveBeenCalled()
  })

  it("keeps what was typed when the screen closes without a blur", async () => {
    const { result, unmount } = renderHook(() => useTransactionLabel("tx-1"))
    await act(async () => {})

    act(() => result.current.setLabel("Rent"))
    unmount()

    expect(mockSave).toHaveBeenCalledWith("tx-1", "Rent")
  })

  it("keeps a custodial label only on screen", async () => {
    mockActiveAccount = { id: "account-1", type: AccountType.Custodial }
    const { result } = renderHook(() => useTransactionLabel("tx-1"))

    act(() => result.current.setLabel("Rent"))
    act(() => result.current.save())

    expect(result.current.label).toBe("Rent")
    expect(mockLoad).not.toHaveBeenCalled()
    expect(mockSave).not.toHaveBeenCalled()
  })

  describe("the on-this-phone notice", () => {
    const dismissKeyboard = jest.spyOn(Keyboard, "dismiss")
    beforeEach(() => dismissKeyboard.mockClear())

    it("opens on the first focus and marks itself seen", async () => {
      const { result } = renderHook(() => useTransactionLabel("tx-1"))
      await act(async () => {})

      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(true)
      expect(mockMarkNoticeSeen).toHaveBeenCalledTimes(1)
      expect(dismissKeyboard).toHaveBeenCalledTimes(1)

      act(() => result.current.dismissNotice())
      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(false)
      expect(mockMarkNoticeSeen).toHaveBeenCalledTimes(1)
    })

    it("never opens again once seen on this install", async () => {
      mockNoticeSeen = true
      const { result } = renderHook(() => useTransactionLabel("tx-1"))
      await act(async () => {})

      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(false)
      expect(mockMarkNoticeSeen).not.toHaveBeenCalled()
    })

    it("stays seen on every other account of the device", async () => {
      mockMarkNoticeSeen.mockImplementation(async () => {
        mockNoticeSeen = true
        return true
      })
      const first = renderHook(() => useTransactionLabel("tx-1"))
      await act(async () => {})
      act(() => first.result.current.onFocus())
      first.unmount()

      mockActiveAccount = { id: "account-2", type: AccountType.SelfCustodial }
      const { result } = renderHook(() => useTransactionLabel("tx-2"))
      await act(async () => {})
      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(false)
      expect(mockMarkNoticeSeen).toHaveBeenCalledTimes(1)
    })

    it("waits for the flag before deciding", () => {
      const { result } = renderHook(() => useTransactionLabel("tx-1"))

      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(false)
    })

    it("never opens on a custodial account", async () => {
      mockActiveAccount = { id: "account-1", type: AccountType.Custodial }
      const { result } = renderHook(() => useTransactionLabel("tx-1"))
      await act(async () => {})

      act(() => result.current.onFocus())

      expect(result.current.isNoticeVisible).toBe(false)
    })
  })
})
