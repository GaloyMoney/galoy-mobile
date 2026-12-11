import { act, renderHook } from "@testing-library/react-hooks"

import {
  forgetFlowLock,
  PREVIOUS_DECISION_WAIT_MS,
  useReplaceCardFlow,
} from "@app/screens/card-screen/replace-card-screens/hooks/use-replace-card-flow"
import { ShippingAddress } from "@app/screens/card-screen/types"

const mockAddListener = jest.fn()
const mockNavigate = jest.fn()

jest.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    addListener: mockAddListener,
  }),
}))

const mockAddress: ShippingAddress = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "Apt 4B",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

jest.mock("@app/utils/address-metadata", () => ({
  getRegionsByCountry: () => [{ value: "AL", label: "Alabama" }],
}))

jest.mock("@app/hooks/use-device-location", () => ({
  __esModule: true,
  default: () => ({ countryCode: "US", loading: false }),
}))

const renderPhysicalFlow = () =>
  renderHook(() =>
    useReplaceCardFlow({
      cardId: "card-123",
      isVirtualCard: false,
      initialAddress: mockAddress,
    }),
  )

const renderVirtualFlow = () =>
  renderHook(() =>
    useReplaceCardFlow({
      cardId: "card-123",
      isVirtualCard: true,
      initialAddress: mockAddress,
    }),
  )

describe("useReplaceCardFlow", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAddListener.mockReturnValue(jest.fn())
  })

  describe("initial state", () => {
    it("starts at ReportIssue step", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.currentStep).toBe("ReportIssue")
    })

    it("has stepNumber 1", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.stepNumber).toBe(1)
    })

    it("has totalSteps 3 for physical card", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.totalSteps).toBe(3)
    })

    it("has totalSteps 2 for virtual card", () => {
      const { result } = renderVirtualFlow()

      expect(result.current.totalSteps).toBe(2)
    })

    it("has null selectedIssue", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.state.selectedIssue).toBeNull()
    })

    /** The courier is the only delivery offered, so it starts chosen. */
    it("starts with the courier chosen", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.state.selectedDelivery).toBe("courier")
    })

    /** The KYC address is a choice, unticked by default (D42, D123). */
    it("starts without the KYC address chosen", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.state.useKycAddress).toBe(false)
    })

    /** A new address, never the one on file: only the cardholder's name carries over. */
    it("starts the address form with the cardholder's name and empty lines", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.state.customAddress).toEqual({
        firstName: "Satoshi",
        lastName: "Nakamoto",
        line1: "",
        line2: "",
        city: "",
        region: "AL",
        postalCode: "",
        countryCode: "US",
      })
    })
  })

  describe("setSelectedIssue", () => {
    it("sets lost issue", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.setSelectedIssue("lost")
      })

      expect(result.current.state.selectedIssue).toBe("lost")
    })

    it("sets stolen issue", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.setSelectedIssue("stolen")
      })

      expect(result.current.state.selectedIssue).toBe("stolen")
    })

    it("sets damaged issue", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.setSelectedIssue("damaged")
      })

      expect(result.current.state.selectedIssue).toBe("damaged")
    })
  })

  /** Lost and stolen lock the card before the request; the flow keeps whether it did,
   *  so it undoes only its own lock. */
  describe("setLockedByFlow", () => {
    it("starts with no lock of its own", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.state.isLockedByFlow).toBe(false)
    })

    /** Leaving the screen and coming back still knows the lock is the flow's. */
    it("remembers its lock when the screen is opened again", () => {
      const first = renderHook(() =>
        useReplaceCardFlow({
          cardId: "card-left",
          isVirtualCard: false,
          initialAddress: mockAddress,
        }),
      )
      act(() => {
        first.result.current.setLockedByFlow(true)
      })
      first.unmount()

      const second = renderHook(() =>
        useReplaceCardFlow({
          cardId: "card-left",
          isVirtualCard: false,
          initialAddress: mockAddress,
        }),
      )

      expect(second.result.current.state.isLockedByFlow).toBe(true)
    })

    it("forgets its lock once the request goes", () => {
      const first = renderHook(() =>
        useReplaceCardFlow({
          cardId: "card-sent",
          isVirtualCard: false,
          initialAddress: mockAddress,
        }),
      )
      act(() => {
        first.result.current.setLockedByFlow(true)
      })
      act(() => {
        first.result.current.completeFlow()
      })
      first.unmount()

      const second = renderHook(() =>
        useReplaceCardFlow({
          cardId: "card-sent",
          isVirtualCard: false,
          initialAddress: mockAddress,
        }),
      )

      expect(second.result.current.state.isLockedByFlow).toBe(false)
    })

    it("keeps that it locked the card, then that it unlocked it", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.setLockedByFlow(true)
      })
      expect(result.current.state.isLockedByFlow).toBe(true)

      act(() => {
        result.current.setLockedByFlow(false)
      })
      expect(result.current.state.isLockedByFlow).toBe(false)
    })
  })

  /** What the flow knows of its lock outlives the screen, so a screen opened again finds
   *  a lock or a change of the flow's that is still unconfirmed or still on its way. */
  describe("the flow's lock on the card", () => {
    const renderFlowFor = (cardId: string) =>
      renderHook(() =>
        useReplaceCardFlow({ cardId, isVirtualCard: false, initialAddress: mockAddress }),
      )

    it("keeps a change it couldn't confirm when the screen is opened again", async () => {
      const first = renderFlowFor("card-unconfirmed")
      await act(() =>
        first.result.current.queueFlowLockDecision(async ({ setFlowLock }) =>
          setFlowLock({ isUnconfirmed: true }),
        ),
      )
      first.unmount()

      const second = renderFlowFor("card-unconfirmed")

      expect(second.result.current.readFlowLock()).toEqual({
        isLocked: false,
        isUnconfirmed: true,
      })
    })

    it("forgets its lock and a change it couldn't confirm once the member freezes or unfreezes the card", async () => {
      const { result } = renderFlowFor("card-taken-over")
      await act(() =>
        result.current.queueFlowLockDecision(async ({ setFlowLock }) =>
          setFlowLock({ isLocked: true, isUnconfirmed: true }),
        ),
      )
      expect(result.current.state.isLockedByFlow).toBe(true)

      act(() => forgetFlowLock("card-taken-over"))

      expect(result.current.state.isLockedByFlow).toBe(false)
      expect(result.current.readFlowLock()).toEqual({
        isLocked: false,
        isUnconfirmed: false,
      })
    })

    it("follows a lock that lands from a screen left since", () => {
      const first = renderFlowFor("card-landing")
      const second = renderFlowFor("card-landing")
      const setLockedFromLeftScreen = first.result.current.setLockedByFlow
      first.unmount()

      act(() => setLockedFromLeftScreen(true))

      expect(second.result.current.state.isLockedByFlow).toBe(true)
    })

    it("runs a decision only after the card's previous one, from a screen left since", async () => {
      const order: string[] = []
      let finishFirst: () => void = () => {}
      const first = renderFlowFor("card-queued")
      const firstDecision = first.result.current.queueFlowLockDecision(
        () =>
          new Promise<void>((resolve) => {
            finishFirst = () => {
              order.push("first")
              resolve()
            }
          }),
      )
      first.unmount()

      const second = renderFlowFor("card-queued")
      const secondDecision = second.result.current.queueFlowLockDecision(async () => {
        order.push("second")
      })
      await Promise.resolve()
      expect(order).toEqual([])

      finishFirst()
      await Promise.all([firstDecision, secondDecision])

      expect(order).toEqual(["first", "second"])
    })

    it("goes on with the next decision after one that fails", async () => {
      const { result } = renderFlowFor("card-failed-decision")
      const failed = result.current.queueFlowLockDecision(async () => {
        throw new Error("read failed")
      })
      const next = result.current.queueFlowLockDecision(async () => "decided")

      await expect(failed).rejects.toThrow("read failed")
      await expect(next).resolves.toBe("decided")
    })

    /** The member froze or unfroze the card while the flow's change was on its way: what
     *  that change leaves no longer speaks for the card, which is the member's now. */
    it("drops what a decision leaves once the member takes the card over during it", async () => {
      const { result } = renderFlowFor("card-frozen-meanwhile")
      let finishDecision: () => void = () => {}
      const decision = result.current.queueFlowLockDecision(
        ({ setFlowLock }) =>
          new Promise<void>((resolve) => {
            finishDecision = () => {
              setFlowLock({ isLocked: true })
              resolve()
            }
          }),
      )
      await Promise.resolve()

      act(() => forgetFlowLock("card-frozen-meanwhile"))
      await act(async () => {
        finishDecision()
        await decision
      })

      expect(result.current.state.isLockedByFlow).toBe(false)
    })

    it("tells a decision whether another one for the card ran first", async () => {
      const { result } = renderFlowFor("card-after-another")
      const first = result.current.queueFlowLockDecision(
        async ({ isAfterAnother }) => isAfterAnother,
      )
      const second = result.current.queueFlowLockDecision(
        async ({ isAfterAnother }) => isAfterAnother,
      )

      await expect(first).resolves.toBe(false)
      await expect(second).resolves.toBe(true)
    })

    it("doesn't hold another card's decision", async () => {
      const { result } = renderFlowFor("card-busy")
      result.current.queueFlowLockDecision(() => new Promise<void>(() => {}))
      const other = renderFlowFor("card-free")

      await expect(
        other.result.current.queueFlowLockDecision(async () => "decided"),
      ).resolves.toBe("decided")
    })
  })

  /** A request the network never answers can't hold the card's decisions for good: once
   *  the previous decision has run for the wait, the next one goes on. */
  describe("a decision that never finishes", () => {
    const renderFlowFor = (cardId: string) =>
      renderHook(() =>
        useReplaceCardFlow({ cardId, isVirtualCard: false, initialAddress: mockAddress }),
      )
    /** Lets queued decisions begin and register their waits. */
    const settle = () => act(async () => {})
    const advance = (ms: number) =>
      act(async () => {
        jest.advanceTimersByTime(ms)
      })
    const never = () => new Promise<void>(() => {})

    beforeEach(() => {
      jest.useFakeTimers()
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it("goes on after the wait, and marks nothing the stuck decision never sent", async () => {
      const first = renderFlowFor("card-stuck-read")
      first.result.current.queueFlowLockDecision(never)
      first.unmount()
      const second = renderFlowFor("card-stuck-read")
      let hasRun = false
      second.result.current.queueFlowLockDecision(async () => {
        hasRun = true
      })
      await settle()

      await advance(PREVIOUS_DECISION_WAIT_MS - 1)
      expect(hasRun).toBe(false)
      await advance(1)

      expect(hasRun).toBe(true)
      expect(second.result.current.readFlowLock().isUnconfirmed).toBe(false)
    })

    /** A lock it sent may still land after the next decision went on, so what it leaves
     *  only says the card needs reading. */
    it("keeps only that the card needs reading from a decision the next one stopped waiting for", async () => {
      const { result } = renderFlowFor("card-overtaken")
      let answerLate: () => void = () => {}
      result.current.queueFlowLockDecision(async ({ setFlowLock }) => {
        setFlowLock({ isUnconfirmed: true })
        await new Promise<void>((resolve) => {
          answerLate = resolve
        })
        setFlowLock({ isLocked: true, isUnconfirmed: false })
      })
      result.current.queueFlowLockDecision(async ({ setFlowLock }) =>
        setFlowLock({ isLocked: false, isUnconfirmed: false }),
      )
      await settle()
      await advance(PREVIOUS_DECISION_WAIT_MS)
      expect(result.current.readFlowLock()).toEqual({
        isLocked: false,
        isUnconfirmed: false,
      })

      await act(async () => answerLate())

      expect(result.current.readFlowLock()).toEqual({
        isLocked: false,
        isUnconfirmed: true,
      })
    })

    /** The wait runs from when the previous decision began, so one queued behind a
     *  decision that is itself still waiting doesn't start alongside it once that one
     *  runs: the second begins 30 seconds after it was queued, the third only 30 seconds
     *  after the second began, not 30 seconds after the third was queued. */
    it("counts the wait from when the previous decision began", async () => {
      const { result } = renderFlowFor("card-chain")
      const started: string[] = []
      result.current.queueFlowLockDecision(never)
      await settle()
      await advance(20_000)
      result.current.queueFlowLockDecision(async () => {
        started.push("second")
        await never()
      })
      await settle()
      await advance(5_000)
      result.current.queueFlowLockDecision(async () => {
        started.push("third")
      })
      await settle()

      await advance(PREVIOUS_DECISION_WAIT_MS - 5_000)
      expect(started).toEqual(["second"])
      await advance(PREVIOUS_DECISION_WAIT_MS - 1)
      expect(started).toEqual(["second"])
      await advance(1)

      expect(started).toEqual(["second", "third"])
    })
  })

  describe("setSelectedDelivery", () => {
    it("sets the chosen delivery", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.setSelectedDelivery("snailMail")
      })

      expect(result.current.state.selectedDelivery).toBe("snailMail")
    })
  })

  describe("toggleUseKycAddress", () => {
    it("chooses the KYC address, then lets it go", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.toggleUseKycAddress()
      })
      expect(result.current.state.useKycAddress).toBe(true)

      act(() => {
        result.current.toggleUseKycAddress()
      })
      expect(result.current.state.useKycAddress).toBe(false)
    })
  })

  describe("setCustomAddress", () => {
    it("updates custom address", () => {
      const { result } = renderPhysicalFlow()

      const newAddress: ShippingAddress = {
        firstName: "Joe",
        lastName: "Nakamoto",
        line1: "456 Oak Avenue",
        line2: "",
        city: "Austin",
        region: "TX",
        postalCode: "73301",
        countryCode: "US",
      }

      act(() => {
        result.current.setCustomAddress(newAddress)
      })

      expect(result.current.state.customAddress).toEqual(newAddress)
    })
  })

  describe("goToNextStep - physical", () => {
    it("advances from ReportIssue to Delivery", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Delivery")
      expect(result.current.stepNumber).toBe(2)
    })

    it("advances from Delivery to Confirm", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.goToNextStep()
      })

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(3)
    })

    it("does not advance past Confirm", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.goToNextStep()
      })

      act(() => {
        result.current.goToNextStep()
      })

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(3)
    })
  })

  describe("goToNextStep - virtual", () => {
    it("advances from ReportIssue to Confirm (skips Delivery)", () => {
      const { result } = renderVirtualFlow()

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(2)
    })

    it("does not advance past Confirm", () => {
      const { result } = renderVirtualFlow()

      act(() => {
        result.current.goToNextStep()
      })

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(2)
    })
  })

  describe("completeFlow", () => {
    it("marks flow as complete", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.completeFlow()
      })

      expect(result.current).toBeTruthy()
    })
  })

  describe("navigation listener", () => {
    it("registers beforeRemove listener", () => {
      renderPhysicalFlow()

      expect(mockAddListener).toHaveBeenCalledWith("beforeRemove", expect.any(Function))
    })

    it("returns unsubscribe function", () => {
      const unsubscribe = jest.fn()
      mockAddListener.mockReturnValue(unsubscribe)

      const { unmount } = renderPhysicalFlow()

      unmount()

      expect(unsubscribe).toHaveBeenCalled()
    })

    it("prevents back at Delivery (physical), goes to ReportIssue", () => {
      const { result } = renderPhysicalFlow()

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Delivery")

      const listener =
        mockAddListener.mock.calls[mockAddListener.mock.calls.length - 1][1]
      const event = { preventDefault: jest.fn() }

      act(() => {
        listener(event)
      })

      expect(event.preventDefault).toHaveBeenCalled()
      expect(result.current.currentStep).toBe("ReportIssue")
    })

    it("prevents back at Confirm (virtual), goes to ReportIssue", () => {
      const { result } = renderVirtualFlow()

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")

      const listener =
        mockAddListener.mock.calls[mockAddListener.mock.calls.length - 1][1]
      const event = { preventDefault: jest.fn() }

      act(() => {
        listener(event)
      })

      expect(event.preventDefault).toHaveBeenCalled()
      expect(result.current.currentStep).toBe("ReportIssue")
    })

    it("does not prevent back at ReportIssue", () => {
      renderPhysicalFlow()

      const listener = mockAddListener.mock.calls[0][1]
      const event = { preventDefault: jest.fn() }

      act(() => {
        listener(event)
      })

      expect(event.preventDefault).not.toHaveBeenCalled()
    })
  })

  describe("multi-step flow", () => {
    it("physical: progresses through all 3 steps", () => {
      const { result } = renderPhysicalFlow()

      expect(result.current.currentStep).toBe("ReportIssue")
      expect(result.current.stepNumber).toBe(1)

      act(() => {
        result.current.setSelectedIssue("lost")
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Delivery")
      expect(result.current.stepNumber).toBe(2)
      expect(result.current.state.selectedIssue).toBe("lost")

      act(() => {
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(3)
      expect(result.current.state.selectedDelivery).toBe("courier")
    })

    it("virtual: progresses through 2 steps (skips Delivery)", () => {
      const { result } = renderVirtualFlow()

      expect(result.current.currentStep).toBe("ReportIssue")
      expect(result.current.stepNumber).toBe(1)

      act(() => {
        result.current.setSelectedIssue("stolen")
        result.current.goToNextStep()
      })

      expect(result.current.currentStep).toBe("Confirm")
      expect(result.current.stepNumber).toBe(2)
      expect(result.current.state.selectedIssue).toBe("stolen")
    })
  })
})
