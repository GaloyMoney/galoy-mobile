import { act, renderHook, waitFor } from "@testing-library/react-native"

import { useTransactionLabel } from "@app/hooks/use-transaction-label"
import { AccountType } from "@app/types/wallet"

let mockActiveAccount: { id: string; type: AccountType } | undefined
jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ activeAccount: mockActiveAccount }),
}))

const mockLoad = jest.fn()
const mockSave = jest.fn()
jest.mock("@app/self-custodial/adapters/transaction-label", () => ({
  createSelfCustodialTransactionLabelStore: () => ({
    load: (...args: unknown[]) => mockLoad(...args),
    save: (...args: unknown[]) => mockSave(...args),
  }),
}))

describe("useTransactionLabel", () => {
  beforeEach(() => {
    mockActiveAccount = { id: "account-1", type: AccountType.SelfCustodial }
    mockLoad.mockReset().mockResolvedValue("")
    mockSave.mockReset().mockResolvedValue(true)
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
})
