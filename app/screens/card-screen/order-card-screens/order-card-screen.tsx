import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { ActivityIndicator, View } from "react-native"
import { makeStyles, useTheme } from "@rn-vui/themed"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { Screen } from "@app/components/screen"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { toastShow } from "@app/utils/toast"

import { useCardActivation, useCardData } from "@app/hooks"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useShippingAddressData } from "../card-shipping-address-screen/hooks"
import { SteppedCardLayout } from "../stepped-card-layout"
import { ShippingAddress } from "../types"
import { ShippingStep, ConfirmStep } from "./steps"
import { useCreateCard, useOrderCardFlow, Step } from "./hooks"

type StepConfig = {
  icon: "delivery"
  iconColor: string
  title: string
  subtitle?: string
  buttonLabel: string
  onButtonPress: () => void
  isButtonDisabled: boolean
}

const mapToShippingInput = (address: ShippingAddress, phoneNumber: string) => ({
  firstName: address.firstName,
  lastName: address.lastName,
  line1: address.line1,
  line2: address.line2,
  city: address.city,
  region: address.region,
  postalCode: address.postalCode,
  countryCode: address.countryCode,
  // TODO: UI has no phone number input field — using account phone as fallback
  phoneNumber,
})

export const OrderCardScreen: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const { applicationId, loading: cardLoading, error: cardError } = useCardData()
  const {
    initialAddress,
    kycAddress,
    phone,
    loading: addressLoading,
  } = useShippingAddressData()
  const { createCard } = useCreateCard()
  const { showOrderPlaced } = useCardActivation()
  /** One order at a time, from the press until the confirmation is shown: the order is
   *  placed before the activation's first read may have answered, and pressing again
   *  meanwhile would order a second card. */
  const { run, isRunning, subscribe } = useInFlightGuard()
  const isPlacingOrder = useSyncExternalStore(subscribe, isRunning)
  const [isFormValid, setIsFormValid] = useState(false)
  const hasHandledErrorRef = useRef(false)

  useEffect(() => {
    if (cardLoading || hasHandledErrorRef.current) return

    if (cardError) {
      hasHandledErrorRef.current = true
      toastShow({ message: cardError.message, type: "warning", LL })
      navigation.goBack()
      return
    }

    if (!applicationId) {
      hasHandledErrorRef.current = true
      toastShow({
        message: LL.CardFlow.OrderPhysicalCard.errors.createFailed(),
        type: "warning",
        LL,
      })
      navigation.goBack()
    }
  }, [cardLoading, cardError, applicationId, LL, navigation])

  const {
    step,
    state,
    toggleUseKycAddress,
    setCustomAddress,
    goToNextStep,
    completeFlow,
  } = useOrderCardFlow({ initialAddress })

  const steps = [
    LL.CardFlow.OrderPhysicalCard.steps.shipping(),
    LL.CardFlow.OrderPhysicalCard.steps.confirm(),
  ]

  const chosenKycAddress = state.useKycAddress ? kycAddress : null
  const shippingAddress = chosenKycAddress ?? state.customAddress

  const handleSubmit = useCallback(async () => {
    if (!applicationId) return

    await run(async () => {
      const result = await createCard({
        applicationId,
        shippingAddress: mapToShippingInput(shippingAddress, phone),
      })
      if (!result) return

      completeFlow()
      const orderPlaced: RootStackParamList["cardStatusScreen"] = {
        title: LL.CardFlow.CardStatus.PhysicalCardOrdered.title(),
        subtitle: LL.CardFlow.CardStatus.PhysicalCardOrdered.subtitle(),
        buttonLabel: LL.CardFlow.CardStatus.PhysicalCardOrdered.buttonLabel(),
        navigateTo: "cardCreatePinScreen",
        iconName: "delivery",
        iconColor: colors.success,
        isWalletPrimary: true,
        lastFour: result.lastFour,
        cardId: result.id,
      }
      await showOrderPlaced(orderPlaced)
    })
  }, [
    run,
    applicationId,
    shippingAddress,
    phone,
    createCard,
    completeFlow,
    showOrderPlaced,
    LL,
    colors.success,
  ])

  /** The form has to be complete unless the KYC address is the one chosen. */
  const isShippingIncomplete = chosenKycAddress === null && !isFormValid

  const getStepConfig = (): StepConfig => {
    switch (step) {
      case Step.Shipping:
        return {
          icon: "delivery",
          iconColor: colors.success,
          title: LL.CardFlow.OrderPhysicalCard.Shipping.title(),
          buttonLabel: LL.common.continue(),
          onButtonPress: goToNextStep,
          isButtonDisabled: isShippingIncomplete,
        }
      case Step.Confirm:
        return {
          icon: "delivery",
          iconColor: colors.success,
          title: LL.CardFlow.OrderPhysicalCard.Confirm.title(),
          subtitle: LL.CardFlow.OrderPhysicalCard.Confirm.subtitle(),
          buttonLabel: LL.CardFlow.OrderPhysicalCard.Confirm.placeOrder(),
          onButtonPress: handleSubmit,
          isButtonDisabled: !applicationId,
        }
      default: {
        const _exhaustive: never = step
        throw new Error(`Unknown step: ${_exhaustive}`)
      }
    }
  }

  const renderStepContent = (): React.ReactNode => {
    switch (step) {
      case Step.Shipping:
        return (
          <ShippingStep
            kycAddress={kycAddress}
            useKycAddress={state.useKycAddress}
            onToggleUseKycAddress={toggleUseKycAddress}
            customAddress={state.customAddress}
            onCustomAddressChange={setCustomAddress}
            onFormValidityChange={setIsFormValid}
          />
        )
      case Step.Confirm:
        return <ConfirmStep shippingAddress={shippingAddress} />
      default: {
        const _exhaustive: never = step
        throw new Error(`Unknown step: ${_exhaustive}`)
      }
    }
  }

  if (cardLoading || addressLoading) {
    return (
      <Screen>
        <View style={styles.loadingContainer}>
          <ActivityIndicator
            testID="activity-indicator"
            size="large"
            color={colors.accent}
          />
        </View>
      </Screen>
    )
  }

  const stepConfig = getStepConfig()

  return (
    <SteppedCardLayout
      steps={steps}
      currentStep={step}
      icon={stepConfig.icon}
      iconColor={stepConfig.iconColor}
      title={stepConfig.title}
      subtitle={stepConfig.subtitle}
      buttonLabel={stepConfig.buttonLabel}
      onButtonPress={stepConfig.onButtonPress}
      isButtonDisabled={stepConfig.isButtonDisabled}
      loading={isPlacingOrder}
    >
      {renderStepContent()}
    </SteppedCardLayout>
  )
}

const useStyles = makeStyles(() => ({
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
}))
