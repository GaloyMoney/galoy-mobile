import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { DefaultContext } from "@apollo/client"

import {
  CardCollateralDepositMethod,
  HomeAuthedDocument,
  Network,
  PaymentSendResult,
  TxDirection,
  TxStatus,
  useCardCollateralDepositIntentLazyQuery,
  useHomeUnauthedQuery,
  useLnInvoicePaymentSendMutation,
  useSendAttemptByPaymentHashLazyQuery,
} from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import {
  CardDepositIntentError,
  useCardDepositIntentCreate,
} from "@app/hooks/use-card-deposit-intent"
import { createInFlightGuard, InFlightStatus } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { haptics } from "@app/utils/haptics"
import {
  getHashFromInvoice,
  Network as NetworkLibGaloy,
} from "@blinkbitcoin/blink-client"

import { CardMoveDeadline, CardMoveOutcome, startCardMoveDeadline } from "./card-move"
import {
  onDepositCreated,
  onDepositStatus,
  onKeptUnreadable,
  onOutcomeShown,
  onPaymentAnswer,
  onSwipe,
  onWalletRecord,
  TopUpContext,
  TopUpMessage,
  TopUpPaymentAnswer,
  TopUpRequest,
  TopUpState,
  TopUpTransition,
} from "./card-top-up-machine"
import {
  CardTopUpAttempt,
  forgetCardTopUpAttempt,
  forgetCardTopUpWithSupport,
  loadCardTopUpAttempt,
  loadCardTopUpWithSupport,
  saveCardTopUpAttempt,
  saveCardTopUpWithSupport,
  UnreadableCardMoveError,
} from "./card-transfer-attempt"
import {
  CardMoveAcknowledgement,
  CardMoveConfirmation,
  useCardMoveConfirmation,
} from "./use-card-move-confirmation"
import { useCardMoveOwner } from "./use-card-move-owner"

export { CARD_TOP_UP_RULE_OUT_MS } from "./card-top-up-machine"

export type CardTopUp = {
  execute: (request: TopUpRequest) => Promise<void>
  loading: boolean
  errorMessage?: string
  /** A top-up held for the member's go-ahead, with what they're shown. */
  confirmation?: CardMoveConfirmation
  /** Sends the held top-up, as the member confirmed it. */
  confirm: () => Promise<void>
  /** Drops the held top-up: nothing is sent, and what's kept stays. */
  dismiss: () => void
  /** The member saw how the last top-up ended, on its confirmation. */
  outcomeShown: () => Promise<void>
}

/** One top-up at a time on this phone, whichever screen it was swiped on: a confirmation
 *  left and opened again while a deposit is being made could otherwise read nothing kept
 *  and pay a second one. The move's deadline bounds how long it holds the turn. */
const topUpGuard = createInFlightGuard()

type WalletTransaction = { status: TxStatus; direction: TxDirection }

/** Whether the wallet's record of an invoice shows it paid: settled, still on its way, or
 *  neither (no send, or only failed ones, which gave the sats back). */
const paymentStatusOf = (
  transactions: ReadonlyArray<WalletTransaction>,
): TxStatus | undefined => {
  const statuses = transactions
    .filter(({ direction }) => direction === TxDirection.Send)
    .map(({ status }) => status)
  if (statuses.includes(TxStatus.Success)) return TxStatus.Success
  if (statuses.includes(TxStatus.Pending)) return TxStatus.Pending
  return undefined
}

/** An invoice's payment hash, or undefined when it doesn't decode for the network. */
const paymentHashOf = (invoice: string, network: Network): string | undefined => {
  try {
    return getHashFromInvoice(invoice, network as NetworkLibGaloy)
  } catch {
    return undefined
  }
}

const messageOfRefusal = (
  { code, retryAfterSeconds }: CardDepositIntentError,
  LL: TranslationFunctions,
): string => {
  if (code === "RATE_LIMIT_EXCEEDED" && retryAfterSeconds !== undefined) {
    return LL.CardFlow.CardBalanceTransfer.waitAndRetry({ seconds: retryAfterSeconds })
  }
  if (code === "TOO_MANY_PENDING_DEPOSIT_INTENTS") {
    return LL.CardFlow.CardBalanceTransfer.tooManyPending()
  }
  return LL.common.error()
}

const isSameAttempt = (a: CardTopUpAttempt | null, b: CardTopUpAttempt | null) =>
  JSON.stringify(a) === JSON.stringify(b)

/** Which kept records couldn't be read. */
type Unreadable = { current: boolean; withSupport: boolean }
const NONE_UNREADABLE: Unreadable = { current: false, withSupport: false }

/** Where each kept record lives. */
const SLOTS = {
  current: { save: saveCardTopUpAttempt, forget: forgetCardTopUpAttempt },
  withSupport: { save: saveCardTopUpWithSupport, forget: forgetCardTopUpWithSupport },
} as const
type Slot = keyof typeof SLOTS

/** Writes one kept record: saved when it holds a deposit, forgotten when it doesn't. */
const writeSlot = (slot: Slot, ownerId: string, attempt: CardTopUpAttempt | null) =>
  attempt ? SLOTS[slot].save(ownerId, attempt) : SLOTS[slot].forget(ownerId)

type Keeping = {
  ownerId: string
  before: TopUpState
  transition: TopUpTransition
  /** Records that couldn't be read, dropped once the member went ahead of them. */
  unreadable: Unreadable
}

/**
 * Keeps what a transition left: each record that changed, and one that couldn't be read
 * once the member went ahead of it. A deposit about to be paid is kept first, and a write
 * that fails throws, so it isn't paid unkept. Any other write that fails is reported: the
 * next move then reads what was kept before.
 */
const keep = async ({ ownerId, before, transition, unreadable }: Keeping) => {
  const { state, step } = transition
  /** Saves go before removals, so a deposit moving from one record to the other is never
   *  in neither, if the app stops between the two writes. */
  const changed = (Object.keys(SLOTS) as Slot[])
    .filter((slot) => unreadable[slot] || !isSameAttempt(before[slot], state[slot]))
    .sort((a, b) => Number(state[a] === null) - Number(state[b] === null))
  const write = async () => {
    for (const slot of changed) await writeSlot(slot, ownerId, state[slot])
  }
  if (step.kind === "pay") {
    await write()
    return
  }
  try {
    await write()
  } catch (err) {
    recordAppError(toError(err))
  }
}

/** Whether a transition ends the move telling or asking the member something. */
const isToTheMember = ({ step }: TopUpTransition) =>
  step.kind === "tell" || step.kind === "ask"

/** The move swiped, what it's for, and what its requests go out with. */
type Move = { ownerId: string; ctx: TopUpContext; deadline: CardMoveDeadline }

/**
 * Moves funds from a wallet into the Card Balance: blink-card names a Lightning invoice
 * for the amount, and the wallet pays it. The payment is never retried by itself.
 *
 * The deposit is kept on the phone from before its invoice is paid until blink-card has
 * credited it, so leaving the screen or restarting the app doesn't lose it. What each
 * answer leaves to do is `card-top-up-machine`'s: this hook reads and keeps its state,
 * and carries out its steps.
 */
export const useCardTopUp = ({
  onSuccess,
}: {
  onSuccess: (outcome: CardMoveOutcome) => void
}): CardTopUp => {
  const { LL } = useI18nContext()
  const readOwner = useCardMoveOwner()
  /** A top-up swiped on another screen and still out shows here as one in progress. */
  const isTurnTaken = useSyncExternalStore(topUpGuard.subscribe, topUpGuard.isRunning)
  const { create, loading: isCreating } = useCardDepositIntentCreate()
  const [readDeposit, { loading: isReading }] = useCardCollateralDepositIntentLazyQuery({
    fetchPolicy: "network-only",
  })
  const [readPayments, { loading: isReadingPayments }] =
    useSendAttemptByPaymentHashLazyQuery({ fetchPolicy: "no-cache" })
  const { data: unauthedData } = useHomeUnauthedQuery({ fetchPolicy: "cache-first" })
  const network = unauthedData?.globals?.network
  const [lnInvoicePaymentSend, { loading: isPaying }] = useLnInvoicePaymentSendMutation()
  const [errorMessage, setErrorMessage] = useState<string | undefined>()
  const held = useCardMoveConfirmation<TopUpRequest>()
  /** The deposit of the move this confirmation ended, whose outcome it shows. */
  const shownDeposit = useRef<string | undefined>(undefined)
  const isMounted = useRef(true)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  const fail = (message: string) => {
    setErrorMessage(message)
    haptics.error()
  }

  /** One kept record, or null when it can't be read. A read that fails throws. */
  const loadSlot = async (
    load: (ownerId: string) => Promise<CardTopUpAttempt | null>,
    ownerId: string,
  ): Promise<{ attempt: CardTopUpAttempt | null; isUnreadable: boolean }> => {
    try {
      return { attempt: await load(ownerId), isUnreadable: false }
    } catch (err) {
      if (!(err instanceof UnreadableCardMoveError)) throw err
      return { attempt: null, isUnreadable: true }
    }
  }

  const load = async (
    ownerId: string,
  ): Promise<{ state: TopUpState; unreadable: Unreadable }> => {
    const current = await loadSlot(loadCardTopUpAttempt, ownerId)
    const withSupport = await loadSlot(loadCardTopUpWithSupport, ownerId)
    return {
      state: { current: current.attempt, withSupport: withSupport.attempt },
      unreadable: {
        current: current.isUnreadable,
        withSupport: withSupport.isUnreadable,
      },
    }
  }

  /** Where blink-card has the deposit. A look that fails throws: it is no answer. */
  const statusOf = async (intentId: string, context: DefaultContext) => {
    const { data, error } = await readDeposit({ variables: { intentId }, context })
    if (error) throw error
    return data?.cardCollateralDepositIntent?.status
  }

  /** Whether the kept invoice's payment left the wallet, by the wallet's own record of
   *  it: settled, still on its way, or never (none, or only failed ones). A look that
   *  fails, or finds no record to read, throws. */
  const paymentOf = async (
    { destination, walletId }: CardTopUpAttempt,
    context: DefaultContext,
  ) => {
    const paymentHash = network ? paymentHashOf(destination, network) : undefined
    if (!paymentHash) throw new Error("Card deposit invoice without a payment hash")

    const { data, error } = await readPayments({
      variables: { walletId, paymentHash },
      context,
    })
    if (error) throw error
    const transactions = data?.me?.defaultAccount?.walletById?.transactionsByPaymentHash
    if (!transactions) throw new Error("Card deposit payment without a wallet record")
    return paymentStatusOf(transactions)
  }

  /** How the wallet answered paying the invoice. A payment that throws is no answer. */
  const pay = async (
    { walletId, destination }: CardTopUpAttempt,
    deadline: CardMoveDeadline,
  ): Promise<TopUpPaymentAnswer> => {
    try {
      const { data, errors } = await lnInvoicePaymentSend({
        variables: { input: { walletId, paymentRequest: destination } },
        refetchQueries: [HomeAuthedDocument],
        context: deadline.context,
      })
      const payload = data?.lnInvoicePaymentSend
      const status = payload?.status
      if (status === PaymentSendResult.Success) {
        return { kind: "paid", outcome: CardMoveOutcome.Done }
      }
      if (status === PaymentSendResult.Pending) {
        return { kind: "paid", outcome: CardMoveOutcome.OnItsWay }
      }
      if (status === PaymentSendResult.AlreadyPaid) return { kind: "alreadyPaid" }
      const failure = errors?.length
        ? getErrorMessages(errors)
        : payload?.errors[0]?.message
      const isAnswered = Boolean(payload) || Boolean(errors?.length)
      if (isAnswered) return { kind: "unpaid", failure }
      return { kind: "noAnswer", isGivenUp: false, failure }
    } catch (err) {
      const paymentError = toError(err)
      recordAppError(paymentError)
      return {
        kind: "noAnswer",
        isGivenUp: deadline.hasPassed(),
        failure: paymentError.message,
      }
    }
  }

  const messageOf = (message: TopUpMessage): string => {
    switch (message.kind) {
      case "arrived":
        return LL.CardFlow.CardBalanceTransfer.earlierTransferArrived()
      case "pending":
        return LL.CardFlow.CardBalanceTransfer.earlierTransferPending()
      case "failure":
        return message.text
      case "error":
        return LL.common.error()
    }
  }

  /** A new deposit, or the member told why there's none. */
  const startDeposit = async (
    state: TopUpState,
    { ctx, deadline }: Move,
  ): Promise<TopUpTransition | undefined> => {
    const { walletId, amountSats } = ctx.request
    const { intent, error } = await create(
      amountSats,
      CardCollateralDepositMethod.Lightning,
      deadline.context,
    )
    if (!intent) {
      if (error) recordAppError(new Error(`Card deposit refused: ${error.message}`))
      fail(error ? messageOfRefusal(error, LL) : LL.common.error())
      return undefined
    }
    return onDepositCreated(state, {
      intentId: intent.intentId,
      destination: intent.destination,
      amountSats,
      expiresAt: intent.expiresAt,
      walletId,
      sentAtMs: Date.now(),
    })
  }

  /** The next transition after a step that reads or sends, or undefined when the move
   *  ends on it. */
  const carryOut = async (
    { state, step }: TopUpTransition,
    move: Move,
  ): Promise<TopUpTransition | undefined> => {
    const ctx = { ...move.ctx, nowMs: Date.now() }
    const { context } = move.deadline
    switch (step.kind) {
      case "create":
        return startDeposit(state, move)
      case "pay": {
        const answer = await pay(step.attempt, move.deadline)
        return onPaymentAnswer(state, answer, step.isResent)
      }
      case "readDeposit": {
        try {
          const status = await statusOf(step.attempt.intentId, context)
          const { isAfterAlreadyPaid } = step
          return onDepositStatus(state, { status, isAfterAlreadyPaid }, ctx)
        } catch (err) {
          /** Paid but unread: still being confirmed, and the move stays kept. */
          if (!step.isAfterAlreadyPaid) throw err
          recordAppError(toError(err))
          fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
          return undefined
        }
      }
      case "readWallet":
        return onWalletRecord(state, await paymentOf(step.attempt, context), ctx)
      case "ask":
        held.hold(move.ctx.request, step.acknowledgement, {
          pendingAmountSats: step.pendingAmountSats,
        })
        haptics.error()
        return undefined
      case "tell":
        fail(messageOf(step.message))
        return undefined
      case "succeed":
        shownDeposit.current = state.current?.intentId
        haptics.success()
        onSuccess(step.outcome)
        return undefined
    }
  }

  /** Carries out the machine's steps until the move ends, keeping each state it leaves. */
  const topUp = async (move: Move) => {
    const { state: loaded, unreadable } = await load(move.ownerId)
    const isAnyUnreadable = unreadable.current || unreadable.withSupport
    let before = loaded
    let transition: TopUpTransition | undefined = isAnyUnreadable
      ? onKeptUnreadable(loaded, move.ctx)
      : onSwipe(loaded, move.ctx)
    /** A record that can't be read is dropped once the member went ahead of it, also when
     *  the move then asks about a deposit with support. */
    const isUnreadableConfirmed = move.ctx.acknowledgement?.kind === "unreadable"
    let unreadableLeft = isUnreadableConfirmed ? unreadable : NONE_UNREADABLE
    while (transition) {
      /** A message or question for a confirmation no longer on screen reaches nobody: what
       *  it would keep as told stays as it was, and the next swipe tells it again. */
      const isToNobody = !isMounted.current && isToTheMember(transition)
      if (isToNobody) return
      await keep({
        ownerId: move.ownerId,
        before,
        transition,
        unreadable: unreadableLeft,
      })
      unreadableLeft = NONE_UNREADABLE
      before = transition.state
      transition = await carryOut(transition, move)
    }
  }

  const run = async (
    request: TopUpRequest,
    acknowledgement?: CardMoveAcknowledgement,
  ) => {
    setErrorMessage(undefined)
    const result = await topUpGuard.attempt(async () => {
      const deadline = startCardMoveDeadline()
      try {
        const ownerId = await readOwner(deadline.context)
        if (!ownerId) {
          fail(LL.common.error())
          return
        }
        const ctx = { request, acknowledgement, nowMs: Date.now() }
        await topUp({ ownerId, ctx, deadline })
      } catch (err) {
        recordAppError(toError(err))
        fail(LL.common.error())
      } finally {
        deadline.clear()
      }
    })
    if (result.status === InFlightStatus.AlreadyRunning) {
      fail(LL.CardFlow.CardBalanceTransfer.earlierTransferPending())
    }
  }

  const execute = (request: TopUpRequest) => run(request)

  const confirm = async () => {
    const heldMove = held.release()
    if (heldMove) await run(heldMove.request, heldMove.acknowledgement)
  }

  /** Keeps that the member saw the outcome. A read or write that fails is reported: the
   *  next swipe then shows it again, and nothing moves on it. */
  const outcomeShown = async () => {
    try {
      const ownerId = await readOwner()
      if (!ownerId) return
      const intentId = shownDeposit.current
      if (!intentId) return
      const current = await loadCardTopUpAttempt(ownerId)
      const shown = onOutcomeShown({ current, withSupport: null }, intentId).current
      if (shown && !isSameAttempt(current, shown)) {
        await saveCardTopUpAttempt(ownerId, shown)
      }
    } catch (err) {
      recordAppError(toError(err))
    }
  }

  const loading = isCreating || isReading || isReadingPayments || isPaying || isTurnTaken
  return {
    execute,
    loading,
    errorMessage,
    confirmation: held.confirmation,
    confirm,
    dismiss: held.drop,
    outcomeShown,
  }
}
