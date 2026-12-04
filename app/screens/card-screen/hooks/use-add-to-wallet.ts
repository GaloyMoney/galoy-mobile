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

export const useAddToWallet = (
  cardId: string | undefined,
  lastFour: string | undefined,
) => {
  const { LL } = useI18nContext()
  const navigation = useNavigation()
  const client = useApolloClient()
  const [confirmWalletAddMutation] = useCardWalletAddConfirmMutation()
  /** The wallet's answer, kept with the card it was asked about. */
  const [walletCheck, setWalletCheck] = useState<{
    card: WalletCard
    eligibility: WalletEligibility
  }>()
  const [isAdded, setIsAdded] = useState(false)
  /** The wallet took the card but blink-card has not recorded it: only the record is
   *  tried again, since a second add would push the card to the wallet twice. */
  const [isUnconfirmed, setIsUnconfirmed] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const { run } = useInFlightGuard()
  const isMounted = useIsMounted()

  const walletCard = useMemo<WalletCard | undefined>(() => {
    if (!cardId) return undefined
    if (!lastFour) return undefined
    return { cardId, lastFour }
  }, [cardId, lastFour])
  const shownCardRef = useRef(walletCard)
  /** Until the shown card's own answer is in, its wallet is still being checked: the
   *  answer for a card shown before it is never read as its own. */
  const isCheckForShownCard = walletCheck !== undefined && walletCheck.card === walletCard
  const eligibility = isCheckForShownCard
    ? walletCheck.eligibility
    : WalletEligibility.Checking
  /** The held card this screen has tried to record, so a record that fails falls to the
   *  button rather than starting again on the next draw. */
  const recordTriedCardRef = useRef<WalletCard | undefined>(undefined)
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
    setIsAdded(false)
    setIsUnconfirmed(false)
    if (!walletCard) return

    let isCurrent = true
    const checkWallet = async () => {
      const answer = await checkEligibility(walletCard)
      if (isCurrent) setWalletCheck({ card: walletCard, eligibility: answer })
    }
    checkWallet()

    return () => {
      isCurrent = false
    }
  }, [walletCard, checkEligibility])

  const isWalletPending = eligibility === WalletEligibility.Pending

  /** A token Google is still provisioning settles on its own, so the wallet is looked at
   *  again while the screen is in front: a token that comes to hold the card is recorded,
   *  once, as a card already held, and one that fails offers the add. */
  useEffect(() => {
    if (!isWalletPending || !walletCard) return undefined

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
      if (isStillPending) {
        lookAgainLater()
        return
      }
      setWalletCheck({ card: walletCard, eligibility: answer })
    }
    lookAgainLater()

    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [isWalletPending, walletCard, checkEligibility, navigation])

  /** A card the wallet already holds, as after an add whose record failed, possibly
   *  before a restart, is recorded rather than pushed to the wallet again. A record that
   *  does not land leaves the button to try only the record again, as after an add. */
  useEffect(() => {
    const isHeld = eligibility === WalletEligibility.AlreadyHeld
    if (!isHeld || !walletCard) return
    if (recordedHeldCardIds.has(walletCard.cardId)) return
    if (recordTriedCardRef.current === walletCard) return
    recordTriedCardRef.current = walletCard

    const recordHeldCard = async () => {
      const result = await confirmCardInWallet(walletCard, confirmWalletAdd)
      const isRecorded = result === WalletAddResult.Added
      if (isRecorded) recordedHeldCardIds.add(walletCard.cardId)
      if (!isCardShown(walletCard)) return
      setIsAdded(isRecorded)
      setIsUnconfirmed(!isRecorded)
      const isRecordFailed = result === WalletAddResult.Unconfirmed
      const shouldSayRecordFailed = isRecordFailed && navigation.isFocused()
      if (shouldSayRecordFailed) toastShow({ message: LL.errors.unexpectedError(), LL })
    }
    recordHeldCard()
  }, [eligibility, walletCard, confirmWalletAdd, isCardShown, navigation, LL])

  const fetchProvisioningData = useCallback(
    (id: string) => fetchCardProvisioningData(client, id),
    [client],
  )

  /** What the button does now: record an add the wallet already took, look at the wallet
   *  again after a failed check, or push the card to it. */
  const runWalletAdd = useCallback(
    async (card: WalletCard): Promise<WalletAddResult | undefined> => {
      if (isUnconfirmed) return confirmCardInWallet(card, confirmWalletAdd)
      /** The wallet sheet opens only while this card is still the one in front, which the
       *  add checks once its data is in, right before the sheet. */
      const isAskerInFront = () => isCardInFront(card)
      const callbacks = {
        fetchData: fetchProvisioningData,
        confirm: confirmWalletAdd,
        isAskerInFront,
      }
      if (eligibility !== WalletEligibility.Error) return addCardToWallet(card, callbacks)
      const answer = await checkEligibility(card)
      if (isCardShown(card)) setWalletCheck({ card, eligibility: answer })
      if (answer === WalletEligibility.Error) throw new Error("The wallet check failed")
      if (answer !== WalletEligibility.Eligible) return undefined
      /** A card switched, or a screen left, while the wallet answered does not even ask
       *  blink-card for the card's wallet data. */
      if (!isAskerInFront()) return WalletAddResult.Stale
      return addCardToWallet(card, callbacks)
    },
    [
      isUnconfirmed,
      eligibility,
      checkEligibility,
      isCardShown,
      isCardInFront,
      fetchProvisioningData,
      confirmWalletAdd,
    ],
  )

  const addToWallet = useCallback(async (): Promise<WalletAddResult | undefined> => {
    if (!walletCard) return undefined

    /** One wallet sheet at a time, and an answer only lands on the screen and the card
     *  that asked for it, while that screen is in front: a card switched or a screen left
     *  mid-add gets a stale answer, so it never moves the member on from elsewhere. */
    return run(async () => {
      const isStillShown = () => isCardShown(walletCard)
      const isStillInFront = () => isCardInFront(walletCard)
      setIsAdding(true)
      try {
        const result = await runWalletAdd(walletCard)
        const isCardAdded = result === WalletAddResult.Added
        const isCardUnconfirmed = result === WalletAddResult.Unconfirmed
        if (isCardAdded) recordedHeldCardIds.add(walletCard.cardId)
        /** A wallet busy with another card, or an add that came too late to open its
         *  sheet, did nothing here, so a record still owed keeps its button. */
        const isBusy = result === WalletAddResult.Busy
        const isStale = result === WalletAddResult.Stale
        const isWalletUntouched = isBusy || isStale
        const shouldUpdateState = isStillShown() && !isWalletUntouched
        if (shouldUpdateState) {
          setIsAdded(isCardAdded)
          setIsUnconfirmed(isCardUnconfirmed)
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
  }, [walletCard, run, isCardShown, isCardInFront, isMounted, runWalletAdd, LL])

  /** The button stays for a card the wallet can take, after a check that failed, and for
   *  an add blink-card has not recorded yet; a card already held is recorded, not added. */
  const isOffered =
    eligibility === WalletEligibility.Eligible || eligibility === WalletEligibility.Error
  const canAddToWallet = !isAdded && (isOffered || isUnconfirmed)
  /** Only a wallet that cannot take a card at all: a failed check, a card already held,
   *  or one Google is still provisioning, is not. */
  const isWalletUnavailable = eligibility === WalletEligibility.Unavailable

  return { canAddToWallet, isWalletUnavailable, isWalletPending, isAdding, addToWallet }
}
