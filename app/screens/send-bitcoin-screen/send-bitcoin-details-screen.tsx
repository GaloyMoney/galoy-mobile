import {
  requestInvoiceWithServiceParams,
  utils,
  Satoshis,
  LnUrlPayServiceResponse,
} from "lnurl-pay"
import React, { useCallback, useContext, useEffect, useRef, useState } from "react"
import { ActivityIndicator, ScrollView, View } from "react-native"
import { gql } from "@apollo/client"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { useNumberPad } from "@app/components/amount-input-screen/use-number-pad"
import { CurrencyKeyboard } from "@app/components/currency-keyboard"
import { NoteInput } from "@app/components/note-input"
import { Screen } from "@app/components/screen"
import {
  useSendBitcoinInternalLimitsQuery,
  useSendBitcoinWithdrawalLimitsQuery,
  WalletCurrency,
} from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { useLevel } from "@app/graphql/level-context"

import {
  decodeInvoiceString,
  Network as NetworkLibGaloy,
} from "@blinkbitcoin/blink-client"
import { HeaderHeightContext } from "@react-navigation/elements"
import { NavigationProp, RouteProp, useNavigation } from "@react-navigation/native"
import { makeStyles, useTheme } from "@rn-vui/themed"

import { useAppConfig, useClipboard, usePriceConversion } from "@app/hooks"
import { useAmountSliderHint } from "@app/hooks/use-amount-slider-hint"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { ErrorHaptic } from "@app/hooks/use-error-haptic"
import { useInitialAccessibilityFocus } from "@app/hooks/use-initial-accessibility-focus"
import { useKeyboardVisible } from "@app/hooks/use-keyboard-visible"
import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { radius } from "@app/rne-theme/radius"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import {
  DisplayCurrency,
  greaterThan,
  lessThan,
  MoneyAmount,
  toBtcMoneyAmount,
  toUsdMoneyAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import { reportError } from "@app/utils/error-logging"
import { isIos } from "@app/utils/helper"

import { feeTierLabels } from "./fee-tier-options"
import { FeeTierSelector } from "./fee-tier-selector"
import { shouldWarnAboutHighFee } from "./hooks/high-fee-alert"
import { useOnchainFeeTierOptions } from "./hooks/use-onchain-fee-tier-options"
import { useSendWallets } from "./hooks/use-send-wallets"

import { testProps } from "../../utils/testProps"
import {
  AmountEntryErrorSheet,
  LnurlInvoiceError,
} from "./amount-entry/amount-entry-error-sheet"
import { AmountSlider } from "./amount-entry/amount-slider"
import { SendWalletSummary } from "./amount-entry/send-wallet-summary"
import { amountEntryErrorLine } from "./amount-entry/amount-entry-error-line"
import { copyableDestination, formatDestination } from "./format-destination"
import { HighFeeSheet } from "./high-fee-sheet"
import { SendHero } from "./send-hero"
import {
  AmountInvalidReason,
  isValidAmount,
  withConvertMoneyAmount,
} from "./payment-details"
import { PaymentDetail } from "./payment-details/index.types"
import { SendBitcoinDetailsExtraInfo } from "./send-bitcoin-details-extra-info"

gql`
  query sendBitcoinDetailsScreen {
    globals {
      network
    }
    me {
      id
      defaultAccount {
        id
        defaultWalletId
        wallets {
          id
          walletCurrency
          balance
        }
      }
    }
  }

  query sendBitcoinWithdrawalLimits {
    me {
      id
      defaultAccount {
        id
        limits {
          withdrawal {
            totalLimit
            remainingLimit
            interval
          }
        }
      }
    }
  }

  query sendBitcoinInternalLimits {
    me {
      id
      defaultAccount {
        id
        limits {
          internalSend {
            totalLimit
            remainingLimit
            interval
          }
        }
      }
    }
  }
`

/**
 * The LNURL service's bounds, which the amount modal this screen replaced enforced before
 * it let an amount through. With the keypad in-screen they hold Next instead.
 *
 * Over the maximum, every further digit only goes further over. Under the minimum is
 * where every amount starts as it is typed, on its way to a valid one.
 */
const lnurlBoundsErrorOf = ({
  lnurlParams,
  paymentDetail,
  LL,
  formatMoneyAmount,
}: {
  lnurlParams: LnUrlPayServiceResponse | undefined
  paymentDetail: PaymentDetail<WalletCurrency>
  LL: TranslationFunctions
  formatMoneyAmount: ReturnType<typeof useDisplayCurrency>["formatMoneyAmount"]
}): { message: string; isOverMax: boolean } | undefined => {
  if (!lnurlParams || !paymentDetail.canSetAmount) return undefined
  const amount = paymentDetail.unitOfAccountAmount
  if (!amount.amount) return undefined
  const btcAmount = paymentDetail.convertMoneyAmount(amount, WalletCurrency.Btc)
  if (lnurlParams.max) {
    const max = toBtcMoneyAmount(lnurlParams.max)
    if (greaterThan({ value: btcAmount, greaterThan: max })) {
      const maxAmount = formatMoneyAmount({ moneyAmount: max })
      return {
        // A send-all asks the address for the whole balance, which it can't take.
        message: paymentDetail.isSendingMax
          ? LL.SendBitcoinScreen.sendAllAboveMaximum({ maxAmount })
          : LL.SendBitcoinScreen.amountMaximum({ maxAmount }),
        isOverMax: true,
      }
    }
  }
  if (lnurlParams.min) {
    const min = toBtcMoneyAmount(lnurlParams.min)
    if (lessThan({ value: btcAmount, lessThan: min })) {
      return {
        message: LL.SendBitcoinScreen.amountMinimum({
          minAmount: formatMoneyAmount({ moneyAmount: min }),
        }),
        isOverMax: false,
      }
    }
  }
  return undefined
}

type Props = {
  route: RouteProp<RootStackParamList, "sendBitcoinDetails">
}

const SendBitcoinDetailsScreen: React.FC<Props> = ({ route }) => {
  const {
    theme: { colors },
  } = useTheme()
  const styles = useStyles({
    isSmallDevice: useIsSmallDevice(),
    headerHeight: useContext(HeaderHeightContext) ?? 0,
  })

  const navigation =
    useNavigation<NavigationProp<RootStackParamList, "sendBitcoinDetails">>()

  const {
    wallets,
    defaultWallet,
    btcWallet,
    usdWallet,
    network,
    isSelfCustodial,
    loading: isWalletListPending,
  } = useSendWallets()

  const { formatMoneyAmount, getSecondaryAmountIfCurrencyIsDifferent } =
    useDisplayCurrency()
  const { LL } = useI18nContext()
  const { copyToClipboard } = useClipboard()
  /** The note is the only text field here, so a raised keyboard means the note is being
   *  typed: the system keyboard takes the keypad's place, and the bottom inset goes, since
   *  the keyboard covers it. */
  const isKeyboardVisible = useKeyboardVisible()
  const scrollRef = useRef<ScrollView>(null)
  const {
    appConfig: {
      galoyInstance: { lnAddressHostname },
    },
  } = useAppConfig()
  const [isLoadingLnurl, setIsLoadingLnurl] = useState(false)
  const [isHighFeeSheetVisible, setIsHighFeeSheetVisible] = useState(false)
  const [errorSheetReopens, setErrorSheetReopens] = useState(0)
  /** The thumb is held: the screen holds its scroll so the drag stays a drag, and the
   *  on-chain fee is quoted once it is let go. */
  const [isSliding, setIsSliding] = useState(false)
  /** The held thumb has moved the amount sent. Only then does the fee quote wait for the
   *  release: a touch that leaves the amount where it was keeps the quote it has. */
  const [hasSlidAmount, setHasSlidAmount] = useState(false)
  /** The sender slid on this send; review learns it, and a send that goes through retires
   *  the slider's hint, even when the amount was typed over after. They have seen it work. */
  const [hasUsedSlider, setHasUsedSlider] = useState(false)
  const isAmountSliding = isSliding && hasSlidAmount
  const { showAmountSliderHint } = useAmountSliderHint()

  const { convertMoneyAmount: _convertMoneyAmount, displayCurrency } =
    usePriceConversion()
  const { zeroDisplayAmount } = useDisplayCurrency()
  const { paymentDestination, resetAmountAt, sendingWalletId } = route.params

  /** The wallet the caller judged able to pay, when it named one the flow offers; the
   *  flow's own default otherwise. */
  const requestedWallet = wallets?.find(({ id }) => id === sendingWalletId)
  const initialWallet = requestedWallet ?? defaultWallet

  const [paymentDetail, setPaymentDetail] =
    useState<PaymentDetail<WalletCurrency> | null>(null)
  /** The payment on screen now, so Next can tell whether the one it quoted still is. */
  const latestPaymentDetailRef = useRef(paymentDetail)
  latestPaymentDetailRef.current = paymentDetail
  const {
    feeTier,
    setFeeTier,
    feeTierOptions,
    feeTierErrorMessage,
    isSelfPayment,
    isFeeTierAmountTooLow,
    feeTierSdkError,
    feeTierSdkFailures,
    isQuotingFees,
    isQuotingFeesForNext,
    isOnchain,
    quoteFeesForNext,
  } = useOnchainFeeTierOptions({
    paymentDetail,
    isSelfCustodial,
    paymentDestination,
    convertMoneyAmount: _convertMoneyAmount,
    isAmountSliding,
  })

  /**
   * The fee is shown on review only, so the row and its options carry the tier name and
   * ETA. The shared options still put the fee in the label for the refund flow.
   */
  const tierLabels = feeTierLabels(LL)
  const priorityOptions = feeTierOptions.map((option) => ({
    ...option,
    label: tierLabels[option.id],
  }))

  const handleFeeTierChange = (tier: typeof feeTier) => {
    const rebuilt = setFeeTier(tier, paymentDetail)
    if (rebuilt) setPaymentDetail(rebuilt)
  }

  const { currentLevel } = useLevel()
  /** Blink's daily limits govern the custodial account only. A self-custodial send settles
   *  in the device's own wallet, so a signed-in user on that rail is not asked for them. */
  const skipLimits = !useIsAuthed() || isSelfCustodial || !paymentDetail?.paymentType

  const {
    data: withdrawalLimitsData,
    loading: withdrawalLimitsLoading,
    error: withdrawalLimitsError,
    refetch: refetchWithdrawalLimits,
  } = useSendBitcoinWithdrawalLimitsQuery({
    fetchPolicy: "no-cache",
    skip: skipLimits || paymentDetail?.paymentType === "intraledger",
  })

  const {
    data: intraledgerLimitsData,
    loading: intraledgerLimitsLoading,
    error: intraledgerLimitsError,
    refetch: refetchIntraledgerLimits,
  } = useSendBitcoinInternalLimitsQuery({
    fetchPolicy: "no-cache",
    skip: skipLimits || paymentDetail?.paymentType !== "intraledger",
  })

  const [lnurlError, setLnurlError] = useState<LnurlInvoiceError>()

  /** A typed or slid amount, or none. An invoice request's error was about the amount it
   *  asked for, so a new amount clears it and frees the error slot and sheet for this one. */
  const setAmount = useCallback(
    (moneyAmount: MoneyAmount<WalletOrDisplayCurrency>, isSendAll?: boolean) => {
      setLnurlError(undefined)
      setPaymentDetail((paymentDetail) =>
        paymentDetail?.setAmount
          ? paymentDetail.setAmount(moneyAmount, isSendAll)
          : paymentDetail,
      )
    },
    [],
  )

  const amountPad = useNumberPad({
    walletCurrency:
      paymentDetail?.sendingWalletDescriptor.currency ??
      defaultWallet?.walletCurrency ??
      WalletCurrency.Btc,
    convertMoneyAmount: paymentDetail?.convertMoneyAmount ?? _convertMoneyAmount,
    amountOfRecord: paymentDetail?.unitOfAccountAmount,
    onAmountChange: setAmount,
  })

  /** "Change amount", from review or from this screen's error sheet: back to zero, with the
   *  destination, wallet and note kept. */
  const clearAmount = () => {
    setAmount(zeroDisplayAmount)
    amountPad.showAmount(zeroDisplayAmount)
  }

  // Review's "Change amount" comes back with a fresh `resetAmountAt`. The back arrow
  // sends none, so it returns with the amount as it was.
  const handledResetAt = useRef(resetAmountAt)
  useEffect(() => {
    if (!resetAmountAt || handledResetAt.current === resetAmountAt) return
    handledResetAt.current = resetAmountAt
    clearAmount()
  }, [resetAmountAt, clearAmount])

  /** Keeps the payment detail on the current rate. A change of display currency, which is
   *  what sats-only mode starting or ending is, also moves the amount already typed. */
  useEffect(() => {
    if (!_convertMoneyAmount) {
      return
    }

    setPaymentDetail(
      (paymentDetail) =>
        paymentDetail &&
        withConvertMoneyAmount(paymentDetail, _convertMoneyAmount, displayCurrency),
    )
  }, [_convertMoneyAmount, displayCurrency, setPaymentDetail])

  // we set the default values when the screen loads
  // this only run once (doesn't re-run after paymentDetail is set)
  useEffect(() => {
    /**
     * The wallet list is not final until the region resolves: a restricted verdict drops the
     * dollar wallet from it. Seeding before that picks a `defaultWallet` the verdict is about
     * to withdraw, and this effect never runs again once `paymentDetail` is set, so the
     * screen would go on sending from a wallet it no longer offers.
     */
    if (paymentDetail || !initialWallet || !_convertMoneyAmount || isWalletListPending) {
      return
    }

    let initialPaymentDetail = paymentDestination.createPaymentDetail({
      convertMoneyAmount: _convertMoneyAmount,
      sendingWalletDescriptor: {
        id: initialWallet.id,
        currency: initialWallet.walletCurrency,
      },
    })

    // Start with usd as the unit of account
    if (initialPaymentDetail.canSetAmount) {
      initialPaymentDetail = initialPaymentDetail.setAmount(zeroDisplayAmount)
    }

    setPaymentDetail(initialPaymentDetail)
  }, [
    setPaymentDetail,
    paymentDestination,
    _convertMoneyAmount,
    paymentDetail,
    initialWallet,
    btcWallet,
    zeroDisplayAmount,
    isWalletListPending,
  ])

  /** Screen reader focus starts where the send goes next: the keypad while there is no
   *  amount to send yet, Next once there is one (a fixed invoice, or back from review).
   *  No target until the payment detail loads, since neither is on screen before then. */
  const firstKeyRef = useRef<View>(null)
  const nextRef = useRef<View>(null)
  const isAwaitingAmount =
    Boolean(paymentDetail?.canSetAmount) &&
    !(paymentDetail && paymentDetail.unitOfAccountAmount.amount > 0)
  useInitialAccessibilityFocus(
    paymentDetail ? (isAwaitingAmount ? firstKeyRef : nextRef) : undefined,
  )

  /** Held rather than blanked: the seeding above waits for the region, so without this the
   *  user sits on an empty screen for as long as the country takes to resolve. */
  if (isWalletListPending) {
    return (
      <Screen>
        <View style={styles.walletListPendingContainer}>
          <ActivityIndicator
            size="large"
            color={colors.accent}
            {...testProps("send-wallet-list-pending")}
          />
        </View>
      </Screen>
    )
  }

  if (!paymentDetail) {
    return <></>
  }

  const { sendingWalletDescriptor, convertMoneyAmount } = paymentDetail
  const lnurlParams =
    paymentDetail?.paymentType === "lnurl" ? paymentDetail?.lnurlParams : undefined

  const btcBalanceMoneyAmount = toBtcMoneyAmount(btcWallet?.balance)

  const usdBalanceMoneyAmount = toUsdMoneyAmount(usdWallet?.balance)

  const sendingWalletBalance =
    sendingWalletDescriptor.currency === WalletCurrency.Btc
      ? btcBalanceMoneyAmount
      : usdBalanceMoneyAmount

  const amountStatus = isValidAmount({
    paymentDetail,
    usdWalletAmount: usdBalanceMoneyAmount,
    btcWalletAmount: btcBalanceMoneyAmount,
    intraledgerLimits: intraledgerLimitsData?.me?.defaultAccount?.limits?.internalSend,
    withdrawalLimits: withdrawalLimitsData?.me?.defaultAccount?.limits?.withdrawal,
  })

  const lnurlBoundsError = lnurlBoundsErrorOf({
    lnurlParams,
    paymentDetail,
    LL,
    formatMoneyAmount,
  })
  const lnurlBoundsErrorMessage = lnurlBoundsError?.message

  const destinationParts = {
    destination: paymentDetail.destination,
    paymentType: paymentDetail.paymentType,
    lnAddressHostname,
  }
  const handleCopyToClipboard = () => {
    copyToClipboard({
      content: copyableDestination(destinationParts),
      message: LL.SendBitcoinScreen.copiedDestination(),
    })
  }

  const otherWallet = wallets?.find(
    (wallet) => wallet.walletCurrency !== sendingWalletDescriptor.currency,
  )

  const switchWallet =
    otherWallet &&
    (() => {
      let updatedPaymentDetail = paymentDetail.setSendingWalletDescriptor({
        id: otherWallet.id,
        currency: otherWallet.walletCurrency,
      })

      // switch back to the display currency
      if (updatedPaymentDetail.canSetAmount) {
        const displayAmount = updatedPaymentDetail.convertMoneyAmount(
          paymentDetail.unitOfAccountAmount,
          DisplayCurrency,
        )
        updatedPaymentDetail = updatedPaymentDetail.setAmount(displayAmount)
        /** Typing in the old wallet's unit would enter an amount the new wallet isn't in. */
        if (amountPad.padCurrency !== DisplayCurrency) {
          amountPad.showAmount(displayAmount, DisplayCurrency)
        }
      }

      setPaymentDetail(updatedPaymentDetail)
    })

  /** Each hold starts with the amount where it was, whatever a step before it did. */
  const handleSliderHold = (isHeld: boolean) => {
    setIsSliding(isHeld)
    setHasSlidAmount(false)
  }

  const selectPercent = (percent: number) => {
    setHasUsedSlider(true)
    const amount = {
      ...sendingWalletBalance,
      amount: Math.floor((sendingWalletBalance.amount * percent) / 100),
    }
    /** Where the rail can send the whole balance net of fees, 100% is that send-all rather
     *  than the balance as a plain amount, which the fee would push over. */
    const isSendAll = percent === 100 && Boolean(paymentDetail.canSendMax)

    const slidSettlement = paymentDetail.setAmount?.(amount, isSendAll).settlementAmount
    const isNewAmount = slidSettlement?.amount !== paymentDetail.settlementAmount.amount
    if (isNewAmount) setHasSlidAmount(true)
    setAmount(amount, isSendAll)
    amountPad.showAmount(amount)
  }

  const goToNextScreen =
    (paymentDetail.sendPaymentMutation ||
      (paymentDetail.paymentType === "lnurl" && paymentDetail.unitOfAccountAmount)) &&
    (async () => {
      /**
       * A self-custodial on-chain fee is quoted here and nowhere earlier: the SDK reserves
       * the wallet's funds to quote, so quoting per keystroke had quotes fighting over the
       * same funds. A failure stays as the fee error until the amount changes or Next is
       * pressed again.
       */
      const feeQuote = await quoteFeesForNext()
      if (!feeQuote) return
      /** The screen is held while the quote is out, but the payment can still move under it
       *  (a new price, say). Review must get the payment that was quoted, or nothing. */
      if (latestPaymentDetailRef.current !== paymentDetail) return

      let paymentDetailForConfirmation: PaymentDetail<WalletCurrency> = paymentDetail

      if (paymentDetail.paymentType === "lnurl" && !paymentDetail.sendPaymentMutation) {
        // A new request clears the last one's error, so a retry that fails opens the sheet again.
        setLnurlError(undefined)
        try {
          setIsLoadingLnurl(true)

          const btcAmount = paymentDetail.convertMoneyAmount(
            paymentDetail.unitOfAccountAmount,
            "BTC",
          )

          // Pay with the service params resolveLnurlDestination already vetted.
          // requestInvoice(lnUrlOrAddress) would resolve the destination a second
          // time and fetch whatever callback that response carries, which lnurl-pay
          // does not require to be https — so the callback the app checked would
          // not be the callback it pays.
          if (!lnurlParams) {
            setIsLoadingLnurl(false)
            setLnurlError({
              title: LL.SendBitcoinScreen.recipientUnreachableTitle(),
              message: LL.SendBitcoinScreen.failedToFetchLnurlInvoice(),
              canRetry: true,
            })
            return
          }

          const requestInvoiceParams: {
            params: LnUrlPayServiceResponse
            tokens: Satoshis
            comment?: string
          } = {
            params: lnurlParams,
            tokens: utils.toSats(btcAmount.amount),
          }

          if (lnurlParams?.commentAllowed) {
            requestInvoiceParams.comment = paymentDetail.comment
          }

          const result = await requestInvoiceWithServiceParams(requestInvoiceParams)

          setPaymentDetail(paymentDetail.setSuccessAction(result.successAction))

          setIsLoadingLnurl(false)
          const invoice = result.invoice
          const decodedInvoice = decodeInvoiceString(invoice, network as NetworkLibGaloy)

          if (
            Math.round(Number(decodedInvoice.millisatoshis) / 1000) !== btcAmount.amount
          ) {
            // Paying it would send the wrong amount, so there is no retry (L3).
            setLnurlError({
              title: LL.SendBitcoinScreen.recipientWrongAmountTitle(),
              message: LL.SendBitcoinScreen.lnurlInvoiceIncorrectAmount(),
              canRetry: false,
            })
            return
          }

          paymentDetailForConfirmation = {
            ...paymentDetail.setInvoice({
              paymentRequest: invoice,
              paymentRequestAmount: btcAmount,
            }),
            successAction: result.successAction,
          }
        } catch (error) {
          setIsLoadingLnurl(false)
          reportError("send-bitcoin-details", error)
          setLnurlError({
            title: LL.SendBitcoinScreen.recipientUnreachableTitle(),
            message: LL.SendBitcoinScreen.failedToFetchLnurlInvoice(),
            canRetry: true,
          })
          return
        }
      }

      if (paymentDetailForConfirmation.sendPaymentMutation) {
        const alertHighFees = shouldWarnAboutHighFee({ paymentDetail, ...feeQuote })
        if (alertHighFees) {
          setIsHighFeeSheetVisible(true)
        } else {
          navigation.navigate("sendBitcoinConfirmation", {
            paymentDetail: paymentDetailForConfirmation,
            usedAmountSlider: hasUsedSlider,
          })
        }
      }
    })

  /** Only one of the two limits queries runs for a payment, so at most one can fail. */
  const retryLimits = withdrawalLimitsError
    ? () => refetchWithdrawalLimits()
    : intraledgerLimitsError
      ? () => refetchIntraledgerLimits()
      : undefined
  /** A limit nobody has read yet, still on its way or failed, is not one the amount passed,
   *  so it holds Next until a read answers. A skipped query is never loading. */
  const isLimitsUnread = Boolean(
    retryLimits ||
      (withdrawalLimitsLoading && !withdrawalLimitsData) ||
      (intraledgerLimitsLoading && !intraledgerLimitsData),
  )

  const isNextDisabled =
    !goToNextScreen ||
    !amountStatus.validAmount ||
    Boolean(lnurlBoundsErrorMessage) ||
    isSelfPayment ||
    isLimitsUnread

  /** Held on its spinner while the custodial quote is out: the high-fee warning is judged by
   *  the fee the selector quoted, so leaving before it lands leaves without the warning. A
   *  dimmed Next said nothing about a quote that can take seconds. */
  const isNextLoading =
    isLoadingLnurl || isQuotingFeesForNext || (isQuotingFees && !isNextDisabled)

  const errorLine = amountEntryErrorLine({
    lnurlError,
    lnurlBoundsErrorMessage,
    amountStatus,
    feeErrorMessage: feeTierErrorMessage,
    feeSdkError: feeTierSdkError,
    feeFailures: feeTierSdkFailures,
    isRequotingFee: isQuotingFeesForNext,
    isSelfPayment,
    hasLimitsError: Boolean(retryLimits),
    accountLevel: currentLevel,
    formatMoneyAmount,
    LL,
  })

  const walletCurrency = sendingWalletDescriptor.currency

  /** Keypad sends type in one currency and show the other beneath it; a fixed amount leads
   *  with the display currency, as review does. */
  const primaryAmountText = paymentDetail.canSetAmount
    ? amountPad.hasTyped
      ? amountPad.typedAmountText
      : formatMoneyAmount({ moneyAmount: amountPad.padAmount })
    : formatMoneyAmount({
        moneyAmount: convertMoneyAmount(
          paymentDetail.unitOfAccountAmount,
          DisplayCurrency,
        ),
      })

  const primaryCurrency = paymentDetail.canSetAmount
    ? amountPad.padCurrency
    : DisplayCurrency

  const secondaryAmount = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: { ...paymentDetail.unitOfAccountAmount, currency: primaryCurrency },
    walletAmount: convertMoneyAmount(paymentDetail.unitOfAccountAmount, walletCurrency),
    displayAmount: convertMoneyAmount(paymentDetail.unitOfAccountAmount, DisplayCurrency),
  })

  const walletBalanceSecondary = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: sendingWalletBalance,
    walletAmount: sendingWalletBalance,
    displayAmount: convertMoneyAmount(sendingWalletBalance, DisplayCurrency),
  })

  const swapTypedCurrency = () =>
    amountPad.toggleCurrency(
      amountPad.padCurrency === DisplayCurrency ? walletCurrency : DisplayCurrency,
      paymentDetail.unitOfAccountAmount,
    )

  const hasAmount = paymentDetail.unitOfAccountAmount.amount > 0

  /** Where the slider's thumb sits: the amount's share of the balance it is sent from. */
  const amountInWallet = hasAmount
    ? convertMoneyAmount(paymentDetail.unitOfAccountAmount, walletCurrency)?.amount
    : undefined
  const balanceShare =
    amountInWallet && sendingWalletBalance.amount > 0
      ? amountInWallet / sendingWalletBalance.amount
      : 0
  /** Green for the Dollar wallet, as slide to send. */
  const sliderAccentColor =
    walletCurrency === WalletCurrency.Usd ? colors.success : colors.accent
  const isLowFunds =
    !amountStatus.validAmount &&
    amountStatus.invalidReason === AmountInvalidReason.InsufficientBalance

  /** The wallet card is outlined when the amount is what's wrong for this wallet: over its
   *  balance or limit, or outside the LNURL bounds. Fee and fetch errors leave it alone. */
  const isAmountError =
    Boolean(lnurlBoundsErrorMessage) ||
    (!amountStatus.validAmount &&
      (amountStatus.invalidReason === AmountInvalidReason.InsufficientBalance ||
        amountStatus.invalidReason === AmountInvalidReason.InsufficientLimit))

  /** Only the wallet card sits under the note, so while it is typed the end of the scroll
   *  keeps it in view: follow it as the screen shrinks over the keyboard and as it grows. */
  const scrollNoteIntoView = () => {
    if (isKeyboardVisible) scrollRef.current?.scrollToEnd({ animated: true })
  }

  const nextButtonTitle = (() => {
    if (paymentDetail.canSetAmount && !hasAmount) return LL.SendBitcoinScreen.addAmount()
    if (isLowFunds) return LL.SendBitcoinScreen.lowFunds()
    return LL.common.next()
  })()

  return (
    <Screen
      preset="fixed"
      avoidKeyboardOnAndroid
      // Android reports a closed keyboard as a keyboard change, which leaves a stale lift.
      // iOS settles back by itself, and needs the lift on as the keyboard starts to move.
      avoidKeyboardEnabled={isIos || isKeyboardVisible}
      edges={isKeyboardVisible ? ["left", "right"] : ["left", "right", "bottom"]}
    >
      <AmountEntryErrorSheet
        lnurlError={lnurlError}
        limitMessage={errorLine.limitMessage}
        limitLink={errorLine.limitLink}
        selfPaymentMessage={isSelfPayment ? feeTierErrorMessage : undefined}
        feeError={errorLine.sheetFeeError}
        canSetAmount={paymentDetail.canSetAmount}
        reopenRequest={errorSheetReopens}
        onRetryLimits={retryLimits}
        onRetry={goToNextScreen || undefined}
        onChangeAmount={clearAmount}
      />
      {/* An amount the sender fixes right here gets the light refusal, the too-low
          on-chain amount once Next shows it. Under an LNURL minimum stays silent: the
          amount is still being typed towards it, and the inline text already says so.
          Over the daily limit and the sender's own address open the error sheet, which
          buzzes for itself. Every other fee error is the service's, so it stays silent. */}
      <ErrorHaptic
        error={
          (lnurlBoundsError?.isOverMax ? lnurlBoundsError.message : undefined) ||
          (isLowFunds ? "lowFunds" : undefined) ||
          (amountStatus.validAmount && isFeeTierAmountTooLow
            ? feeTierErrorMessage
            : undefined)
        }
        kind="reject"
      />
      <HighFeeSheet
        isVisible={isHighFeeSheetVisible}
        onAccept={() => {
          setIsHighFeeSheetVisible(false)
          navigation.navigate("sendBitcoinConfirmation", {
            paymentDetail,
            usedAmountSlider: hasUsedSlider,
          })
        }}
        onClose={() => setIsHighFeeSheetVisible(false)}
      />
      <ScrollView
        ref={scrollRef}
        scrollEnabled={!isSliding}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        onLayout={scrollNoteIntoView}
        onContentSizeChange={scrollNoteIntoView}
      >
        <View style={styles.amount}>
          <SendHero
            active
            caption={formatDestination(destinationParts)}
            primaryAmount={primaryAmountText}
            secondaryAmount={
              secondaryAmount && formatMoneyAmount({ moneyAmount: secondaryAmount })
            }
            primaryCurrency={primaryCurrency}
            isEmpty={paymentDetail.canSetAmount && !hasAmount}
            onSwapCurrency={paymentDetail.canSetAmount ? swapTypedCurrency : undefined}
            onCaptionPress={handleCopyToClipboard}
          />
          <View style={styles.errorSlot}>
            <SendBitcoinDetailsExtraInfo
              errorMessage={errorLine.message}
              amountStatus={amountStatus}
              onPress={
                errorLine.isInSheet ? () => setErrorSheetReopens((n) => n + 1) : undefined
              }
            />
          </View>
          {paymentDetail.canSetAmount && (
            <AmountSlider
              share={balanceShare}
              onSlide={selectPercent}
              showHint={showAmountSliderHint}
              onHoldChange={handleSliderHold}
              disabled={isQuotingFeesForNext}
              accentColor={sliderAccentColor}
            />
          )}
        </View>
        <View testID="send-amount-fields" style={styles.fields}>
          {isOnchain && (
            <FeeTierSelector
              title={LL.SendBitcoinScreen.feeTier()}
              options={priorityOptions}
              selected={feeTier}
              onSelect={handleFeeTierChange}
              disabled={isQuotingFeesForNext}
            />
          )}
          <NoteInput
            onChangeText={(text) =>
              paymentDetail.setMemo && setPaymentDetail(paymentDetail.setMemo(text))
            }
            value={paymentDetail.memo || ""}
            editable={paymentDetail.canSetMemo && !isQuotingFeesForNext}
            big={false}
            iconSize={16}
            fontSize={14}
            style={styles.noteField}
          />
          <SendWalletSummary
            currency={walletCurrency}
            balancePrimary={formatMoneyAmount({ moneyAmount: sendingWalletBalance })}
            balanceSecondary={
              walletBalanceSecondary &&
              formatMoneyAmount({
                moneyAmount: walletBalanceSecondary,
                isApproximate: true,
              })
            }
            hasError={isAmountError}
            onSwitch={(!isQuotingFeesForNext && switchWallet) || undefined}
          />
        </View>
      </ScrollView>
      <View style={styles.bottom}>
        {paymentDetail.canSetAmount && !isKeyboardVisible && (
          <View testID="send-amount-keypad" style={styles.pad}>
            <CurrencyKeyboard
              onPress={amountPad.onKeyPress}
              disabledKeys={amountPad.disabledKeys}
              disabled={isQuotingFeesForNext}
              firstKeyRef={firstKeyRef}
            />
          </View>
        )}
        <GaloyPrimaryButton
          onPress={goToNextScreen || undefined}
          loading={isNextLoading}
          disabled={isNextDisabled}
          title={nextButtonTitle}
          containerStyle={styles.next}
          pressableRef={nextRef}
          {...testProps(LL.common.next())}
          accessibilityLabel={nextButtonTitle}
        />
      </View>
    </Screen>
  )
}

export default SendBitcoinDetailsScreen

/** How far the hero rises into the header's band, under the back arrow. */
const HERO_RISE = 20

type StyleProps = { isSmallDevice: boolean; headerHeight: number }

const useStyles = makeStyles((_theme, { isSmallDevice, headerHeight }: StyleProps) => ({
  walletListPendingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  /** The route draws only a back arrow over the top of the screen (HeaderBackOverlay), so
   *  the scroll begins just above the foot of the header's band. Starting it there, rather
   *  than padding its content, keeps scrolled content from running up behind the arrow. */
  scroll: {
    flex: 1,
    marginTop: Math.max(headerHeight - HERO_RISE, 0),
  },
  /** Spacing follows the Figma frame: 14 between blocks (10 on a short phone), 20 at the
   *  sides, the hero risen into the header and the free space falling between it and the
   *  wallet card. */
  scrollContent: {
    flexGrow: 1,
    justifyContent: "space-between",
    rowGap: isSmallDevice ? 10 : 14,
    paddingHorizontal: 20,
  },
  /** The hero, the error slot and the slider, flush as drawn: the slot is the gap. */
  amount: {
    rowGap: 0,
  },
  /** Empty by default and at least one error line high, so a one-line error or its clearing
   *  moves nothing; a longer one grows it until blink-wip#2357 settles the copy. */
  errorSlot: {
    minHeight: 24,
    justifyContent: "center",
  },
  /** A short phone spaces the fields, keypad and CTA an even 10 apart. */
  fields: {
    rowGap: isSmallDevice ? 10 : 14,
  },
  /** Same height as the priority row above it, as drawn. */
  noteField: {
    minHeight: 42,
    borderRadius: radius.default,
    paddingVertical: 8,
    paddingLeft: 14,
    paddingRight: 10,
  },
  bottom: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  pad: {
    paddingTop: isSmallDevice ? 10 : 14,
  },
  /** A constant gap above the CTA, whether the keypad or the note field sits over it. */
  next: {
    marginTop: isSmallDevice ? 10 : 20,
  },
}))
