import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  NavigationProp,
  RouteProp,
  useNavigation,
  useRoute,
} from "@react-navigation/native"
import { View, ActivityIndicator, Animated, Easing } from "react-native"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"
import { gql } from "@apollo/client"

import type { InputRef } from "@app/types/themed-input"

import {
  useConversionScreenQuery,
  useRealtimePriceQuery,
  WalletCurrency,
} from "@app/graphql/generated"
import { getBtcWallet, getUsdWallet } from "@app/graphql/wallets-utils"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import {
  InputValues,
  InputField,
  useConvertMoneyDetails,
} from "@app/screens/conversion-flow/use-convert-money-details"
import {
  CARD,
  CardCurrency,
  DisplayCurrency,
  lessThan,
  MoneyAmount,
  toDisplayAmount,
  toWalletAmount,
  toWalletMoneyAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"

import { Screen } from "@app/components/screen"
import { cappedFontScale } from "@app/rne-theme/text-scaling"
import { testProps } from "@app/utils/testProps"
import { haptics } from "@app/utils/haptics"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { useDollarBalanceRestrictionGuard } from "@app/hooks/use-dollar-balance-restriction-guard"
import { useDollarBalanceGate } from "@app/hooks/use-dollar-balance-restricted"
import { useTransferBlockedGuard } from "@app/hooks/use-transfer-blocked-guard"
import {
  DrainConversionReturn,
  useConsumeDrainConversionArmed,
} from "@app/screens/conversion-flow/drain-conversion"
import { CurrencyInput } from "@app/components/currency-input"
import {
  PercentageSelector,
  PERCENTAGE_OPTIONS,
} from "@app/components/percentage-selector"
import { WalletAmountRow, WalletToggleButton } from "@app/components/wallet-selector"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { useEqualPillWidth } from "@app/components/atomic/currency-pill/use-equal-pill-width"
import {
  AmountInputScreen,
  ConvertInputType,
} from "@app/components/transfer-amount-input"

import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useNonCustodialConversionLimits } from "@app/self-custodial/hooks"
import { convertDirectionFromCurrency } from "@app/types/payment"
import { AccountType } from "@app/types/wallet"

import {
  TransferCard,
  useConversionFormatting,
  useConversionOverlayFocus,
  useInitialTransferFocus,
  useLastTransferChoice,
  useSelfCustodialConversionGuard,
  useSyncedInputValues,
  useTransferCard,
  useTransferWallets,
  TransferWallet,
} from "./hooks"
import { BTC_SUFFIX, findBtcSuffixIndex } from "./btc-format"
import { resolveInitialTransferInput } from "./initial-transfer-input"
import { transferSideSwitch } from "./transfer-side-switch"

gql`
  query conversionScreen {
    me {
      id
      defaultAccount {
        id
        wallets {
          id
          balance
          walletCurrency
        }
      }
    }
  }
`

const placeholderOf = (wallet: TransferWallet) =>
  wallet.walletCurrency === WalletCurrency.Usd ? "$0" : `0 ${BTC_SUFFIX}`

type BalanceFormatters = Pick<
  ReturnType<typeof useDisplayCurrency>,
  "displayCurrency" | "formatMoneyAmount" | "moneyAmountToDisplayCurrencyString"
>

/** A balance as its row shows it, with its display-currency equivalent unless a dollar
 *  amount would only repeat itself. */
const balanceTextsOf = (
  balance: MoneyAmount<WalletCurrency>,
  {
    displayCurrency,
    formatMoneyAmount,
    moneyAmountToDisplayCurrencyString,
  }: BalanceFormatters,
) => {
  const isDollarShownInDollars =
    balance.currency === WalletCurrency.Usd && displayCurrency === WalletCurrency.Usd
  const secondary = isDollarShownInDollars
    ? null
    : moneyAmountToDisplayCurrencyString({ moneyAmount: balance })
  return { primary: formatMoneyAmount({ moneyAmount: balance }), secondary }
}

const ANIMATION_CONFIG = {
  duration: 120,
  easing: Easing.inOut(Easing.quad),
  useNativeDriver: false,
}

/** The whole-balance percentage, as the last of the on-screen chips; the migration prefill
 *  drives it the same way tapping that chip does. */
const FULL_BALANCE_PERCENTAGE = 100

export const ConversionDetailsScreen = () => {
  const route = useRoute<RouteProp<RootStackParamList, "conversionDetails">>()
  const drainConversion = useConsumeDrainConversionArmed()
  const isDrainConversion = drainConversion !== null
  const { card, isPending: isCardPending } = useTransferCard()
  const isCardHolder = card !== undefined

  /** A drain conversion waives the region restriction that would otherwise bounce a
   *  restricted user home: emptying the dollar balance is the one way to migrate or to
   *  switch to Anon Mode, and the flow arming the flag (not a deep-linkable param) is
   *  what confirms it. A card holder keeps the Transfer wherever they are, since it is
   *  how they fund the card (D82); a restricted Dollar Balance is left out of its
   *  choices instead. */
  const isGuardEnabled = !isDrainConversion && !isCardHolder && !isCardPending
  const dollarBalanceGuard = useDollarBalanceRestrictionGuard({ enabled: isGuardEnabled })
  const transferGuard = useTransferBlockedGuard({ enabled: isGuardEnabled })
  const dollarBalanceGate = useDollarBalanceGate()

  const isRefused = dollarBalanceGuard.isGated || transferGuard.isGated
  const isCardHolderDollarPending = isCardHolder && dollarBalanceGate.isRegionPending
  const isRegionPending =
    dollarBalanceGuard.isRegionPending ||
    transferGuard.isRegionPending ||
    isCardHolderDollarPending
  const isDollarBalanceOffered = !dollarBalanceGate.isGated || isDrainConversion
  /** Only the member's own card is ever the fixed destination, so a link that asks for
   *  it without a card opens the usual Transfer. */
  const isCardDestination = isCardHolder && route.params?.destination === CARD
  const destination = isCardDestination ? CARD : undefined

  /** A refusal is already navigating the user away, so there is nothing to render. */
  if (isRefused) return null

  /** The wait is not a refusal, and this screen is reachable by routes other than the home
   *  transfer button, which hides itself while pending. Rendering nothing here would leave
   *  a deep-linked user on an empty area under the header until the verdict lands. The
   *  card lookup is waited on the same way, since it decides which guard applies. */
  if (isRegionPending || isCardPending) return <ConversionDetailsRegionPending />

  return (
    <ConversionDetailsScreenContent
      drainConversion={drainConversion}
      card={card}
      destination={destination}
      isDollarBalanceOffered={isDollarBalanceOffered}
    />
  )
}

const ConversionDetailsRegionPending = () => {
  const styles = useStyles(false)
  const {
    theme: { colors },
  } = useTheme()

  return (
    <Screen preset="fixed">
      <View style={styles.regionPendingContainer}>
        <ActivityIndicator
          size="large"
          color={colors.accent}
          {...testProps("conversion-details-region-pending")}
        />
      </View>
    </Screen>
  )
}

type ConversionDetailsScreenContentProps = {
  drainConversion: DrainConversionReturn | null
  card: TransferCard | undefined
  destination: CardCurrency | undefined
  isDollarBalanceOffered: boolean
}

const ConversionDetailsScreenContent = ({
  drainConversion,
  card,
  destination,
  isDollarBalanceOffered,
}: ConversionDetailsScreenContentProps) => {
  const isDrainConversion = drainConversion !== null
  const {
    theme: { colors },
  } = useTheme()

  const navigation =
    useNavigation<NavigationProp<RootStackParamList, "conversionDetails">>()

  useRealtimePriceQuery({ fetchPolicy: "network-only" })

  const {
    isSelfCustodial,
    isReady,
    accountType,
    wallets: activeWallets,
  } = useActiveWallet()
  const isSelfCustodialBooting = accountType === AccountType.SelfCustodial && !isReady

  const { data } = useConversionScreenQuery({
    fetchPolicy: "cache-and-network",
    returnPartialData: true,
    skip: isSelfCustodial,
  })

  const { LL } = useI18nContext()
  const {
    formatMoneyAmount,
    moneyAmountToDisplayCurrencyString,
    getCurrencySymbol,
    displayCurrency,
  } = useDisplayCurrency()
  const styles = useStyles(displayCurrency !== WalletCurrency.Usd)

  const selfCustodialWalletsForConvert = useMemo(() => {
    if (!isSelfCustodial) return null
    const selfCustodialBtc = activeWallets.find(
      (w) => w.walletCurrency === WalletCurrency.Btc,
    )
    const selfCustodialUsd = activeWallets.find(
      (w) => w.walletCurrency === WalletCurrency.Usd,
    )
    if (!selfCustodialBtc || !selfCustodialUsd) return null
    return {
      btc: {
        id: selfCustodialBtc.id,
        balance: selfCustodialBtc.balance.amount,
        walletCurrency: selfCustodialBtc.walletCurrency,
      },
      usd: {
        id: selfCustodialUsd.id,
        balance: selfCustodialUsd.balance.amount,
        walletCurrency: selfCustodialUsd.walletCurrency,
      },
    }
  }, [isSelfCustodial, activeWallets])

  const btcWallet =
    selfCustodialWalletsForConvert?.btc ?? getBtcWallet(data?.me?.defaultAccount?.wallets)
  const usdWallet =
    selfCustodialWalletsForConvert?.usd ?? getUsdWallet(data?.me?.defaultAccount?.wallets)

  const { openingChoice, saveChoice } = useLastTransferChoice()
  const { transferWallets, balances, balanceAmounts, initialWallets, isDirectionFixed } =
    useTransferWallets({
      btcWallet,
      usdWallet,
      card,
      destination,
      isDollarBalanceOffered,
      isDrainConversion,
      lastFromCurrency: openingChoice.fromCurrency,
    })

  const {
    fromWallet,
    toWallet,
    setWallets,
    settlementSendAmount,
    setMoneyAmount,
    convertMoneyAmount,
    isValidAmount,
    moneyAmount,
    canToggleWallet,
    toggleWallet,
  } = useConvertMoneyDetails<TransferWallet>(initialWallets)

  const convertDirection =
    isSelfCustodial && fromWallet
      ? convertDirectionFromCurrency(fromWallet.walletCurrency)
      : undefined
  const { limits: selfCustodialConversionLimits, error: selfCustodialLimitsError } =
    useNonCustodialConversionLimits(convertDirection)
  const selfCustodialMinFromAmount = isSelfCustodial
    ? selfCustodialConversionLimits?.minFromAmount ?? null
    : null
  const selfCustodialLimitsUnavailable =
    isSelfCustodial && selfCustodialLimitsError !== null

  const conversionGuard = useSelfCustodialConversionGuard({
    fromCurrency: fromWallet?.walletCurrency,
    amountInSourceCurrency: settlementSendAmount?.amount ?? 0,
    fromWalletBalance: fromWallet?.balance,
    enabled: isSelfCustodial,
  })
  const quoteBlocking = conversionGuard.blockingReason !== null

  const [focusedInputValues, setFocusedInputValues] = useState<InputField | null>(null)
  const [initialAmount, setInitialAmount] =
    useState<MoneyAmount<WalletOrDisplayCurrency>>()
  const [inputFormattedValues, setInputFormattedValues] = useState<InputValues | null>(
    null,
  )
  const { inputValues, setInputValues } = useSyncedInputValues({
    fromWallet,
    toWallet,
    initialCurrencyInput: {
      currencyInput: {
        id: ConvertInputType.CURRENCY,
        currency: DisplayCurrency,
        amount: toDisplayAmount({ amount: 0, currencyCode: displayCurrency }),
        isFocused: false,
        formattedAmount: "",
      },
      formattedAmount: "",
    },
  })

  const [isTyping, setIsTyping] = useState(false)
  const [typingInputId, setTypingInputId] = useState<InputField["id"] | null>(null)
  const [lockFormattingInputId, setLockFormattingInputId] = useState<
    InputField["id"] | null
  >(null)

  const [uiLocked, setUiLocked] = useState(false)
  const [overlaysReady, setOverlaysReady] = useState(false)
  const [loadingPercent, setLoadingPercent] = useState<number | null>(null)
  const [selectedPercent, setSelectedPercent] = useState<number | null>(null)
  const pillLabels = useMemo(
    () => ({ BTC: LL.common.bitcoin(), USD: LL.common.dollar(), CARD: LL.common.card() }),
    [LL.common],
  )
  const { widthStyle: pillWidthStyle, onPillLayout } = useEqualPillWidth({
    labels: pillLabels,
  })

  const fromInputRef = useRef<InputRef | null>(null)
  const toInputRef = useRef<InputRef | null>(null)
  const currencyInputRef = useRef<InputRef | null>(null)
  const toggleInitiated = useRef(false)
  const pendingFocusId = useRef<ConvertInputType | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => {
      setOverlaysReady(true)
    }, 50)
    return () => clearTimeout(timer)
  }, [])

  const { renderValue, caretSelectionFor } = useConversionFormatting({
    inputValues,
    inputFormattedValues,
    isTyping,
    typingInputId,
    lockFormattingInputId,
    displayCurrency: displayCurrency as DisplayCurrency,
    getCurrencySymbol,
  })

  const { handleInputPress, focusPhysically } = useConversionOverlayFocus({
    uiLocked,
    lockFormattingInputId,
    setLockFormattingInputId,
    setIsTyping,
    inputFormattedValues,
    inputValues,
    renderValue,
    fromInputRef,
    toInputRef,
    setFocusedInputValues,
  })
  const pillContainerStyle = pillWidthStyle

  const isCurrencyVisible = displayCurrency !== WalletCurrency.Usd
  /** The input that takes focus once the overlays are ready. Its highlight is drawn from the
   *  first render, so the card doesn't change style a few frames after it appears. */
  const initialFocusId = fromWallet
    ? resolveInitialTransferInput({
        lastInputCurrency: openingChoice.inputCurrency,
        isCurrencyVisible,
        fromCurrency: fromWallet.walletCurrency,
      })
    : undefined

  const hadInitialFocus = useInitialTransferFocus({
    overlaysReady,
    initialId: initialFocusId,
    inputFormattedValues,
    inputValues,
    focusPhysically,
    setFocusedInputValues,
  })

  const inputAnimations = useRef(
    Object.fromEntries(
      [ConvertInputType.FROM, ConvertInputType.TO, ConvertInputType.CURRENCY].map(
        (type) => [type, new Animated.Value(type === initialFocusId ? 1 : 0)],
      ),
    ),
  ).current
  const highlightedId =
    focusedInputValues?.id ?? (hadInitialFocus.current ? undefined : initialFocusId)

  /** The display currency (USD is the fallback) and the wallets can resolve after the first
   *  render, which moves initialFocusId. Until the initial focus lands, the highlight jumps
   *  to it before paint instead of fading over from the input it guessed first. */
  useLayoutEffect(() => {
    if (hadInitialFocus.current) return
    ;[ConvertInputType.FROM, ConvertInputType.TO, ConvertInputType.CURRENCY].forEach(
      (type) => inputAnimations[type].setValue(type === initialFocusId ? 1 : 0),
    )
  }, [initialFocusId, inputAnimations, hadInitialFocus])

  useEffect(() => {
    const focusedId = highlightedId

    Animated.parallel(
      [ConvertInputType.FROM, ConvertInputType.TO, ConvertInputType.CURRENCY].map(
        (type) =>
          Animated.timing(inputAnimations[type], {
            toValue: type === focusedId ? 1 : 0,
            ...ANIMATION_CONFIG,
          }),
      ),
    ).start()
  }, [highlightedId, inputAnimations])

  const getAnimatedBackground = (type: ConvertInputType) => ({
    backgroundColor: inputAnimations[type].interpolate({
      inputRange: [0, 1],
      outputRange: [colors.surfaceInteractive, colors.surfacePressed],
    }),
  })

  useEffect(() => {
    if (!focusedInputValues) return
    if (lockFormattingInputId && lockFormattingInputId !== focusedInputValues.id) {
      setLockFormattingInputId(null)
      setIsTyping(false)
    }
  }, [focusedInputValues, lockFormattingInputId])

  useEffect(() => {
    if (fromWallet || !initialWallets) return
    setWallets({
      fromWallet: initialWallets.initialFromWallet,
      toWallet: initialWallets.initialToWallet,
    })
  }, [fromWallet, initialWallets, setWallets])

  /** Sets the amount to a percentage of the from-wallet balance with the locked-loading path,
   *  shared by the percentage chips and the migration prefill so both stay in step. */
  const applyBalancePercentage = useCallback(
    (percentage: number) => {
      if (!fromWallet) return
      setLockFormattingInputId(null)
      setUiLocked(true)
      setLoadingPercent(percentage)
      setSelectedPercent(percentage)
      setInitialAmount(
        toWalletAmount({
          amount: Math.round((fromWallet.balance * percentage) / 100),
          currency: fromWallet.walletCurrency,
        }),
      )
    },
    [
      fromWallet,
      setLockFormattingInputId,
      setUiLocked,
      setLoadingPercent,
      setSelectedPercent,
      setInitialAmount,
    ],
  )

  /** Prefills the whole dollar balance once, so a migration user lands with 100% ready to
   *  confirm; reuses the chip path so it shows the spinner instead of flashing up from zero. */
  const hasPrefilledDrainAmountRef = useRef(false)
  useEffect(() => {
    if (!isDrainConversion || hasPrefilledDrainAmountRef.current || !fromWallet) {
      return
    }
    hasPrefilledDrainAmountRef.current = true
    applyBalancePercentage(FULL_BALANCE_PERCENTAGE)
  }, [isDrainConversion, fromWallet, applyBalancePercentage])

  const handleSetMoneyAmount = useCallback(
    (amount: MoneyAmount<WalletOrDisplayCurrency>) => setMoneyAmount(amount),
    [setMoneyAmount],
  )

  const onSetFormattedValues = useCallback((values: InputValues | null) => {
    if (!values) return
    setInputFormattedValues((prev): InputValues | null => {
      if (!prev) return values
      const sameSnapshot =
        prev.formattedAmount === values.formattedAmount &&
        prev.fromInput.formattedAmount === values.fromInput.formattedAmount &&
        prev.toInput.formattedAmount === values.toInput.formattedAmount &&
        prev.currencyInput.formattedAmount === values.currencyInput.formattedAmount &&
        prev.fromInput.currency === values.fromInput.currency &&
        prev.toInput.currency === values.toInput.currency &&
        prev.currencyInput.currency === values.currencyInput.currency
      return sameSnapshot ? prev : values
    })
  }, [])

  useEffect(() => {
    if (displayCurrency === WalletCurrency.Usd && fromInputRef.current) {
      const value = renderValue(ConvertInputType.FROM) ?? ""
      const pos = findBtcSuffixIndex(value)
      setTimeout(() => {
        fromInputRef.current?.setNativeProps({ selection: { start: pos, end: pos } })
      }, 100)
    }
  }, [displayCurrency, renderValue])

  if ((!isSelfCustodial && !data?.me?.defaultAccount) || !fromWallet) return <></>

  /** Swaps the direction and saves it, so the next visit opens the same way round. Only a
   *  wallet is saved as the source: the Transfer never opens on a move off the card. */
  const flipWallets = () => {
    toggleWallet()
    const isCardNewSource = toWallet.kind === CARD
    if (isCardNewSource) return
    saveChoice({ fromCurrency: toWallet.walletCurrency })
  }

  const toggleInputs = () => {
    if (uiLocked) return

    haptics.select()
    setLockFormattingInputId(null)
    setIsTyping(false)
    setSelectedPercent(null)

    const currentFocusedId = focusedInputValues?.id ?? null
    const newFocusedId =
      currentFocusedId === ConvertInputType.FROM
        ? ConvertInputType.TO
        : ConvertInputType.FROM

    const hasValidAmountToRecalc = moneyAmount && moneyAmount.amount > 0

    if (hasValidAmountToRecalc) {
      toggleInitiated.current = true
      setUiLocked(true)
    }

    pendingFocusId.current = newFocusedId

    const newFromCurrency = toWallet.walletCurrency
    const newToCurrency = fromWallet.walletCurrency

    const baseTarget =
      newFocusedId === ConvertInputType.FROM
        ? (inputValues.toInput as InputField)
        : (inputValues.fromInput as InputField)

    const newFocusedCurrency =
      newFocusedId === ConvertInputType.FROM ? newFromCurrency : newToCurrency

    const targetAmount = hasValidAmountToRecalc
      ? moneyAmount
      : {
          ...baseTarget.amount,
          currency: newFocusedCurrency,
          currencyCode: newFocusedCurrency,
        }

    setFocusedInputValues({
      ...baseTarget,
      id: newFocusedId,
      isFocused: true,
      currency: newFocusedCurrency,
      amount: targetAmount,
    })

    setInputValues((prev) => ({
      ...prev,
      fromInput: {
        ...prev.toInput,
        id: ConvertInputType.FROM,
        isFocused: newFocusedId === ConvertInputType.FROM,
      },
      toInput: {
        ...prev.fromInput,
        id: ConvertInputType.TO,
        isFocused: newFocusedId === ConvertInputType.TO,
      },
      currencyInput: {
        ...prev.currencyInput,
        isFocused: currentFocusedId === ConvertInputType.CURRENCY,
      },
    }))

    setInputFormattedValues((prev: InputValues | null): InputValues | null => {
      if (!prev) return prev

      return {
        ...prev,
        fromInput: {
          ...prev.toInput,
          id: ConvertInputType.FROM,
          isFocused: newFocusedId === ConvertInputType.FROM,
        },
        toInput: {
          ...prev.fromInput,
          id: ConvertInputType.TO,
          isFocused: newFocusedId === ConvertInputType.TO,
        },
        currencyInput: {
          ...prev.currencyInput,
          isFocused: currentFocusedId === ConvertInputType.CURRENCY,
        },
        formattedAmount: prev.formattedAmount,
      }
    })

    if (!hasValidAmountToRecalc) {
      flipWallets()
      focusPhysically(newFocusedId)
      pendingFocusId.current = null
    }
  }

  const formatters = {
    displayCurrency,
    formatMoneyAmount,
    moneyAmountToDisplayCurrencyString,
  }
  const fromBalanceTexts = balanceTextsOf(balanceAmounts[fromWallet.kind], formatters)
  const toBalanceTexts = balanceTextsOf(balanceAmounts[toWallet.kind], formatters)
  const { onSourcePillPress, onDestinationPillPress, isFlipOffered } = transferSideSwitch(
    {
      fromWallet,
      toWallet,
      sides: transferWallets,
      balances,
      destination,
      uiLocked,
      focusedInputValues,
      inputValues,
      setWallets,
      setFocusedInputValues,
      setLockFormattingInputId,
      setIsTyping,
      setSelectedPercent,
      setInitialAmount,
    },
  )

  const exceedsBalance = lessThan({
    value: balanceAmounts[fromWallet.kind],
    lessThan: settlementSendAmount,
  })

  const belowMinimum =
    isSelfCustodial &&
    selfCustodialMinFromAmount !== null &&
    settlementSendAmount.amount > 0 &&
    settlementSendAmount.amount < selfCustodialMinFromAmount

  const amountFieldError: string | undefined = (() => {
    if (exceedsBalance) {
      return LL.SendBitcoinScreen.amountExceed()
    }
    if (selfCustodialLimitsUnavailable) {
      return LL.StableBalance.conversionUnavailable()
    }
    if (belowMinimum && selfCustodialMinFromAmount !== null) {
      const minMoneyAmount = toWalletMoneyAmount(
        selfCustodialMinFromAmount,
        fromWallet.walletCurrency,
      )
      return LL.StableBalance.minimumConversion({
        amount: formatMoneyAmount({ moneyAmount: minMoneyAmount }),
      })
    }
    if (quoteBlocking) {
      return LL.ConversionDetailsScreen.dustError()
    }
  })()

  const hasError = Boolean(amountFieldError)

  /** A recalculation in flight (a wallet toggle, live typing, or a percentage chip applying
   *  its amount), during which the amount inputs must not be re-driven. */
  const isRecalculating = toggleInitiated.current || isTyping || Boolean(loadingPercent)
  const isPercentageSelectorLocked = uiLocked || isRecalculating

  const isReviewDisabled =
    !isValidAmount ||
    uiLocked ||
    isRecalculating ||
    belowMinimum ||
    selfCustodialLimitsUnavailable ||
    quoteBlocking ||
    conversionGuard.isQuoting ||
    conversionGuard.hasQuoteError ||
    isSelfCustodialBooting

  const isWalletToggleDisabled =
    !canToggleWallet || uiLocked || isDrainConversion || !isFlipOffered
  const drainLockedPercentages = isDrainConversion
    ? PERCENTAGE_OPTIONS.filter((percentage) => percentage !== FULL_BALANCE_PERCENTAGE)
    : undefined

  const setAmountToBalancePercentage = (percentage: number) => {
    if (uiLocked) return
    applyBalancePercentage(percentage)
  }

  const moveToNextScreen = () => {
    navigation.navigate("conversionConfirmation", {
      fromBalance: fromWallet.kind,
      toBalance: toWallet.kind,
      moneyAmount,
      drainConversion,
    })
  }

  return (
    <Screen preset="fixed">
      <View style={styles.styleWalletContainer}>
        <View
          style={[
            styles.walletSelectorContainer,
            hasError && styles.walletSelectorContainerError,
          ]}
        >
          <Animated.View
            style={[styles.rowWrapTop, getAnimatedBackground(ConvertInputType.FROM)]}
            testID="wallet-row-from"
          >
            <WalletAmountRow
              inputRef={fromInputRef}
              value={renderValue(ConvertInputType.FROM)}
              placeholder={placeholderOf(fromWallet)}
              selection={caretSelectionFor(ConvertInputType.FROM)}
              isLocked={uiLocked}
              onOverlayPress={() => {
                if (!overlaysReady || uiLocked) return
                saveChoice({ inputCurrency: fromWallet.walletCurrency })
                handleInputPress(ConvertInputType.FROM)
              }}
              onFocus={() => {
                const baseInput = inputFormattedValues?.fromInput ?? inputValues.fromInput
                setFocusedInputValues({
                  ...baseInput,
                  currency: fromWallet.walletCurrency,
                  amount: {
                    ...baseInput.amount,
                    currency: fromWallet.walletCurrency,
                    currencyCode: fromWallet.walletCurrency,
                  },
                })
              }}
              currency={fromWallet.kind}
              onPillPress={onSourcePillPress}
              balancePrimary={fromBalanceTexts.primary}
              balanceSecondary={fromBalanceTexts.secondary}
              pillContainerStyle={pillContainerStyle}
              pillOnLayout={onPillLayout(fromWallet.kind)}
              pillWrapperStyle={styles.topRowPillAlign}
              inputContainerStyle={styles.topRowInputAlign}
            />
          </Animated.View>

          <View style={styles.walletSeparator} pointerEvents="box-none">
            <View
              style={[
                styles.line,
                (highlightedId === ConvertInputType.FROM ||
                  highlightedId === ConvertInputType.TO) &&
                  styles.lineHidden,
              ]}
              pointerEvents="none"
              testID="wallet-divider"
            />
            <WalletToggleButton
              loading={isRecalculating}
              disabled={isWalletToggleDisabled}
              isDirectionFixed={isDirectionFixed}
              onPress={toggleInputs}
              containerStyle={styles.switchButton}
              testID="wallet-toggle-button"
            />
          </View>

          <Animated.View
            style={[styles.rowWrapBottom, getAnimatedBackground(ConvertInputType.TO)]}
            testID="wallet-row-to"
          >
            <WalletAmountRow
              inputRef={toInputRef}
              value={renderValue(ConvertInputType.TO)}
              placeholder={placeholderOf(toWallet)}
              selection={caretSelectionFor(ConvertInputType.TO)}
              isLocked={uiLocked}
              onOverlayPress={() => {
                if (!overlaysReady || uiLocked) return
                saveChoice({ inputCurrency: toWallet.walletCurrency })
                handleInputPress(ConvertInputType.TO)
              }}
              onFocus={() => {
                const baseInput = inputFormattedValues?.toInput ?? inputValues.toInput
                setFocusedInputValues({
                  ...baseInput,
                  currency: toWallet.walletCurrency,
                  amount: {
                    ...baseInput.amount,
                    currency: toWallet.walletCurrency,
                    currencyCode: toWallet.walletCurrency,
                  },
                })
              }}
              currency={toWallet.kind}
              onPillPress={onDestinationPillPress}
              balancePrimary={toBalanceTexts.primary}
              balanceSecondary={toBalanceTexts.secondary}
              pillContainerStyle={pillContainerStyle}
              pillOnLayout={onPillLayout(toWallet.kind)}
            />
          </Animated.View>
        </View>

        <View
          style={[styles.currencyInputContainer, uiLocked && styles.disabledOpacity]}
          pointerEvents={uiLocked ? "none" : "auto"}
        >
          {displayCurrency !== WalletCurrency.Usd && (
            <CurrencyInput
              value={renderValue(ConvertInputType.CURRENCY)}
              inputRef={currencyInputRef}
              isFocused={focusedInputValues?.id === ConvertInputType.CURRENCY}
              onFocus={() => {
                /** Saved here, not on the From/To fields' focus: theirs also fires when the
                 *  screen focuses them itself, which is not the user's choice. This field
                 *  only gains focus from a tap. */
                saveChoice({ inputCurrency: "display" })
                const baseInput =
                  inputFormattedValues?.currencyInput ?? inputValues.currencyInput
                setFocusedInputValues({
                  ...baseInput,
                  currency: DisplayCurrency,
                  amount: {
                    ...baseInput.amount,
                    currency: DisplayCurrency,
                    currencyCode: displayCurrency,
                  },
                })
              }}
              onChangeText={() => {}}
              currency={displayCurrency}
              placeholder={`${getCurrencySymbol({ currency: displayCurrency })}0`}
              AnimatedViewStyle={getAnimatedBackground(ConvertInputType.CURRENCY)}
            />
          )}
        </View>

        <View style={styles.errorRow}>
          <GaloyIcon
            name="warning"
            size={14}
            color={hasError ? colors.error : "transparent"}
          />
          <Text
            type="p3"
            color={hasError ? colors.error : "transparent"}
            testID="amount-field-error"
          >
            {amountFieldError || " "}
          </Text>
        </View>
      </View>

      <View style={styles.bottomStack}>
        <PercentageSelector
          isLocked={isPercentageSelectorLocked}
          loadingPercent={loadingPercent}
          selectedPercent={selectedPercent}
          disabledOptions={drainLockedPercentages}
          onSelect={setAmountToBalancePercentage}
          testIdPrefix="convert"
          containerStyle={styles.percentageContainer}
        />

        <View
          style={[styles.keyboardContainer, uiLocked && styles.disabledOpacity]}
          pointerEvents={uiLocked ? "none" : "auto"}
        >
          <AmountInputScreen
            inputValues={inputValues}
            disabled={isDrainConversion}
            convertMoneyAmount={convertMoneyAmount}
            onAmountChange={handleSetMoneyAmount}
            onSetFormattedAmount={onSetFormattedValues}
            focusedInput={focusedInputValues}
            initialAmount={initialAmount}
            debounceMs={1000}
            lockFormattingUntilBlur={Boolean(lockFormattingInputId)}
            onTypingChange={(typing, focusedId) => {
              setIsTyping(typing)
              setTypingInputId(typing ? focusedId : null)
              if (typing && focusedId) setLockFormattingInputId(focusedId)
              /** A hand-typed amount no longer matches a preset, so drop the pressed chip. */
              if (typing) setSelectedPercent(null)
            }}
            onAfterRecalc={() => {
              setUiLocked(false)
              setLoadingPercent(null)
              if (toggleInitiated.current) {
                toggleInitiated.current = false
                flipWallets()
                if (moneyAmount) handleSetMoneyAmount(moneyAmount)
                const id = pendingFocusId.current
                if (id) {
                  focusPhysically(id)
                  pendingFocusId.current = null
                }
              }
            }}
          />
        </View>

        <GaloyPrimaryButton
          title={LL.ConversionDetailsScreen.reviewTransfer()}
          containerStyle={styles.buttonContainer}
          disabled={isReviewDisabled}
          onPress={moveToNextScreen}
          testID="next-button"
        />
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }, currencyInput: boolean) => ({
  regionPendingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  iconSlotContainer: {
    width: 30,
    height: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  styleWalletContainer: {
    flexDirection: "column",
    marginHorizontal: 20,
    marginTop: 16,
    /** The selector clips what overflows it, so the row that holds the amount has to grow
     *  with the amount: fixed, the figure loses its top half at the larger text sizes. */
    ...(currencyInput ? { minHeight: 70 * cappedFontScale() } : {}),
  },
  walletSelectorContainer: {
    flexDirection: "column",
    backgroundColor: colors.surfaceInteractive,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: "transparent",
    paddingHorizontal: 15,
    paddingTop: 0,
    paddingBottom: 0,
    overflow: "hidden",
    position: "relative",
  },
  walletSelectorContainerError: {
    borderColor: colors.error,
  },
  /** The top pill sits 9 lower than the bottom one (topRowPillAlign), so the top half takes
   *  9 less bottom padding than the bottom half's 6 + 10 and both halves come out the same
   *  height from their own content, at every font scale. */
  rowWrapTop: {
    marginHorizontal: -15,
    paddingHorizontal: 15,
    paddingBottom: 7,
  },
  topRowInputAlign: {
    alignSelf: "flex-start",
    paddingTop: 18,
  },
  topRowPillAlign: {
    marginTop: 11,
  },
  rowWrapBottom: {
    marginHorizontal: -15,
    paddingHorizontal: 15,
    paddingTop: 6,
    paddingBottom: 10,
  },
  walletSeparator: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
    marginVertical: 0,
    zIndex: 2,
  },
  lineHidden: { opacity: 0 },
  line: { backgroundColor: colors.neutral, height: 1, flex: 1 },
  switchButton: {
    position: "absolute",
    left: 100,
  },
  currencyInputContainer: {
    marginTop: 10,
  },
  bottomStack: {
    flex: 1,
    justifyContent: "flex-end",
  },
  percentageContainer: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 10,
    marginVertical: 0,
    gap: 12,
  },
  keyboardContainer: {
    marginHorizontal: 20,
    paddingTop: 0,
    paddingBottom: 15,
  },
  disabledOpacity: { opacity: 0.5 },
  buttonContainer: { marginHorizontal: 20, marginBottom: 20 },
  errorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 3,
    marginTop: 5,
  },
}))
