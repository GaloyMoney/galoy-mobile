import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { useShippingAddressDraft } from "@app/screens/card-screen/hooks/use-shipping-address-draft"
import { Delivery, DeliveryType, ShippingAddress } from "@app/screens/card-screen/types"

import { IssueType } from "../steps/types"

export const Step = {
  ReportIssue: "ReportIssue",
  Delivery: "Delivery",
  Confirm: "Confirm",
} as const

export type StepName = (typeof Step)[keyof typeof Step]

export type FlowLock = {
  /** The flow locked the card and hasn't unlocked or replaced it yet. */
  isLocked: boolean
  /** A lock or unlock of the flow's whose answer was lost and that couldn't be read back:
   *  the next decision reads the card first to learn whether it landed. */
  isUnconfirmed: boolean
}

const NO_FLOW_LOCK: FlowLock = { isLocked: false, isUnconfirmed: false }

/** What the flow knows of its own lock on each card, for this app session. It outlives
 *  the screen, so leaving and coming back still knows a lock is the flow's, or that a
 *  change of its own may have landed. */
const flowLocks = new Map<string, FlowLock>()
const flowLockListeners = new Set<() => void>()

type QueuedDecision = {
  /** Settles once the decision begins, after the one before it. */
  started: Promise<void>
  finished: Promise<void>
  /** Called when the next decision stops waiting for this one. What this one leaves after
   *  that only says the card needs reading: a newer decision has gone on without it. */
  overtake: () => void
}

/** Each card's decision on the first step that is still on its way. A screen opened
 *  again waits for it, or the lock or unlock it sent would land after the new decision. */
const flowLockDecisions = new Map<string, QueuedDecision>()

/** How long a decision waits for the card's previous one, counted from when that one
 *  began, or from when this one was queued if that one was already running. Past it, the next decision goes on: a request the network never answers would
 *  otherwise hold the card's decisions until the app restarts. A lock or unlock is marked
 *  unconfirmed before it's sent, so one still on its way is read fresh. */
export const PREVIOUS_DECISION_WAIT_MS = 30_000

/** Moves on when the member freezes or unfreezes the card, so a change of the flow's
 *  sent before it no longer speaks for the card. */
const flowLockGenerations = new Map<string, number>()
const readFlowLockGeneration = (cardId: string) => flowLockGenerations.get(cardId) ?? 0

const readFlowLock = (cardId: string): FlowLock => flowLocks.get(cardId) ?? NO_FLOW_LOCK

const writeFlowLock = (cardId: string, change: Partial<FlowLock>) => {
  const next = { ...readFlowLock(cardId), ...change }
  const isEmpty = !next.isLocked && !next.isUnconfirmed
  if (isEmpty) flowLocks.delete(cardId)
  else flowLocks.set(cardId, next)
  flowLockListeners.forEach((listener) => listener())
}

const subscribeFlowLocks = (listener: () => void) => {
  flowLockListeners.add(listener)
  return () => {
    flowLockListeners.delete(listener)
  }
}

export type FlowLockDecision = {
  /** Another decision for the card ran first, so what the screen read before it may be
   *  out of date. */
  isAfterAnother: boolean
  /** Keeps what this decision's lock or unlock left, unless the member has frozen or
   *  unfrozen the card since the decision began, or the next decision stopped waiting
   *  for this one. */
  setFlowLock: (change: Partial<FlowLock>) => void
  /** Whether the decision still speaks for the card: the member hasn't frozen or unfrozen
   *  it since the decision began, and the next decision hasn't stopped waiting for it. One
   *  that no longer does sends nothing more. */
  isCurrent: () => boolean
}

const waitAtMost = (pending: Promise<void>, ms: number, onTimeout: () => void) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      onTimeout()
      resolve()
    }, ms)
    pending.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })

/** What a decision overtaken by the next one leaves: only that the card needs reading. */
const OVERTAKEN_CHANGE: Partial<FlowLock> = { isUnconfirmed: true }

/** Runs a decision once the card's previous one has finished, from this screen or one
 *  left since, or once that one has run for too long. */
const queueFlowLockDecision = <T>(
  cardId: string,
  decide: (decision: FlowLockDecision) => Promise<T>,
): Promise<T> => {
  const previous = flowLockDecisions.get(cardId)
  const isAfterAnother = previous !== undefined
  const previousFinished = previous
    ? previous.started.then(() =>
        waitAtMost(previous.finished, PREVIOUS_DECISION_WAIT_MS, previous.overtake),
      )
    : Promise.resolve()

  let isOvertaken = false
  let markStarted: () => void = () => {}
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })

  const decision = previousFinished.then(() => {
    markStarted()
    const generation = readFlowLockGeneration(cardId)
    const isTakenOver = () => readFlowLockGeneration(cardId) !== generation
    const setFlowLock = (change: Partial<FlowLock>) => {
      if (isTakenOver()) return
      writeFlowLock(cardId, isOvertaken ? OVERTAKEN_CHANGE : change)
    }
    const isCurrent = () => !isTakenOver() && !isOvertaken
    return decide({ isAfterAnother, setFlowLock, isCurrent })
  })
  const finished = decision.then(
    () => undefined,
    () => undefined,
  )
  const queued: QueuedDecision = {
    started,
    finished,
    overtake: () => {
      isOvertaken = true
    },
  }
  flowLockDecisions.set(cardId, queued)
  finished.then(() => {
    const isLatest = flowLockDecisions.get(cardId) === queued
    if (isLatest) flowLockDecisions.delete(cardId)
  })
  return decision
}

/** A freeze or unfreeze the member makes takes the card over: no lock of the flow's is
 *  left on it to undo, and no change of its own left to confirm. */
export const forgetFlowLock = (cardId: string) => {
  flowLockGenerations.set(cardId, readFlowLockGeneration(cardId) + 1)
  writeFlowLock(cardId, NO_FLOW_LOCK)
}

const PHYSICAL_STEPS: StepName[] = [Step.ReportIssue, Step.Delivery, Step.Confirm]
const VIRTUAL_STEPS: StepName[] = [Step.ReportIssue, Step.Confirm]

type FlowState = {
  selectedIssue: IssueType | null
  /** Lost and stolen lock the card before the request goes. Only a lock the flow made is
   *  undone, never a freeze the member made before. */
  isLockedByFlow: boolean
  selectedDelivery: DeliveryType
  useKycAddress: boolean
  customAddress: ShippingAddress
}

type UseReplaceCardFlowParams = {
  cardId: string
  isVirtualCard: boolean
  initialAddress: ShippingAddress | null
}

type UseReplaceCardFlowReturn = {
  currentStep: StepName
  stepNumber: number
  totalSteps: number
  stepOrder: StepName[]
  state: FlowState
  setSelectedIssue: (issue: IssueType) => void
  setSelectedDelivery: (delivery: DeliveryType) => void
  toggleUseKycAddress: () => void
  setCustomAddress: (address: ShippingAddress) => void
  goToNextStep: () => void
  setLockedByFlow: (isLocked: boolean) => void
  /** The flow's lock on the card as it is now, read outside a render. */
  readFlowLock: () => FlowLock
  queueFlowLockDecision: <T>(
    decide: (decision: FlowLockDecision) => Promise<T>,
  ) => Promise<T>
  completeFlow: () => void
}

export const useReplaceCardFlow = ({
  cardId,
  isVirtualCard,
  initialAddress,
}: UseReplaceCardFlowParams): UseReplaceCardFlowReturn => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const stepOrder = useMemo(
    () => (isVirtualCard ? VIRTUAL_STEPS : PHYSICAL_STEPS),
    [isVirtualCard],
  )

  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  const [selectedIssue, setSelectedIssue] = useState<IssueType | null>(null)
  const isLockedByFlow = useSyncExternalStore(
    subscribeFlowLocks,
    () => readFlowLock(cardId).isLocked,
  )
  /** The courier is the only delivery offered, so it starts chosen. */
  const [selectedDelivery, setSelectedDelivery] = useState<DeliveryType>(Delivery.Courier)
  /** Unticked by default: the KYC address is a choice, never the default (D42, D123). */
  const [useKycAddress, setUseKycAddress] = useState(false)
  const [customAddress, setCustomAddress] = useShippingAddressDraft(initialAddress)
  const isCompleteRef = useRef(false)

  const currentStep = stepOrder[currentStepIndex]
  const stepNumber = currentStepIndex + 1
  const totalSteps = stepOrder.length

  const goToNextStep = useCallback(() => {
    setCurrentStepIndex((prev) => Math.min(prev + 1, stepOrder.length - 1))
  }, [stepOrder.length])

  const goToPreviousStep = useCallback(() => {
    if (currentStepIndex === 0) return false
    setCurrentStepIndex((prev) => prev - 1)
    return true
  }, [currentStepIndex])

  const setLockedByFlow = useCallback(
    (isLocked: boolean) => writeFlowLock(cardId, { isLocked }),
    [cardId],
  )
  const readCardFlowLock = useCallback(() => readFlowLock(cardId), [cardId])
  const queueCardFlowLockDecision = useCallback(
    <T>(decide: (decision: FlowLockDecision) => Promise<T>) =>
      queueFlowLockDecision(cardId, decide),
    [cardId],
  )

  const toggleUseKycAddress = useCallback(() => {
    setUseKycAddress((prev) => !prev)
  }, [])

  /** Once the request goes, the lock belongs to the replacement, not to the flow. */
  const completeFlow = useCallback(() => {
    isCompleteRef.current = true
    forgetFlowLock(cardId)
  }, [cardId])

  useEffect(() => {
    return navigation.addListener("beforeRemove", (e) => {
      if (isCompleteRef.current) return

      if (goToPreviousStep()) {
        e.preventDefault()
      }
    })
  }, [navigation, goToPreviousStep])

  return {
    currentStep,
    stepNumber,
    totalSteps,
    stepOrder,
    state: {
      selectedIssue,
      isLockedByFlow,
      selectedDelivery,
      useKycAddress,
      customAddress,
    },
    setSelectedIssue,
    setSelectedDelivery,
    toggleUseKycAddress,
    setCustomAddress,
    goToNextStep,
    setLockedByFlow,
    readFlowLock: readCardFlowLock,
    queueFlowLockDecision: queueCardFlowLockDecision,
    completeFlow,
  }
}
