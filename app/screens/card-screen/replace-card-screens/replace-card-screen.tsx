import React, { useCallback, useMemo } from "react"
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

  const { card, cards, loading: cardLoading } = useCardData()
  const {
    initialAddress,
    kycAddress,
    phone,
    loading: addressLoading,
  } = useShippingAddressData()
  const { replaceCard, loading: replaceLoading } = useReplaceCard()
  const { lockCard, unlockCard, loading: lockLoading } = useLockCard()

  /** The card being replaced, which need not be the account's first one. */
  const replacedCard = cards?.find(({ id }) => id === cardId) ?? card
  const isVirtualCard = replacedCard?.cardType === CardType.Virtual
  const isReplacedCardFrozen = replacedCard?.status === CardStatus.Locked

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
  } = useReplaceCardFlow({ isVirtualCard, initialAddress })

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

  /** Lost and stolen lock the card first, once. Going back and picking damaged unlocks
   *  it again, so the card keeps working until the new one arrives. A card the member
   *  froze before the flow is theirs: the flow neither locks it again nor unlocks it.
   *  The options stay tappable while the card is locked or unlocked, so once that lands
   *  the reason goes back to the one it was done for. */
  const handleReportIssueContinue = useCallback(async () => {
    const issue = state.selectedIssue
    if (!issue) return

    const isDamaged = issue === Issue.Damaged
    const isFrozenByMember = !state.isLockedByFlow && isReplacedCardFrozen

    const isUnlockNeeded = isDamaged && state.isLockedByFlow
    if (isUnlockNeeded) {
      const unlocked = await unlockCard(cardId)
      if (!unlocked) return
      setLockedByFlow(false)
      setSelectedIssue(issue)
    }

    const isLockNeeded = !isDamaged && !state.isLockedByFlow && !isFrozenByMember
    if (isLockNeeded) {
      const locked = await lockCard(cardId)
      if (!locked) return
      setLockedByFlow(true)
      setSelectedIssue(issue)
    }

    goToNextStep()
  }, [
    state.selectedIssue,
    state.isLockedByFlow,
    isReplacedCardFrozen,
    lockCard,
    unlockCard,
    cardId,
    setLockedByFlow,
    setSelectedIssue,
    goToNextStep,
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
      if (state.isLockedByFlow) {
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
    state.isLockedByFlow,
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
  const { run: runReportIssueOnce } = useInFlightGuard()
  const continueReportIssueOnce = useCallback(
    () => runReportIssueOnce(handleReportIssueContinue),
    [runReportIssueOnce, handleReportIssueContinue],
  )

  const loading = replaceLoading || lockLoading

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
