import React, { useMemo, useState } from "react"
import { Platform, ScrollView, View } from "react-native"
import { PanGestureHandler } from "react-native-gesture-handler"
import Animated from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { gql } from "@apollo/client"
import { Chip } from "@app/components/atomic/chip"
import { HeaderBackButtonWithTheme } from "@app/components/header-back-control/header-back-control"
import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloySecondaryButton } from "@app/components/atomic/galoy-secondary-button"
import GaloySliderButton from "@app/components/atomic/galoy-slider-button/galoy-slider-button"
import { InfoSection } from "@app/components/card-screen"
import { ErrorMsgBottomSheet } from "@app/components/error-msg-bottom-sheet"
import { Screen } from "@app/components/screen"
import { SuccessGlow } from "@app/components/success-glow"
import { Transaction, WalletCurrency } from "@app/graphql/generated"
import { useHideAmount } from "@app/graphql/hide-amount-context"
import { isIdempotencyConflict } from "@app/graphql/is-idempotency-conflict"
import { useClipboard, useDisplayCurrency } from "@app/hooks"
import { useAccessibilityAnnouncement } from "@app/hooks/use-accessibility-announcement"
import { useAmountSliderHint } from "@app/hooks/use-amount-slider-hint"
import { useInitialAccessibilityFocus } from "@app/hooks/use-initial-accessibility-focus"
import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { usePreferredAmountCurrency } from "@app/hooks/use-preferred-amount-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import {
  addMoneyAmounts,
  DisplayCurrency,
  greaterThan,
  lessThanOrEqualTo,
  moneyAmountIsCurrencyType,
  multiplyMoneyAmounts,
  toBtcMoneyAmount,
  toUsdMoneyAmount,
  ZeroBtcMoneyAmount,
  ZeroUsdMoneyAmount,
} from "@app/types/amounts"
import { PreferredAmountCurrency } from "@app/store/persistent-state/preferred-amount-currency"
import { useSendDustWarning } from "@app/self-custodial/hooks"
import { logPaymentAttempt, logPaymentResult } from "@app/utils/analytics"
import { reportError } from "@app/utils/error-logging"
import { haptics } from "@app/utils/haptics"
import { CommonActions, RouteProp, useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { SendWalletSummary } from "./amount-entry/send-wallet-summary"
import {
  isAmountFixableError,
  isDollarPriceMoved,
  isQuoteMovedError,
  isUnpaidConversion,
  movedQuoteReason,
  shouldRequote,
} from "./amount-fixable-error"
import { feeTierLabels, formatEta } from "./fee-tier-options"
import { FeeTierOption } from "@app/types/fee-tiers"
import {
  useGoHomeAfterSend,
  useHomeOnBackWhileSending,
} from "./hooks/use-home-on-back-after-send"
import {
  CUSTODIAL_PAYOUT_ETA_MINUTES,
  feeTierFromPayoutSpeed,
} from "./hooks/use-custodial-onchain-fee-tiers"
import { useSendFailureCopy } from "./hooks/use-send-failure-copy"
import { ETA_MINUTES } from "./hooks/use-onchain-fee-tiers"
import { DollarSendSheets, useDollarSendSheets } from "./review/dollar-send-sheets"
import { ReviewHighFeeSheet } from "./review/review-high-fee-sheet"
import { useReviewDestination } from "./review/use-review-destination"
import { useSentTransition } from "./review/use-sent-transition"
import { useSettledSendHold } from "./settled-send-hold"
import { SendHero } from "./send-hero"
import { useSendBalances } from "./hooks/use-send-wallets"
import { useReviewErrorSheet } from "./hooks/use-review-error-sheet"
import { PaymentSendExtraInfo } from "./payment-details/index.types"
import { useReviewFeeText } from "./review/use-review-fee-text"
import { usePaymentFailure } from "./review/use-payment-failure"
import { useReviewQuote } from "./review/use-review-quote"
import { useSettledAmountText } from "./review/use-settled-amount-text"
import { PaymentErrorActions } from "./payment-error-actions"
import { sendAttemptDraftOf } from "./send-attempt"
import { PaymentSendCompletedStatus, useSendPayment } from "./use-send-payment"
import { useSaveLnAddressContact } from "./use-save-lnaddress-contact"

gql`
  query sendBitcoinConfirmationScreen {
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

type Props = { route: RouteProp<RootStackParamList, "sendBitcoinConfirmation"> }

// eslint-disable-next-line max-lines-per-function -- review, the send and Sent share one component; splitting it solely to meet the line cap is a refactor of its own
const SendBitcoinConfirmationScreen: React.FC<Props> = ({ route }) => {
  const {
    theme: { colors },
  } = useTheme()
  const styles = useStyles({ isSmallDevice: useIsSmallDevice() })

  const navigation =
    useNavigation<
      NativeStackNavigationProp<RootStackParamList, "sendBitcoinConfirmation">
    >()

  const { paymentDetail, usedAmountSlider } = route.params
  const { markAmountSliderLearned } = useAmountSliderHint()

  const { hideAmount } = useHideAmount()
  /** A tap on the wallet card shows the balance on this screen only: the global setting
   *  and the home screen's state stay as they are. */
  const [isBalanceRevealed, setIsBalanceRevealed] = useState(false)

  /** Screen reader focus starts on slide to send, the step review leads to; while the fee
   *  is still being worked out, the handle reads as calculating. */
  const sliderHandleRef = React.useRef<View>(null)
  const isBalanceHidden = hideAmount && !isBalanceRevealed

  const {
    destination,
    paymentType,
    sendingWalletDescriptor,
    sendPaymentMutation,
    settlementAmount,
    memo: note,
    unitOfAccountAmount,
    convertMoneyAmount,
    isSendingMax,
  } = paymentDetail

  const { getSecondaryAmountIfCurrencyIsDifferent, formatMoneyAmount } =
    useDisplayCurrency()
  const saveLnAddressContact = useSaveLnAddressContact()

  /** A typed amount reads back in the currency the sender last swapped the keypad to; a
   *  fixed amount leads with the display currency, as amount entry does. */
  const { preferredAmountCurrency } = usePreferredAmountCurrency()
  const leadsWithWalletCurrency =
    paymentDetail.canSetAmount &&
    preferredAmountCurrency === PreferredAmountCurrency.Default

  const { btcWallet, usdWallet } = useSendBalances()

  const btcBalanceMoneyAmount = toBtcMoneyAmount(btcWallet?.balance)

  const usdBalanceMoneyAmount = toUsdMoneyAmount(usdWallet?.balance)

  const usdPrimaryText = formatMoneyAmount({ moneyAmount: usdBalanceMoneyAmount })
  const {
    paymentFailure,
    setPaymentError,
    errorMsgActionFor,
    failedSend,
    setFailedSend,
    sendAnyway,
  } = usePaymentFailure(paymentDetail)
  const {
    isPriceMovedVisible,
    showPriceMoved,
    closePriceMoved,
    unpaidConversionCode,
    isUnpaidConversionVisible,
    showUnpaidConversion,
    closeUnpaidConversion,
  } = useDollarSendSheets()
  const { LL, locale } = useI18nContext()
  const failureCopy = useSendFailureCopy()
  const { copyToClipboard } = useClipboard()
  const tierLabels = feeTierLabels(LL)
  const reviewDestination = useReviewDestination({ destination, paymentType })

  const {
    fee,
    recipientAmount,
    isAwaitingIncludedFee,
    isFeeOverAmount,
    requote,
    requoteCount,
  } = useReviewQuote(paymentDetail)

  /** The receipt a landed payment opens from Sent, kept until the sender asks for it. */
  const sentReceiptRef =
    React.useRef<RootStackParamList["sendBitcoinCompleted"]>(undefined)
  /** False once review has unmounted, so a success that resolves after that never
   *  writes into an unmounted Sent. */
  const isMountedRef = React.useRef(false)
  const { hold: holdSettledSend, isRouteLive } = useSettledSendHold()

  React.useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const resetToCompleted = React.useCallback(
    (params: RootStackParamList["sendBitcoinCompleted"]) =>
      navigation.dispatch((state) => {
        const routes = [{ name: "Primary" }, { name: "sendBitcoinCompleted", params }]
        return CommonActions.reset({
          ...state,
          routes,
          index: routes.length - 1,
        })
      }),
    [navigation],
  )

  const resetToPending = React.useCallback(
    (params: RootStackParamList["sendBitcoinPending"]) =>
      navigation.dispatch((state) => {
        const routes = [{ name: "Primary" }, { name: "sendBitcoinPending", params }]
        return CommonActions.reset({
          ...state,
          routes,
          index: routes.length - 1,
        })
      }),
    [navigation],
  )

  const handleOpenReceipt = React.useCallback(() => {
    if (sentReceiptRef.current) resetToCompleted(sentReceiptRef.current)
  }, [resetToCompleted])

  /** Sent hands over to the receipt on its own once it has held long enough. */
  const sentTransition = useSentTransition({ onHoldEnd: handleOpenReceipt })
  /** Review is headerless and runs edge to edge, so the Sent glow can fill the whole
   *  screen; the stage pads the content back clear of the system bars. */
  const { top: topInset, bottom: bottomInset } = useSafeAreaInsets()

  const settledFee = fee.status === "set" ? fee : undefined

  const dustWarning = useSendDustWarning({
    amountAdjustment: settledFee?.amountAdjustment,
    fromCurrency: sendingWalletDescriptor.currency,
    fromWalletBalance: usdWallet?.balance,
    unitOfAccountAmount,
    settlementAmount: settlementAmount.amount,
    feeSats: settledFee?.amount.amount,
    usdBalanceMoneyAmount,
  })

  const feeUnavailable =
    fee.status === "loading" || (fee.status === "error" && !fee.amount)
  const dustNotEvaluable =
    dustWarning.status === "pending" || dustWarning.status === "blocked"
  // A blocked dust check stays a plain disable until #1273 N1 is ruled.
  const isCalculating = fee.status === "loading" || dustWarning.status === "pending"
  // A failed quote says so, matching the fee row, instead of implying a wait will help.
  let sliderDisabledText: string | undefined
  if (isCalculating)
    sliderDisabledText = LL.SendBitcoinConfirmationScreen.calculatingFee()
  else if (fee.status === "error" && !fee.amount)
    sliderDisabledText = LL.common.feeError()

  /* One label every LABEL_INTERVAL_MS (3 s), holding on the last for as long as the send
   * takes: Reviewing 0 s, Signing 3 s, Finding route 6 s, Broadcasting 9 s, Checking
   * delivery 12 s, Almost there 15 s, Any time now 18 s, Hang tight 21 s, Still on its way
   * from 24 s. Product ruling: one script for every rail; an intraledger send settles in
   * about a second, before the routing labels show. */
  const sendProgressLabels = useMemo(() => {
    const progress = LL.SendBitcoinConfirmationScreen.sendProgress
    return [
      progress.reviewing(),
      progress.signing(),
      progress.findingRoute(),
      progress.broadcasting(),
      progress.checkingDelivery(),
      progress.almostThere(),
      progress.anyTimeNow(),
      progress.hangTight(),
      progress.stillOnItsWay(),
    ]
  }, [LL])

  const { feeDisplayText, currencyFeeAmount, satFeeAmount, feeErrorCode, feeErrorText } =
    useReviewFeeText({ fee, paymentDetail, leadsWithWalletCurrency })

  const draftAttempt = useMemo(() => sendAttemptDraftOf(paymentDetail), [paymentDetail])
  const {
    loading: sendPaymentLoading,
    sendPayment,
    hasAttemptedSend,
    forgetAttempt,
  } = useSendPayment(sendPaymentMutation, paymentDetail.idempotencyKeyRef, draftAttempt)
  /** Back goes Home only while a send is in flight. Once it has an outcome, back returns
   *  to amount entry as before the slide: a new amount or wallet to the same destination
   *  looks for this attempt before it goes out, so it can't pay twice. Once Sent takes
   *  over, its own hold owns back. */
  const isSendInFlight = sendPaymentLoading && !sentTransition.isSettled
  useHomeOnBackWhileSending(isSendInFlight)

  // What the recipient gets: the amount less the fee, when the fee comes out of it.
  const displayAmount = paymentDetail.convertMoneyAmount(recipientAmount, DisplayCurrency)

  const currencyAmount = formatMoneyAmount({
    moneyAmount: displayAmount,
  })

  const secondaryAmount = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: displayAmount,
    walletAmount: paymentDetail.convertMoneyAmount(recipientAmount, WalletCurrency.Btc),
    displayAmount: paymentDetail.convertMoneyAmount(recipientAmount, DisplayCurrency),
  })

  const satAmount = formatMoneyAmount({
    moneyAmount: secondaryAmount ?? ZeroUsdMoneyAmount,
  })

  /** The hero pairs the display currency with the sending wallet's, the pair the keypad
   *  swaps between, led by whichever the sender typed in. */
  const heroWalletAmount = paymentDetail.convertMoneyAmount(
    recipientAmount,
    sendingWalletDescriptor.currency,
  )
  const heroPrimaryAmount = leadsWithWalletCurrency ? heroWalletAmount : displayAmount
  const heroSecondaryAmount = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: heroPrimaryAmount,
    walletAmount: heroWalletAmount,
    displayAmount,
  })
  const heroPrimaryText = formatMoneyAmount({ moneyAmount: heroPrimaryAmount })
  const heroSecondaryText =
    heroSecondaryAmount && formatMoneyAmount({ moneyAmount: heroSecondaryAmount })

  const { hero, settle } = useSettledAmountText(paymentDetail, leadsWithWalletCurrency, {
    heroPrimaryText,
    heroSecondaryText,
  })

  const {
    stageRef,
    heroRef,
    isSent,
    sentPlay,
    isAtEnd,
    glowFrame,
    heroProgress,
    glowProgress,
    detailsStyle,
    goneWhenSent,
    heroStyle,
    actionsStyle,
    areActionsLive,
    playSent,
  } = sentTransition

  /** Read each time review regains focus: once Sent has played the slider is hidden, so a
   *  return from the lock screen leaves focus to the screen reader instead of sending it
   *  to a control nobody can see. */
  useInitialAccessibilityFocus(isSent ? undefined : sliderHandleRef)

  /** Review turns into Sent in place, with no new screen to land focus on, so the result
   *  is spoken as Sent appears, also when it first appears on the sender's return. */
  useAccessibilityAnnouncement(
    sentPlay
      ? LL.SendBitcoinConfirmationScreen.sentAnnouncement({
          amount: hero.heroPrimaryText,
        })
      : undefined,
  )

  const handleClose = useGoHomeAfterSend()

  const navigateToCompleted = React.useCallback(
    async ({
      status,
      extraInfo,
      transaction,
    }: {
      status: PaymentSendCompletedStatus
      extraInfo?: PaymentSendExtraInfo
      transaction?: Partial<Transaction> | null
    }) => {
      /** Started only once the outcome is on screen and never awaited by the send: a
       *  contact that fails to save must not read as a payment that failed. */
      const saveContact = () => {
        saveLnAddressContact({
          paymentType,
          destination,
          isMerchant:
            paymentDetail.paymentType === "lnurl" ? paymentDetail.isMerchant : undefined,
        }).catch((err) => reportError("send-bitcoin-confirmation:save-contact", err))
      }

      const sent = settle(extraInfo?.settled)
      const isSuccess = status === "SUCCESS"
      /** An LNURL send-all's success action lives in its quote, read after the send. */
      const successAction =
        extraInfo?.successAction ??
        paymentDetail.sentSuccessAction?.() ??
        paymentDetail?.successAction
      const params: RootStackParamList["sendBitcoinCompleted"] = {
        arrivalAtMempoolEstimate: extraInfo?.arrivalAtMempoolEstimate,
        status,
        successAction,
        preimage: extraInfo?.preimage ?? undefined,
        note,
        currencyAmount,
        satAmount,
        currencyFeeAmount,
        satFeeAmount,
        ...sent.receipt,
        destination,
        paymentType: paymentDetail?.paymentType,
        createdAt: transaction?.createdAt,
        hasShownSuccess: isSuccess,
      }

      if (usedAmountSlider) markAmountSliderLearned()
      /** A payment that landed plays Sent in place and holds there until the sender opens
       *  the receipt or closes; the receipt then skips its own success icon. */
      if (isSuccess) {
        haptics.success()
        saveContact()
        /** PaymentSucceeded refreshes the wallet, and a failed refresh marks it offline.
         *  The gate would then unmount Sent and drop the receipt timer, so the hold is
         *  taken before this function yields. If the gate already won, open the receipt
         *  now: the payment landed either way. If the sender left instead, the route is
         *  gone with it, and their new place in the app stays as it is. */
        if (!isMountedRef.current) {
          if (isRouteLive()) resetToCompleted({ ...params, hasShownSuccess: false })
          return
        }
        holdSettledSend()
        sentReceiptRef.current = params
        await playSent({
          primaryAmount: sent.heroPrimaryText,
          hasSecondaryAmount: Boolean(sent.heroSecondaryText),
        })
        return
      }

      /** Pending is not a success: no success haptic, no Sent, and no reset once the
       *  sender has left. A send queued for the mempool keeps the receipt's countdown; any
       *  other pending send gets the pending screen, which shows no receipt for a payment
       *  that may still fail. That is a Lightning payment slower than it should be, or an
       *  on-chain one a retry found unconfirmed, which comes back with no estimate. The
       *  pending screen follows a send to an invoice, and opens this receipt if it settles
       *  while the screen is up. */
      if (isMountedRef.current || isRouteLive()) {
        if (params.arrivalAtMempoolEstimate) {
          resetToCompleted(params)
        } else {
          const target = paymentDetail.sendAttemptTarget?.()
          const watch =
            target?.kind === "invoice"
              ? {
                  paymentRequest: target.paymentRequest,
                  sendingWalletId: sendingWalletDescriptor.id,
                }
              : undefined
          resetToPending({ paymentType, watch, receipt: params })
        }
      }
      saveContact()
    },
    [
      playSent,
      resetToCompleted,
      resetToPending,
      holdSettledSend,
      isRouteLive,
      usedAmountSlider,
      markAmountSliderLearned,
      settle,
      saveLnAddressContact,
      paymentType,
      destination,
      paymentDetail,
      sendingWalletDescriptor.id,
      note,
      currencyAmount,
      satAmount,
      currencyFeeAmount,
      satFeeAmount,
    ],
  )

  const handleSendPayment = React.useCallback(async () => {
    if (!sendPayment || !sendingWalletDescriptor?.currency) {
      return sendPayment
    }

    setFailedSend(undefined)
    try {
      logPaymentAttempt({
        paymentType: paymentDetail.paymentType,
        sendingWallet: sendingWalletDescriptor.currency,
      })
      const { status, errorsMessage, extraInfo, transaction } = await sendPayment()

      logPaymentResult({
        paymentType: paymentDetail.paymentType,
        paymentStatus: status,
        sendingWallet: sendingWalletDescriptor.currency,
      })

      if (status === "SUCCESS" || status === "PENDING") {
        await navigateToCompleted({ status, extraInfo, transaction })
        return
      }

      if (status === "ALREADY_PAID") {
        setPaymentError(
          LL.SendBitcoinConfirmationScreen.invoiceAlreadyPaid(),
          undefined,
          "home",
        )
        return
      }

      /** Refused before anything went out (blink-wip#2048 E4), so review is as it was
       *  before the slide: back, the balance check and the high-fee sheet included. A
       *  custodial send-all whose balance keeps moving shows its error instead (SA8). */
      if (isQuoteMovedError(errorsMessage)) {
        forgetAttempt()
        if (shouldRequote(errorsMessage, requoteCount)) {
          const isPriceMoved = isDollarPriceMoved(
            errorsMessage,
            sendingWalletDescriptor.currency,
          )
          if (isPriceMoved) showPriceMoved()
          requote({ reason: movedQuoteReason(errorsMessage), quiet: isPriceMoved })
          return
        }
      }

      if (isUnpaidConversion(errorsMessage)) {
        showUnpaidConversion(errorsMessage)
        return
      }

      setFailedSend(extraInfo)
      setPaymentError(failureCopy(errorsMessage), errorsMessage)
    } catch (err) {
      if (err instanceof Error) {
        reportError("send-bitcoin-confirmation", err)

        /** The backend already holds a request under the key, and the send looked for
         *  its payment without finding it yet. It may still land, so nothing here may
         *  start it again (#1273 N14). */
        if (isIdempotencyConflict(err)) {
          setPaymentError(
            LL.SendBitcoinConfirmationScreen.paymentMayStillLand(),
            undefined,
            "home",
          )
          return
        }

        // A throw leaves the outcome unknown: the request may have landed.
        setPaymentError(
          failureCopy(err.message, { mayHaveSent: true }),
          err.message,
          errorMsgActionFor(err.message, "unconfirmed"),
        )
      }
    }
  }, [
    LL,
    paymentDetail,
    sendPayment,
    setPaymentError,
    setFailedSend,
    showPriceMoved,
    showUnpaidConversion,
    sendingWalletDescriptor,
    navigateToCompleted,
    failureCopy,
    errorMsgActionFor,
    forgetAttempt,
    requote,
    requoteCount,
  ])

  let validAmount = true
  let invalidAmountErrorMessage = ""

  const zeroSettlementAmount = moneyAmountIsCurrencyType(
    settlementAmount,
    WalletCurrency.Btc,
  )
    ? ZeroBtcMoneyAmount
    : ZeroUsdMoneyAmount

  const feeInSettlementCurrency = fee.amount
    ? paymentDetail.convertMoneyAmount(fee.amount, settlementAmount.currency)
    : zeroSettlementAmount

  // A fee taken out of the amount is already inside it.
  const feeAddedToTotal = paymentDetail.isFeeIncluded
    ? zeroSettlementAmount
    : feeInSettlementCurrency
  const totalAmount = addMoneyAmounts({ a: settlementAmount, b: feeAddedToTotal })

  /** The backend's own send-all (custodial on-chain) settles whatever the balance holds, so
   *  review leaves it to it, as it does a custodial Lightning send-all, which core sends
   *  only when the balance is its quote's amount plus fee. Any other send-all whose fee
   *  comes out of the amount sends the balance the slider read, which may have dropped
   *  since, so that one is still checked. */
  const isBackendSendAll =
    (isSendingMax && !paymentDetail.isFeeIncluded) ||
    Boolean(paymentDetail.isBalanceCheckedBySend)
  const skipBalanceCheck = isBackendSendAll || hasAttemptedSend

  if (
    moneyAmountIsCurrencyType(settlementAmount, WalletCurrency.Btc) &&
    btcBalanceMoneyAmount &&
    !skipBalanceCheck
  ) {
    validAmount = lessThanOrEqualTo({
      value: totalAmount,
      lessThanOrEqualTo: btcBalanceMoneyAmount,
    })
    if (!validAmount) {
      invalidAmountErrorMessage = LL.SendBitcoinConfirmationScreen.totalExceed({
        balance: formatMoneyAmount({ moneyAmount: btcBalanceMoneyAmount }),
      })
    }
  }

  if (
    moneyAmountIsCurrencyType(settlementAmount, WalletCurrency.Usd) &&
    usdBalanceMoneyAmount &&
    !skipBalanceCheck
  ) {
    validAmount = lessThanOrEqualTo({
      value: totalAmount,
      lessThanOrEqualTo: usdBalanceMoneyAmount,
    })
    if (!validAmount) {
      invalidAmountErrorMessage = LL.SendBitcoinConfirmationScreen.totalExceed({
        balance: usdPrimaryText,
      })
    }
  }
  // A fee that takes the whole amount leaves nothing: an amount error, so Change amount.
  if (isFeeOverAmount && !invalidAmountErrorMessage)
    invalidAmountErrorMessage = LL.SendBitcoinConfirmationScreen.feeExceedsAmount()

  const handleCopyToClipboard = (shown: string) => {
    copyToClipboard({
      content: shown,
      message: LL.SendBitcoinConfirmationScreen.copiedDestination(),
    })
  }

  const isSliderDisabled =
    !validAmount ||
    !sendPayment ||
    isAwaitingIncludedFee ||
    isFeeOverAmount ||
    feeUnavailable ||
    dustNotEvaluable

  const isLightningRecommended = (() => {
    const ratioFeeToAmount = 50 // 2%

    if (!fee.amount || paymentType !== "onchain") return false

    const feeMultiplied = multiplyMoneyAmounts({
      value: fee.amount,
      multiplier: ratioFeeToAmount,
    })

    return greaterThan({ value: feeMultiplied, greaterThan: totalAmount })
  })()

  const sendingWalletBalance =
    sendingWalletDescriptor.currency === WalletCurrency.Btc
      ? btcBalanceMoneyAmount
      : usdBalanceMoneyAmount
  const walletBalanceSecondary = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: sendingWalletBalance,
    walletAmount: sendingWalletBalance,
    displayAmount: convertMoneyAmount(sendingWalletBalance, DisplayCurrency),
  })

  /** Custodial sends carry the payout speed, self-custodial ones the SDK tier; each rail
   *  has its own broadcast windows. */
  const priorityTier: FeeTierOption | undefined =
    paymentType === "onchain"
      ? paymentDetail.feeTier ?? feeTierFromPayoutSpeed(paymentDetail.payoutSpeed)
      : undefined
  const priorityEtaMinutes =
    priorityTier &&
    (paymentDetail.feeTier ? ETA_MINUTES : CUSTODIAL_PAYOUT_ETA_MINUTES)[priorityTier]

  const isFeeLoading = fee.status === "loading" || fee.status === "unset"
  const isMaxFee = fee.status === "error" && Boolean(fee.amount)
  const isFeeFailed = fee.status === "error" && !fee.amount

  const errorSheet = useReviewErrorSheet({
    paymentFailure,
    amountError: invalidAmountErrorMessage || undefined,
    canSetAmount: paymentDetail.canSetAmount,
    isFeeFailed,
    feeErrorCode,
    feeErrorText,
    dustWarning,
    errorMsgActionFor,
    hasAttemptedSend,
  })

  // A failed quote leaves the row blank; its reason goes in the slot under the amount.
  const feeValue = isFeeFailed ? "—" : `${feeDisplayText}${isMaxFee ? " *" : ""}`

  const detailItems = [
    ...(priorityTier && priorityEtaMinutes !== undefined
      ? [
          {
            label: LL.SendBitcoinScreen.feeTier(),
            value: `${tierLabels[priorityTier]} ~ ${formatEta(priorityEtaMinutes, locale)}`,
          },
        ]
      : []),
    {
      label: LL.SendBitcoinConfirmationScreen.feeLabel(),
      value: feeValue,
      loading: isFeeLoading,
      valueTestId: fee.status === "set" ? "Successful Fee" : undefined,
    },
    { label: LL.common.type(), value: reviewDestination.typeLabel },
    ...(note ? [{ label: LL.common.note(), value: note }] : []),
  ]

  /** What blocks the send, shown red in the slot under the amount. */
  const blockingError =
    paymentFailure?.message ||
    invalidAmountErrorMessage ||
    (isFeeFailed ? feeErrorText : "")
  /** The high-fee sheet waits while anything else is in the sender's way. */
  const isHighFeeSheetBlocked =
    Boolean(blockingError) ||
    errorSheet.isVisible ||
    isPriceMovedVisible ||
    hasAttemptedSend
  // Offered only when the error on show is about the amount; a network or invoice failure
  // is not fixed by going back to change it. Never after a send attempt: an amount code on
  // a send is the SDK's word that nothing went out, not a certainty.
  const canChangeAmount =
    !hasAttemptedSend &&
    !paymentFailure &&
    (Boolean(invalidAmountErrorMessage) ||
      (isFeeFailed && isAmountFixableError(feeErrorCode)))
  /** The slot's one line, first match wins: what blocks the send (red), then the sweep
   *  that changes what goes out, then the high-fee advice (both warning). */
  const notice = blockingError
    ? { message: blockingError, isWarning: false }
    : errorSheet.dustSweepText
      ? { message: errorSheet.dustSweepText, isWarning: true }
      : isLightningRecommended
        ? {
            message: LL.SendBitcoinConfirmationScreen.lightningRecommended(),
            isWarning: true,
          }
        : undefined
  const detailsOutline =
    invalidAmountErrorMessage || isFeeFailed
      ? colors.error
      : isLightningRecommended
        ? colors.warning
        : undefined

  return (
    <Screen preset="fixed" edges={["left", "right"]}>
      <View
        ref={stageRef}
        style={[styles.stage, { paddingTop: topInset, paddingBottom: bottomInset }]}
        collapsable={false}
      >
        {glowFrame ? <SuccessGlow progress={glowProgress} {...glowFrame} /> : null}
        {/* The header row stands in for the native header and dissolves with the details. */}
        <Animated.View
          style={[styles.headerRow, detailsStyle]}
          pointerEvents={isSent ? "none" : "auto"}
          {...goneWhenSent}
        >
          <HeaderBackButtonWithTheme />
        </Animated.View>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          scrollEnabled={!isSent}
        >
          <View>
            <Animated.View ref={heroRef} style={heroStyle} collapsable={false}>
              <SendHero
                caption={
                  isSent
                    ? LL.SendBitcoinConfirmationScreen.sent()
                    : reviewDestination.caption
                }
                onCaptionPress={
                  isSent
                    ? undefined
                    : () => handleCopyToClipboard(reviewDestination.copyText)
                }
                primaryAmount={hero.heroPrimaryText}
                secondaryAmount={hero.heroSecondaryText}
                sentProgress={heroProgress}
                isSent={isSent}
                sentPlay={sentPlay}
                isSentAtEnd={isAtEnd}
                /* A send-all at 100% picked the whole balance; review leads with it
                   less the fee, so the amount bounces to show it changed. */
                isAmountBounced={
                  Boolean(isSendingMax) &&
                  recipientAmount.amount !== settlementAmount.amount
                }
              />
            </Animated.View>
            <Animated.View
              style={[styles.noticeSlot, detailsStyle]}
              pointerEvents={isSent ? "none" : "auto"}
              {...goneWhenSent}
            >
              {notice ? (
                <GaloyErrorBox
                  errorMessage={notice.message}
                  filled={false}
                  centered
                  isWarning={notice.isWarning}
                  announce
                />
              ) : null}
              {blockingError && canChangeAmount ? (
                <Chip
                  label={LL.SendBitcoinConfirmationScreen.changeAmount()}
                  onPress={errorSheet.changeAmount}
                  style={styles.changeAmountChip}
                />
              ) : null}
              {isMaxFee ? (
                <Text type="p3" style={styles.footnote}>
                  {"*" + LL.SendBitcoinConfirmationScreen.maxFeeSelected()}
                </Text>
              ) : null}
              <PaymentErrorActions
                failedSend={failedSend}
                canSendAnyway={!isSliderDisabled}
                onSendAnyway={() => sendAnyway(handleSendPayment)}
              />
            </Animated.View>
          </View>
          <Animated.View
            style={[styles.details, detailsStyle]}
            pointerEvents={isSent ? "none" : "auto"}
            {...goneWhenSent}
          >
            <InfoSection
              items={detailItems}
              outlineColor={detailsOutline}
              // Labels read as captions: regular, in textSecondary (blink-wip#2354).
              isLabelRegular
              labelColor={colors.textSecondary}
            />
            <SendWalletSummary
              inactive
              currency={sendingWalletDescriptor.currency}
              isBalanceHidden={isBalanceHidden}
              onReveal={isBalanceHidden ? () => setIsBalanceRevealed(true) : undefined}
              balancePrimary={formatMoneyAmount({ moneyAmount: sendingWalletBalance })}
              balanceSecondary={
                walletBalanceSecondary &&
                formatMoneyAmount({
                  moneyAmount: walletBalanceSecondary,
                  isApproximate: true,
                })
              }
            />
          </Animated.View>
        </ScrollView>
        {/* disable slide gestures in area around the slider button */}
        <PanGestureHandler>
          <Animated.View
            style={[styles.sliderContainer, detailsStyle]}
            pointerEvents={isSent ? "none" : "auto"}
            {...goneWhenSent}
          >
            <GaloySliderButton
              isLoading={sendPaymentLoading}
              initialText={LL.SendBitcoinConfirmationScreen.slideToSend()}
              loadingText={LL.SendBitcoinConfirmationScreen.sendProgress.reviewing()}
              busyLabels={sendProgressLabels}
              disabledText={sliderDisabledText}
              accentColor={
                sendingWalletDescriptor.currency === WalletCurrency.Usd
                  ? colors.success
                  : colors.accent
              }
              onSwipe={handleSendPayment}
              handleRef={sliderHandleRef}
              disabled={isSliderDisabled}
            />
          </Animated.View>
        </PanGestureHandler>
        {isSent ? (
          <Animated.View
            style={[styles.sentActions, { bottom: bottomInset }, actionsStyle]}
            testID="sent-actions"
            pointerEvents={areActionsLive ? "auto" : "none"}
            accessibilityElementsHidden={!areActionsLive}
            importantForAccessibility={areActionsLive ? "auto" : "no-hide-descendants"}
          >
            <GaloyPrimaryButton
              title={LL.SendBitcoinConfirmationScreen.receipt()}
              onPress={handleOpenReceipt}
            />
            <GaloySecondaryButton title={LL.common.close()} onPress={handleClose} />
          </Animated.View>
        ) : null}
      </View>
      <ErrorMsgBottomSheet
        isVisible={errorSheet.isVisible}
        onClose={errorSheet.dismiss}
        title={errorSheet.title}
        body={errorSheet.message}
        hasHaptic={errorSheet.hasHaptic}
        {...errorSheet.button}
        testID="review-error-msg-bottom-sheet"
      />
      <DollarSendSheets
        isPriceMovedVisible={isPriceMovedVisible}
        closePriceMoved={closePriceMoved}
        unpaidConversionCode={unpaidConversionCode}
        isUnpaidConversionVisible={isUnpaidConversionVisible}
        closeUnpaidConversion={closeUnpaidConversion}
      />
      <ReviewHighFeeSheet
        paymentDetail={paymentDetail}
        fee={fee}
        isBlocked={isHighFeeSheetBlocked}
      />
    </Screen>
  )
}

export default SendBitcoinConfirmationScreen

type StyleProps = { isSmallDevice: boolean }

const useStyles = makeStyles(({ colors }, { isSmallDevice }: StyleProps) => ({
  /** The whole screen, header and system bars included; clips the glow as it blooms past
   *  the edges. */
  stage: {
    flex: 1,
    overflow: "hidden",
  },
  /** Matches the native header it replaces: 56 high on Android, 44 on iOS, with the
   *  native leading inset the back button's own correction expects. */
  headerRow: {
    height: Platform.OS === "android" ? 56 : 44,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Platform.OS === "android" ? 16 : 8,
  },
  scroll: {
    flex: 1,
  },
  /** Figma's body column: 14 between blocks, 20 at the sides, the hero flush with the
   *  header and the free space falling between it and the details, which sit at the
   *  bottom, 20 above the CTA with the slider's own 10. A short phone spaces them an even
   *  10, as amount entry does. */
  scrollContent: {
    flexGrow: 1,
    justifyContent: "space-between",
    rowGap: isSmallDevice ? 10 : 14,
    paddingHorizontal: 20,
    paddingBottom: isSmallDevice ? 0 : 10,
  },
  /** Under the hero, at the top while the cards sit at the bottom, so a notice or its
   *  actions grow into the free space and move neither. Empty by default and one line (24)
   *  high, 5 under the amount as drawn; a longer notice grows it until blink-wip#2357. */
  noticeSlot: {
    marginTop: 5,
    minHeight: 24,
    justifyContent: "center",
    rowGap: 7,
  },
  /** The cards at the bottom, which dissolve with the slot once the payment lands. */
  details: {
    rowGap: isSmallDevice ? 10 : 14,
  },
  changeAmountChip: {
    alignSelf: "center",
  },
  footnote: {
    color: colors.textMuted,
    textAlign: "center",
  },
  sliderContainer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
  },
  /** Figma's button group, laid over the slot the slider dissolves out of. */
  sentActions: {
    position: "absolute",
    left: 0,
    right: 0,
    rowGap: 10,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
  },
}))
