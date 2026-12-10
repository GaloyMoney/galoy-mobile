import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react"
import { ActivityIndicator, View } from "react-native"
import { makeStyles, useTheme } from "@rn-vui/themed"
import { useNavigation, useRoute, RouteProp } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { Screen } from "@app/components/screen"
import { CardStatus, CardType } from "@app/graphql/generated"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { toastShow } from "@app/utils/toast"

import { useCardData } from "@app/hooks"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useShippingAddressData } from "../card-shipping-address-screen/hooks"
import { SteppedCardLayout } from "../stepped-card-layout"
import { isAddressValid, toShippingAddressInput } from "../utils"
import { ReportIssueStep, DeliveryStep, ConfirmStep, Issue } from "./steps"
import {
  CardStatusChange,
  ReplaceCardOutcome,
  useLockCard,
  useReplaceCard,
  useReplaceCardFlow,
  Step,
  type StepName,
} from "./hooks"

type StepConfig = {
  icon: "report-flag" | "delivery" | "approved"
  iconColor: string
  title: string
  subtitle: string
  buttonLabel: string
  onButtonPress: () => void
  isButtonDisabled: boolean
}

export const ReplaceCardScreen: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const route = useRoute<RouteProp<RootStackParamList, "replaceCardScreen">>()
  const { cardId } = route.params

  const { card, cards, loading: cardLoading, refetch: refetchCards } = useCardData()
  const {
    initialAddress,
    kycAddress,
    phone,
    loading: addressLoading,
  } = useShippingAddressData()
  const { replaceCard, loading: replaceLoading } = useReplaceCard()
  /** The card being replaced, which need not be the account's first one. */
  const replacedCard = cards?.find(({ id }) => id === cardId) ?? card
  const isVirtualCard = replacedCard?.cardType === CardType.Virtual
  const isReplacedCardFrozen = replacedCard?.status === CardStatus.Locked

  /** The card's status as blink-card has it now, or none when it can't be read. */
  const readFreshCardStatus = useCallback(
    async (id: string): Promise<CardStatus | undefined> => {
      try {
        const { data } = await refetchCards()
        return data?.me?.defaultAccount?.cards?.find((fresh) => fresh.id === id)?.status
      } catch {
        return undefined
      }
    },
    [refetchCards],
  )
  const { lockCard, unlockCard, loading: lockLoading } = useLockCard(readFreshCardStatus)
  /** A lock or unlock whose answer was lost and that couldn't be read back: the next try,
   *  whatever reason it's for, reads the card first to learn whether it landed. */
  const unconfirmedChangeRef = useRef(false)
  const setChangeUnconfirmed = useCallback((isUnconfirmed: boolean) => {
    unconfirmedChangeRef.current = isUnconfirmed
  }, [])

  const {
    currentStep,
    stepNumber,
    stepOrder,
    state,
    setSelectedIssue,
    setSelectedDelivery,
    toggleUseKycAddress,
    setCustomAddress,
    goToNextStep,
    setLockedByFlow,
    completeFlow,
  } = useReplaceCardFlow({ cardId, isVirtualCard, initialAddress })

  const stepLabels = useMemo(() => {
    const labelMap: Record<StepName, string> = {
      [Step.ReportIssue]: LL.CardFlow.ReplaceCard.steps.reportIssue(),
      [Step.Delivery]: LL.CardFlow.ReplaceCard.steps.delivery(),
      [Step.Confirm]: LL.CardFlow.ReplaceCard.steps.confirm(),
    }
    return stepOrder.map((step) => labelMap[step])
  }, [LL, stepOrder])

  /** A physical card ships to the KYC address once the member picks it, else to the
   *  address they typed, which never starts as home (D42). */
  const chosenKycAddress = state.useKycAddress ? kycAddress : null
  const shippingAddress = chosenKycAddress ?? state.customAddress
  const isCustomAddressValid = useMemo(
    () => isAddressValid(state.customAddress, { checkFullName: false }),
    [state.customAddress],
  )
  /** A virtual card ships nothing; a typed address has to pass the form's checks. */
  const isTypedAddressSent = !isVirtualCard && chosenKycAddress === null
  const isRequestReady = !isTypedAddressSent || isCustomAddressValid

  /** The flow's lock counts only while the card is locked: one unlocked since, here or
   *  elsewhere, has no lock of the flow's to undo. */
  const isLockHeldByFlow = state.isLockedByFlow && isReplacedCardFrozen
  /** Once the card is seen unlocked, the flow's lock is gone for good: a later freeze is
   *  the member's own. */
  const isReplacedCardKnown = replacedCard !== undefined
  const isFlowLockGone =
    state.isLockedByFlow && isReplacedCardKnown && !isReplacedCardFrozen
  useEffect(() => {
    if (isFlowLockGone) setLockedByFlow(false)
  }, [isFlowLockGone, setLockedByFlow])

  /** Lost and stolen lock the card first, once. A card the member froze, here or on
   *  another device, or one not activated yet is left as it is; one whose status can't be
   *  read at all is locked, so a lost card never stays usable. Going back and picking
   *  damaged unlocks the flow's lock, so the card keeps working until the new one arrives.
   *  Once the change lands, the reason is the one it was made for. */
  const handleReportIssueContinue = useCallback(async () => {
    const issue = state.selectedIssue
    if (!issue) return

    const isDamaged = issue === Issue.Damaged
    let isHeld = isLockHeldByFlow
    let freshStatus: CardStatus | undefined

    if (unconfirmedChangeRef.current) {
      freshStatus = await readFreshCardStatus(cardId)
      const isStillUnknown = freshStatus === undefined
      if (isStillUnknown) {
        toastShow({ message: LL.CardFlow.CardDashboard.cardUpdateError(), LL })
        return
      }
      setChangeUnconfirmed(false)
      isHeld = freshStatus === CardStatus.Locked
      setLockedByFlow(isHeld)
    }

    const isUnlockNeeded = isDamaged && isHeld
    if (isUnlockNeeded) {
      const unlock = await unlockCard(cardId)
      setChangeUnconfirmed(unlock === CardStatusChange.Unconfirmed)
      if (unlock !== CardStatusChange.Done) return
      setLockedByFlow(false)
    }

    const isLockConsidered = !isDamaged && !isHeld
    if (isLockConsidered) {
      freshStatus ??= await readFreshCardStatus(cardId)
      const status = freshStatus ?? replacedCard?.status
      const isStatusKnown = status !== undefined
      const isCardActive = status === CardStatus.Active
      const isLeftAsItIs = isStatusKnown && !isCardActive

      if (!isLeftAsItIs) {
        const lock = await lockCard(cardId)
        setChangeUnconfirmed(lock === CardStatusChange.Unconfirmed)
        if (lock !== CardStatusChange.Done) return
        setLockedByFlow(true)
      }
    }

    setSelectedIssue(issue)
    goToNextStep()
  }, [
    state.selectedIssue,
    isLockHeldByFlow,
    readFreshCardStatus,
    replacedCard?.status,
    cardId,
    lockCard,
    unlockCard,
    setLockedByFlow,
    setChangeUnconfirmed,
    setSelectedIssue,
    goToNextStep,
    LL,
  ])

  const handleSubmit = useCallback(async () => {
    if (!state.selectedIssue) return
    /** Fails closed on the same check that enables the buttons. */
    if (!isRequestReady) return

    /** A virtual card has nothing to ship, so its request goes without an address. */
    const shippingAddressInput = isVirtualCard
      ? undefined
      : toShippingAddressInput(shippingAddress, phone, { includeFullName: false })

    const outcome = await replaceCard({
      cardId,
      issue: state.selectedIssue,
      shippingAddress: shippingAddressInput,
    })
    if (outcome === ReplaceCardOutcome.AlreadyRequested) return

    if (outcome === ReplaceCardOutcome.Failed) {
      if (isLockHeldByFlow) {
        toastShow({
          message: LL.CardFlow.ReplaceCard.errors.replaceFailedCardLocked(),
          LL,
        })
      }
      return
    }

    completeFlow()
    navigation.replace("cardStatusScreen", {
      title: LL.CardFlow.ReplaceCard.Status.title(),
      subtitle: LL.CardFlow.ReplaceCard.Status.subtitle(),
      buttonLabel: LL.CardFlow.ReplaceCard.Status.buttonLabel(),
      navigateTo: "cardDashboardScreen",
      iconName: "delivery",
      iconColor: colors.success,
      /** blink-card keeps the request and makes the new card later: none to show yet. */
      showCard: false,
      showAddToWallet: false,
    })
  }, [
    replaceCard,
    cardId,
    state.selectedIssue,
    isLockHeldByFlow,
    isRequestReady,
    isVirtualCard,
    shippingAddress,
    phone,
    completeFlow,
    navigation,
    LL,
    colors.success,
  ])

  /** A second tap can land before the loading state disables the button. */
  const { run: runSubmitOnce } = useInFlightGuard()
  const submitOnce = useCallback(
    () => runSubmitOnce(handleSubmit),
    [runSubmitOnce, handleSubmit],
  )
  const reportIssueGuard = useInFlightGuard()
  const { run: runReportIssueOnce } = reportIssueGuard
  const continueReportIssueOnce = useCallback(
    () => runReportIssueOnce(handleReportIssueContinue),
    [runReportIssueOnce, handleReportIssueContinue],
  )
  /** While the card is read, locked or unlocked, the reasons can't be changed. */
  const isReportIssueBusy = useSyncExternalStore(
    reportIssueGuard.subscribe,
    reportIssueGuard.isRunning,
  )

  const loading = replaceLoading || lockLoading || isReportIssueBusy

  const stepConfig = useMemo((): StepConfig => {
    switch (currentStep) {
      case Step.ReportIssue:
        return {
          icon: "report-flag",
          iconColor: colors.accent,
          title: LL.CardFlow.ReplaceCard.ReportIssue.title(),
          subtitle: LL.CardFlow.ReplaceCard.ReportIssue.subtitle(),
          buttonLabel: LL.common.continue(),
          onButtonPress: continueReportIssueOnce,
          isButtonDisabled: !state.selectedIssue,
        }
      case Step.Delivery:
        return {
          icon: "delivery",
          iconColor: colors.success,
          title: LL.CardFlow.ReplaceCard.Delivery.title(),
          subtitle: LL.CardFlow.ReplaceCard.Delivery.subtitle(),
          buttonLabel: LL.common.continue(),
          onButtonPress: goToNextStep,
          /** The courier starts chosen, so Continue waits only on the request itself. */
          isButtonDisabled: !isRequestReady,
        }
      case Step.Confirm:
        return {
          icon: "approved",
          iconColor: colors.success,
          title: LL.CardFlow.ReplaceCard.Confirm.title(),
          subtitle: LL.CardFlow.ReplaceCard.Confirm.subtitle(),
          buttonLabel: LL.CardFlow.ReplaceCard.Confirm.submitRequest(),
          onButtonPress: submitOnce,
          isButtonDisabled: !isRequestReady,
        }
    }
  }, [
    currentStep,
    colors,
    LL,
    continueReportIssueOnce,
    state.selectedIssue,
    isRequestReady,
    goToNextStep,
    submitOnce,
  ])

  const stepContent = useMemo((): React.ReactNode => {
    switch (currentStep) {
      case Step.ReportIssue:
        return (
          <ReportIssueStep
            selectedIssue={state.selectedIssue}
            onSelectIssue={setSelectedIssue}
            isDisabled={isReportIssueBusy}
          />
        )
      case Step.Delivery:
        return (
          <DeliveryStep
            selectedDelivery={state.selectedDelivery}
            onSelectDelivery={setSelectedDelivery}
            kycAddress={kycAddress}
            useKycAddress={state.useKycAddress}
            onToggleUseKycAddress={toggleUseKycAddress}
            customAddress={state.customAddress}
            onCustomAddressChange={setCustomAddress}
          />
        )
      case Step.Confirm:
        if (!state.selectedIssue) return null
        return (
          <ConfirmStep
            issueType={state.selectedIssue}
            isVirtualCard={isVirtualCard}
            shippingAddress={shippingAddress}
          />
        )
    }
  }, [
    currentStep,
    state,
    setSelectedIssue,
    isReportIssueBusy,
    setSelectedDelivery,
    kycAddress,
    toggleUseKycAddress,
    setCustomAddress,
    isVirtualCard,
    shippingAddress,
  ])

  if (cardLoading || addressLoading) {
    return (
      <Screen>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      </Screen>
    )
  }

  return (
    <SteppedCardLayout
      steps={stepLabels}
      currentStep={stepNumber}
      icon={stepConfig.icon}
      iconColor={stepConfig.iconColor}
      title={stepConfig.title}
      subtitle={stepConfig.subtitle}
      buttonLabel={stepConfig.buttonLabel}
      onButtonPress={stepConfig.onButtonPress}
      isButtonDisabled={stepConfig.isButtonDisabled}
      loading={loading}
    >
      {stepContent}
    </SteppedCardLayout>
  )
}

const useStyles = makeStyles((_) => ({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
}))
