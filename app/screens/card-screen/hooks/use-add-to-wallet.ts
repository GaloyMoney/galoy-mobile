import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { gql, useApolloClient } from "@apollo/client"
import { useNavigation } from "@react-navigation/native"

import { useCardWalletAddConfirmMutation } from "@app/graphql/generated"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useIsMounted } from "@app/hooks/use-is-mounted"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toastShow } from "@app/utils/toast"

import { WalletAddResult, WalletEligibility, type WalletCard } from "../types"
import { fetchCardProvisioningData } from "../utils/card-provisioning-data"
import {
  addCardToWallet,
  checkWalletEligibility,
  confirmCardInWallet,
} from "../utils/wallet-provisioning"

gql`
  mutation cardWalletAddConfirm($input: CardWalletAddConfirmInput!) {
    cardWalletAddConfirm(input: $input) {
      id
      walletAddedAt
    }
  }
`

/** Cards blink-card has recorded in the wallet in this run of the app, so each screen
 *  that finds one there does not record it again. A failed record is left out, so the
 *  next screen, or the next start, tries once more. */
const recordedHeldCardIds = new Set<string>()

/** How often a card Google is still provisioning is looked at again. */
const PENDING_WALLET_RECHECK_MS = 3000

/** Where the shown card stands with the wallet, and with blink-card's record of it. */
const WalletState = {
  /** No card to ask the wallet about yet. */
  NoCard: "noCard",
  /** The wallet is being asked about the card. */
  Checking: "checking",
  /** The wallet can take the card. */
  Offered: "offered",
  /** The wallet could not be asked, which says nothing about it: an add asks again. */
  CheckFailed: "checkFailed",
  /** No wallet here takes cards. */
  Unavailable: "unavailable",
  /** Google is still provisioning a token for the card, which is watched until it
   *  settles. */
  Provisioning: "provisioning",
  /** The wallet holds the card, and blink-card is about to record it. */
  Held: "held",
  /** The wallet holds the card, and blink-card's record of it is under way. */
  Recording: "recording",
  /** The wallet holds the card but blink-card has not recorded it: an add tries only the
   *  record again, since a second one would push the card to the wallet twice. */
  Unconfirmed: "unconfirmed",
  /** The wallet holds the card and blink-card has recorded it. */
  Added: "added",
} as const

type WalletState = (typeof WalletState)[keyof typeof WalletState]

/** What the wallet's answer makes of the card. */
const STATE_OF_ANSWER: Record<WalletEligibility, WalletState> = {
  [WalletEligibility.Checking]: WalletState.Checking,
  [WalletEligibility.Eligible]: WalletState.Offered,
  [WalletEligibility.Error]: WalletState.CheckFailed,
  [WalletEligibility.Unavailable]: WalletState.Unavailable,
  [WalletEligibility.Pending]: WalletState.Provisioning,
  [WalletEligibility.AlreadyHeld]: WalletState.Held,
}

/** The button stays for a card the wallet can take, after a check that failed, and for
 *  an add blink-card has not recorded yet. */
const OFFERED_STATES: readonly WalletState[] = [
  WalletState.Offered,
  WalletState.CheckFailed,
  WalletState.Unconfirmed,
]

/** Where the card stands is still being worked out: the wallet has not answered, Google
 *  is still provisioning it, or blink-card has not answered its record. */
const SETTLING_STATES: readonly WalletState[] = [
  WalletState.Checking,
  WalletState.Provisioning,
  WalletState.Held,
  WalletState.Recording,
]

export const useAddToWallet = (
  cardId: string | undefined,
  lastFour: string | undefined,
) => {
  const { LL } = useI18nContext()
  const navigation = useNavigation()
  const client = useApolloClient()
  const [confirmWalletAddMutation] = useCardWalletAddConfirmMutation()
  /** Where a card stands, kept with the card it is about. */
  const [cardState, setCardState] = useState<{ card: WalletCard; state: WalletState }>()
  const [isAdding, setIsAdding] = useState(false)
  const { run } = useInFlightGuard()
  const isMounted = useIsMounted()

  const walletCard = useMemo<WalletCard | undefined>(() => {
    if (!cardId) return undefined
    if (!lastFour) return undefined
    return { cardId, lastFour }
  }, [cardId, lastFour])
  const shownCardRef = useRef(walletCard)
  /** Until the shown card's own answer is in, its wallet is still being checked: where a
   *  card shown before it stood is never read as its own. */
  const walletState = useMemo<WalletState>(() => {
    if (!walletCard) return WalletState.NoCard
    if (cardState?.card !== walletCard) return WalletState.Checking
    return cardState.state
  }, [walletCard, cardState])
  /** An answer only lands on the card it was asked for, while its screen is mounted. */
  const isCardShown = useCallback(
    (card: WalletCard) => isMounted() && shownCardRef.current === card,
    [isMounted],
  )
  /** The card is shown on the screen the member is looking at, the only place a wallet
   *  sheet for it may open. */
  const isCardInFront = useCallback(
    (card: WalletCard) => isCardShown(card) && navigation.isFocused(),
    [isCardShown, navigation],
  )
  const settle = useCallback(
    (card: WalletCard, state: WalletState) => {
      if (isCardShown(card)) setCardState({ card, state })
    },
    [isCardShown],
  )

  const confirmWalletAdd = useCallback(
    async (id: string) => {
      const { data } = await confirmWalletAddMutation({
        variables: { input: { cardId: id } },
      })
      if (!data?.cardWalletAddConfirm.walletAddedAt) {
        throw new Error("blink-card did not record the card in the wallet")
      }
    },
    [confirmWalletAddMutation],
  )

  /** A check that fails says nothing about the wallet, so it is kept apart from a wallet
   *  that cannot take the card, and the button stays to try again. */
  const checkEligibility = useCallback(
    (card: WalletCard): Promise<WalletEligibility> =>
      checkWalletEligibility(card).catch(() => WalletEligibility.Error),
    [],
  )

  useEffect(() => {
    shownCardRef.current = walletCard
    if (!walletCard) return

    let isCurrent = true
    const checkWallet = async () => {
      const answer = await checkEligibility(walletCard)
      if (isCurrent) settle(walletCard, STATE_OF_ANSWER[answer])
    }
    checkWallet()

    return () => {
      isCurrent = false
    }
  }, [walletCard, checkEligibility, settle])

  const isProvisioning = walletState === WalletState.Provisioning

  /** A token Google is still provisioning settles on its own, so the wallet is looked at
   *  again while the screen is in front. A check that fails is no news, so only the
   *  wallet's own answer ends the watch: a token that comes to hold the card is recorded,
   *  once, as a card already held, and one that fails offers the add. */
  useEffect(() => {
    if (!isProvisioning || !walletCard) return undefined

    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const lookAgainLater = () => {
      timer = setTimeout(lookAgain, PENDING_WALLET_RECHECK_MS)
    }
    const lookAgain = async () => {
      if (!navigation.isFocused()) {
        lookAgainLater()
        return
      }
      const answer = await checkEligibility(walletCard)
      if (!isCurrent) return
      const isStillPending = answer === WalletEligibility.Pending
      const isCheckFailed = answer === WalletEligibility.Error
      const isStillUnsettled = isStillPending || isCheckFailed
      if (isStillUnsettled) {
        lookAgainLater()
        return
      }
      settle(walletCard, STATE_OF_ANSWER[answer])
    }
    lookAgainLater()

    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [isProvisioning, walletCard, checkEligibility, navigation, settle])

  /** A card the wallet already holds, as after an add whose record failed, possibly
   *  before a restart, is recorded rather than pushed to the wallet again. A record that
   *  does not land leaves the button to try only the record again, as after an add. */
  const recordHeldCard = useCallback(
    async (card: WalletCard) => {
      if (recordedHeldCardIds.has(card.cardId)) {
        settle(card, WalletState.Added)
        return
      }
      settle(card, WalletState.Recording)
      /** A record that joins another screen's add of the card shares its failure, which
       *  leaves the record owed rather than the card stuck mid-record. */
      const result = await confirmCardInWallet(card, confirmWalletAdd).catch(
        () => WalletAddResult.Unconfirmed,
      )
      const isRecorded = result === WalletAddResult.Added
      if (isRecorded) recordedHeldCardIds.add(card.cardId)
      const recordedState = isRecorded ? WalletState.Added : WalletState.Unconfirmed
      settle(card, recordedState)
      const isRecordFailed = result === WalletAddResult.Unconfirmed
      const shouldSayRecordFailed = isRecordFailed && isCardInFront(card)
      if (shouldSayRecordFailed) toastShow({ message: LL.errors.unexpectedError(), LL })
    },
    [settle, confirmWalletAdd, isCardInFront, LL],
  )

  const isHeld = walletState === WalletState.Held
  useEffect(() => {
    if (!isHeld || !walletCard) return
    recordHeldCard(walletCard)
  }, [isHeld, walletCard, recordHeldCard])

  const fetchProvisioningData = useCallback(
    (id: string) => fetchCardProvisioningData(client, id),
    [client],
  )

  /** What the button does now: record an add the wallet already took, look at the wallet
   *  again after a failed check, or push the card to it. */
  const runWalletAdd = useCallback(
    async (card: WalletCard): Promise<WalletAddResult | undefined> => {
      if (walletState === WalletState.Unconfirmed) {
        return confirmCardInWallet(card, confirmWalletAdd)
      }
      /** The wallet sheet opens only while this card is still the one in front, which
       *  the wallet checks right before it shows its sheet. */
      const isAskerInFront = () => isCardInFront(card)
      const callbacks = {
        fetchData: fetchProvisioningData,
        confirm: confirmWalletAdd,
        isAskerInFront,
      }
      if (walletState !== WalletState.CheckFailed) return addCardToWallet(card, callbacks)
      const answer = await checkEligibility(card)
      settle(card, STATE_OF_ANSWER[answer])
      if (answer === WalletEligibility.Error) throw new Error("The wallet check failed")
      if (answer !== WalletEligibility.Eligible) return undefined
      /** A card switched, or a screen left, while the wallet answered does not even ask
       *  blink-card for the card's wallet data. */
      if (!isAskerInFront()) return WalletAddResult.Stale
      return addCardToWallet(card, callbacks)
    },
    [
      walletState,
      checkEligibility,
      settle,
      isCardInFront,
      fetchProvisioningData,
      confirmWalletAdd,
    ],
  )

  const isOffered = OFFERED_STATES.includes(walletState)

  const addToWallet = useCallback(async (): Promise<WalletAddResult | undefined> => {
    /** Only a card the button is offered for: one still being checked, provisioned or
     *  recorded is never pushed to the wallet. */
    if (!walletCard || !isOffered) return undefined

    /** One wallet sheet at a time, and an answer only lands on the screen and the card
     *  that asked for it, while that screen is in front: a card switched or a screen left
     *  mid-add gets a stale answer, so it never moves the member on from elsewhere. */
    return run(async () => {
      const isStillInFront = () => isCardInFront(walletCard)
      setIsAdding(true)
      try {
        const result = await runWalletAdd(walletCard)
        const isCardAdded = result === WalletAddResult.Added
        const isCardUnconfirmed = result === WalletAddResult.Unconfirmed
        if (isCardAdded) {
          recordedHeldCardIds.add(walletCard.cardId)
          settle(walletCard, WalletState.Added)
        }
        if (isCardUnconfirmed) settle(walletCard, WalletState.Unconfirmed)
        /** A sheet closed without the card can leave a token behind, as when the member
         *  leaves Google's identity check, so the wallet is asked again before another
         *  add: a token still being provisioned is watched, never pushed twice. */
        const isSheetClosed = result === WalletAddResult.Cancelled
        if (isSheetClosed) {
          const answer = await checkEligibility(walletCard)
          settle(walletCard, STATE_OF_ANSWER[answer])
        }
        const isAnswerStale = (isCardAdded || isCardUnconfirmed) && !isStillInFront()
        if (isAnswerStale) return WalletAddResult.Stale
        if (isCardUnconfirmed) toastShow({ message: LL.errors.unexpectedError(), LL })
        return result
      } catch {
        /** A screen left mounted under the one the user moved on to keeps its state, but
         *  does not raise its toast over that screen. */
        if (isStillInFront()) toastShow({ message: LL.errors.unexpectedError(), LL })
        return undefined
      } finally {
        if (isMounted()) setIsAdding(false)
      }
    })
  }, [
    walletCard,
    isOffered,
    run,
    isCardInFront,
    runWalletAdd,
    settle,
    checkEligibility,
    isMounted,
    LL,
  ])

  const canAddToWallet = isOffered
  /** Only a wallet that cannot take a card at all: a failed check, a card already held,
   *  or one Google is still provisioning, is not. */
  const isWalletUnavailable = walletState === WalletState.Unavailable
  /** Where the card stands is still being worked out, or an add is running: nothing that
   *  moves the member on should go ahead of it. */
  const isStateSettling = SETTLING_STATES.includes(walletState)
  const isWalletSettling = isAdding || isStateSettling

  return { canAddToWallet, isWalletUnavailable, isWalletSettling, isAdding, addToWallet }
}
