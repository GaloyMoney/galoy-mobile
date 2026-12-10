import React, { useCallback, useRef } from "react"
import { useFocusEffect } from "@react-navigation/native"

import { CardStatusLayout } from "@app/components/card-screen"
import { CardActivationStep } from "@app/graphql/generated"
import { useCardActivation, useCardData } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"

import { useAddToWallet } from "../hooks/use-add-to-wallet"
import { WalletAddResult } from "../types"
import { isCardFrozen } from "../utils/card-display"

/** Offers the wallet, once, to a member whose first way was the physical card. */
export const CardWalletOfferScreen: React.FC = () => {
  const { LL } = useI18nContext()
  /** The newest card blink-card has not given up on: a failed order or a canceled card
   *  is never the one offered to the wallet. */
  const { pinCard: card, hasLoaded, loading } = useCardData()
  const { isPending, moveOn } = useCardActivation({
    step: CardActivationStep.OfferOtherWay,
  })
  /** Skip waits while the wallet is asked about the card, while Google is still
   *  provisioning it, while its record is under way and while an add runs, so a card
   *  that lands in the wallet is recorded before the member goes on. */
  const { canAddToWallet, isWalletUnavailable, isWalletSettling, addToWallet } =
    useAddToWallet(card?.id, card?.lastFour)
  const hasPassedOverRef = useRef(false)

  /** A phone whose wallet cannot take the card has nothing to offer here, so the member
   *  goes on as if they had skipped it. Only once the activation is read: moving on
   *  without it would land them on the dashboard. */
  const shouldPassOver = isPending && isWalletUnavailable
  useFocusEffect(
    useCallback(() => {
      if (!shouldPassOver) return
      if (hasPassedOverRef.current) return
      hasPassedOverRef.current = true
      moveOn(CardActivationStep.OfferOtherWay)
    }, [shouldPassOver, moveOn]),
  )

  const handleAddToWallet = async () => {
    const result = await addToWallet()
    const isCardAdded = result === WalletAddResult.Added
    if (isCardAdded) moveOn(CardActivationStep.OfferOtherWay, { isWalletAdded: true })
  }

  const handleSkipPress = () => {
    moveOn(CardActivationStep.OfferOtherWay)
  }

  const isFrozen = card ? isCardFrozen(card.status) : false
  /** Until the cards are first read, the card whose wallet must settle is not known yet,
   *  so Skip waits for it too. A read that fails, or finds no card, lets the member go
   *  on; a later read keeps the cards already known. */
  const isFirstCardReadPending = loading && !hasLoaded
  const isSkipHeld = isWalletSettling || isFirstCardReadPending

  return (
    <CardStatusLayout
      title={LL.CardFlow.AddToMobileWallet.addYourCard()}
      subtitle={LL.CardFlow.AddToMobileWallet.addYourCardDescription()}
      secondaryButtonLabel={LL.CardFlow.Activation.skipForNow()}
      onSecondaryButtonPress={handleSkipPress}
      iconName="physical-card"
      cardId={card?.id}
      cardNumber={card?.lastFour}
      isFrozen={isFrozen}
      showAddToWallet={canAddToWallet}
      onAddToWallet={handleAddToWallet}
      isAddingToWallet={isSkipHeld}
    />
  )
}
