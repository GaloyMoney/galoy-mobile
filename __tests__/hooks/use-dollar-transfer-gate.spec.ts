import { renderHook } from "@testing-library/react-native"

import { useDollarTransferGate } from "@app/hooks/use-dollar-transfer-gate"

type Gate = { isGated: boolean; isRegionPending: boolean }

const mockDollarBalanceGate = jest.fn<Gate, []>()
jest.mock("@app/hooks/use-dollar-balance-restricted", () => ({
  useDollarBalanceGate: () => mockDollarBalanceGate(),
}))

const mockTransferGate = jest.fn<Gate, []>()
jest.mock("@app/hooks/use-transfer-blocked", () => ({
  useTransferGate: () => mockTransferGate(),
}))

const open: Gate = { isGated: false, isRegionPending: false }
const closed: Gate = { isGated: true, isRegionPending: false }
const pending: Gate = { isGated: false, isRegionPending: true }

const gate = () => renderHook(() => useDollarTransferGate()).result.current

describe("useDollarTransferGate", () => {
  beforeEach(() => {
    mockDollarBalanceGate.mockReturnValue(open)
    mockTransferGate.mockReturnValue(open)
  })

  it("is open where neither the Dollar Balance nor transfers are restricted", () => {
    expect(gate()).toEqual(open)
  })

  it("closes where the Dollar Balance is restricted", () => {
    mockDollarBalanceGate.mockReturnValue(closed)

    expect(gate().isGated).toBe(true)
  })

  it("closes where transfers are restricted", () => {
    mockTransferGate.mockReturnValue(closed)

    expect(gate().isGated).toBe(true)
  })

  it("waits while the Dollar Balance's region resolves", () => {
    mockDollarBalanceGate.mockReturnValue(pending)

    expect(gate().isRegionPending).toBe(true)
  })

  it("waits while the transfer region resolves", () => {
    mockTransferGate.mockReturnValue(pending)

    expect(gate().isRegionPending).toBe(true)
  })
})
