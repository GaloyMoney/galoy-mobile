import React, { useEffect, useMemo, useRef, useState } from "react"
import { TouchableOpacity, View } from "react-native"
import { makeStyles, useTheme, Text } from "@rn-vui/themed"
import { PanGestureHandler, ScrollView } from "react-native-gesture-handler"
import {
  CommonActions,
  NavigationProp,
  RouteProp,
  useIsFocused,
  useNavigation,
} from "@react-navigation/native"

import { useConversionScreenQuery, WalletCurrency } from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { getBtcWallet, getUsdWallet } from "@app/graphql/wallets-utils"
import { SATS_PER_BTC, usePriceConversion } from "@app/hooks"
import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useIntraLedgerConversion } from "@app/hooks/use-intra-ledger-conversion"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { CARD, toBtcMoneyAmount } from "@app/types/amounts"
import { WalletDescriptor } from "@app/types/wallets"

import { CardMoveConfirmationModal } from "./card-move-confirmation-modal"
import { ConversionFeeRow } from "./conversion-fee-row"
import { useCardTopUp, useCardWithdrawal, useSelfCustodialConversion } from "./hooks"
import { CardMoveOutcome } from "./hooks/card-move"
import { settlementCurrencyOf, TransferBalance } from "./transfer-balances"

import { Screen } from "@app/components/screen"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { CurrencyPill, useEqualPillWidth } from "@app/components/atomic/currency-pill"
import GaloySliderButton from "@app/components/atomic/galoy-slider-button/galoy-slider-button"
import { staticSurface } from "@app/rne-theme/surfaces"
import { fonts } from "@app/rne-theme/fonts"

type Props = {
  route: RouteProp<RootStackParamList, "conversionConfirmation">
}

export const ConversionConfirmationScreen: React.FC<Props> = ({ route }) => {
  const {
    theme: { colors },
  } = useTheme()
  const styles = useStyles()
  const navigation =
    useNavigation<NavigationProp<RootStackParamList, "conversionConfirmation">>()

  const { formatMoneyAmount, displayCurrency, moneyAmountToDisplayCurrencyString } =
    useDisplayCurrency()
  const { convertMoneyAmount } = usePriceConversion()

  const { fromBalance, toBalance, moneyAmount, drainConversion } = route.params
  const fromCurrency = settlementCurrencyOf(fromBalance)
  const toCurrency = settlementCurrencyOf(toBalance)
  const isCardTopUp = toBalance === CARD
  const isCardWithdrawal = fromBalance === CARD
  const isCardMove = isCardTopUp || isCardWithdrawal
  /** Sats into or out of a bitcoin Card Balance move as they are, so the amount on the
   *  other side is exact rather than an estimate (design 160). */
  const isSameCurrency = fromCurrency === toCurrency
  const isAuthed = useIsAuthed()
  const { isSelfCustodial, wallets: activeWallets } = useActiveWallet()

  const { LL } = useI18nContext()
  const { widthStyle: pillWidthStyle, onPillLayout } = useEqualPillWidth()

  const { data } = useConversionScreenQuery({
    fetchPolicy: "cache-first",
    skip: !isAuthed || isSelfCustodial,
  })

  const selfCustodialBtcWallet = activeWallets.find(
    (w) => w.walletCurrency === WalletCurrency.Btc,
  )
  const selfCustodialUsdWallet = activeWallets.find(
    (w) => w.walletCurrency === WalletCurrency.Usd,
  )
  const btcWallet = isSelfCustodial
    ? selfCustodialBtcWallet && {
        id: selfCustodialBtcWallet.id,
        balance: selfCustodialBtcWallet.balance.amount,
        walletCurrency: selfCustodialBtcWallet.walletCurrency,
      }
    : getBtcWallet(data?.me?.defaultAccount?.wallets)
  const usdWallet = isSelfCustodial
    ? selfCustodialUsdWallet && {
        id: selfCustodialUsdWallet.id,
        balance: selfCustodialUsdWallet.balance.amount,
        walletCurrency: selfCustodialUsdWallet.walletCurrency,
      }
    : getUsdWallet(data?.me?.defaultAccount?.wallets)

  const btcToUsdRate = useMemo(() => {
    if (!convertMoneyAmount) return null

    const oneBtc = toBtcMoneyAmount(SATS_PER_BTC)
    const usdEquivalent = convertMoneyAmount(oneBtc, WalletCurrency.Usd)

    return formatMoneyAmount({
      moneyAmount: usdEquivalent,
      isApproximate: false,
    })
  }, [convertMoneyAmount, formatMoneyAmount])

  /** The card move sent from here keeps that the member saw how it ended: until then,
   *  the next swipe shows it again instead of moving anything. */
  const markCardMoveShown = useRef<(() => Promise<void>) | undefined>(undefined)

  /** Resets to Home with the success screen on top, dropping the convert screens. A migration
   *  conversion tags the success screen so it hands off to the migration entry (as the Settings
   *  row does) instead of ending on Home. A card move blink-card still has to finish is
   *  shown on its way. */
  const showSuccess = (outcome: CardMoveOutcome) => {
    markCardMoveShown.current?.()
    navigation.dispatch((state) => {
      const isOnItsWay = outcome === CardMoveOutcome.OnItsWay
      const params = {
        ...(drainConversion ? { returnTo: drainConversion } : {}),
        ...(isOnItsWay ? { isOnItsWay } : {}),
      }
      const hasParams = Object.keys(params).length > 0
      const routes = [
        { name: "Primary" },
        { name: "conversionSuccess", ...(hasParams ? { params } : {}) },
      ]
      return CommonActions.reset({ ...state, routes, index: routes.length - 1 })
    })
  }

  /** A move that ends while another screen covers this one, such as the lock screen after
   *  a minute away, shows its success once this one is back. One that ends after the
   *  member left this confirmation leaves them where they are. */
  const pendingSuccess = useRef<CardMoveOutcome | undefined>(undefined)
  const showSuccessLatest = useRef(showSuccess)
  showSuccessLatest.current = showSuccess
  const navigateToSuccess = (outcome: CardMoveOutcome = CardMoveOutcome.Done) => {
    if (navigation.isFocused()) {
      showSuccess(outcome)
      return
    }
    pendingSuccess.current = outcome
  }
  useEffect(
    () =>
      navigation.addListener("focus", () => {
        const outcome = pendingSuccess.current
        if (outcome === undefined) return
        pendingSuccess.current = undefined
        showSuccessLatest.current(outcome)
      }),
    [navigation],
  )
  /** A held move's question shows only while this screen is the one in front: never over
   *  the lock screen. */
  const isScreenFocused = useIsFocused()

  const nonCustodialConversion = useSelfCustodialConversion({
    fromCurrency,
    moneyAmount,
    enabled: isSelfCustodial,
    onSuccess: navigateToSuccess,
  })

  const intraLedgerConversion = useIntraLedgerConversion({ onSuccess: navigateToSuccess })
  const cardTopUp = useCardTopUp({ onSuccess: navigateToSuccess })
  const cardWithdrawal = useCardWithdrawal({ onSuccess: navigateToSuccess })

  /** A card move's sats, priced once when the confirmation opens. A retry after a lost
   *  answer then goes out with the same sats, so it pays the same invoice or asks for the
   *  same withdrawal instead of reading as a new move when the price has moved. */
  const [cardMoveSats, setCardMoveSats] = useState<number>()
  const isCardMovePriced = cardMoveSats !== undefined
  /** A price that can't convert the amount yet gives no sats, and the next one is tried. */
  useEffect(() => {
    if (!isCardMove || isCardMovePriced || !convertMoneyAmount) return
    const sats = convertMoneyAmount(moneyAmount, WalletCurrency.Btc).amount
    const isPriceable = Number.isFinite(sats)
    if (isPriceable) setCardMoveSats(sats)
  }, [isCardMove, isCardMovePriced, convertMoneyAmount, moneyAmount])
  const isCardMovePricing = isCardMove && !isCardMovePriced

  const activeConversion = (() => {
    if (isSelfCustodial) return nonCustodialConversion
    if (isCardTopUp) return cardTopUp
    if (isCardWithdrawal) return cardWithdrawal
    return intraLedgerConversion
  })()
  const isLoading = activeConversion.loading
  /** The card move this confirmation sends, which can hold for the member's go-ahead. */
  const activeCardMove = (() => {
    if (isCardTopUp) return cardTopUp
    if (isCardWithdrawal) return cardWithdrawal
    return undefined
  })()
  const shownCardMoveQuestion = isScreenFocused ? activeCardMove?.confirmation : undefined
  markCardMoveShown.current = activeCardMove?.outcomeShown

  if (
    (!isSelfCustodial && !data?.me) ||
    !usdWallet ||
    !btcWallet ||
    !convertMoneyAmount
  ) {
    // TODO: handle errors and or provide some loading state
    return null
  }

  const walletOf = (currency: WalletCurrency): WalletDescriptor<WalletCurrency> =>
    currency === WalletCurrency.Btc
      ? { id: btcWallet.id, currency: WalletCurrency.Btc }
      : { id: usdWallet.id, currency: WalletCurrency.Usd }
  const fromWallet = walletOf(fromCurrency)
  const toWallet = walletOf(toCurrency)

  /** A card move goes out in the sats priced on open, any other move in the amount
   *  entered. */
  const movedAmount = isCardMovePriced ? toBtcMoneyAmount(cardMoveSats) : moneyAmount
  const fromAmount = convertMoneyAmount(movedAmount, fromCurrency)
  const toAmount = convertMoneyAmount(movedAmount, toCurrency)

  const balanceLabels: Record<TransferBalance, string> = {
    [WalletCurrency.Btc]: LL.common.bitcoin(),
    [WalletCurrency.Usd]: LL.common.dollar(),
    [CARD]: LL.common.card(),
  }
  const fromWalletLabel = balanceLabels[fromBalance]
  const toWalletLabel = balanceLabels[toBalance]

  /** A top-up from the Dollar wallet fixes the sats, and the wallet pays them at its own
   *  rate, so the dollars it takes are an estimate. */
  const isFromAmountApproximate = isCardTopUp && !isSameCurrency
  const fromWalletBalanceFormatted = formatMoneyAmount({
    moneyAmount: fromAmount,
    isApproximate: isFromAmountApproximate,
  })
  const fromSatsFormatted =
    fromCurrency === WalletCurrency.Usd && displayCurrency === WalletCurrency.Usd
      ? null
      : moneyAmountToDisplayCurrencyString({
          moneyAmount: fromAmount,
          isApproximate: true,
        })

  /** The sats a top-up of the card buys are fixed, so they are exact like any sats moved
   *  as they are. */
  const isToAmountApproximate = !isSameCurrency && !isCardTopUp
  const toWalletBalanceFormatted = formatMoneyAmount({
    moneyAmount: toAmount,
    isApproximate: isToAmountApproximate,
  })
  const isToAlreadyInDisplayCurrency =
    toCurrency === WalletCurrency.Usd && displayCurrency === WalletCurrency.Usd
  const isToDisplayAmountShown = isToAmountApproximate && !isToAlreadyInDisplayCurrency
  const toSatsFormatted = isToDisplayAmountShown
    ? moneyAmountToDisplayCurrencyString({
        moneyAmount: toAmount,
        isApproximate: true,
      })
    : null

  /** The estimate on screen: the receiving side, or the dollars a top-up of the card
   *  takes. */
  const isEstimateShown = isToAmountApproximate || isFromAmountApproximate
  const estimateCurrency = isFromAmountApproximate ? fromCurrency : toCurrency
  const isBitcoinEstimate = estimateCurrency === WalletCurrency.Btc
  const estimateInfo = isBitcoinEstimate
    ? LL.ConversionConfirmationScreen.infoBitcoin()
    : LL.ConversionConfirmationScreen.infoDollar()

  const payWallet = async () => {
    if (isSelfCustodial) {
      /** A failed conversion invalidates the pinned quote, so the next swipe
       *  retries the quote instead of stranding a permanently disabled slider. */
      if (nonCustodialConversion.hasQuoteError) {
        nonCustodialConversion.requote()
        return
      }
      await nonCustodialConversion.execute()
      return
    }
    if (isCardTopUp) {
      await cardTopUp.execute({ walletId: fromWallet.id, amountSats: toAmount.amount })
      return
    }
    if (isCardWithdrawal) {
      await cardWithdrawal.execute({ amountSats: fromAmount.amount })
      return
    }
    await intraLedgerConversion.execute({
      fromWallet,
      toWallet,
      fromAmount: fromAmount.amount,
    })
  }

  const visibleErrorMessage = activeConversion.errorMessage

  const isSelfCustodialQuotePending =
    isSelfCustodial &&
    !nonCustodialConversion.canExecute &&
    !nonCustodialConversion.hasQuoteError

  const isSliderDisabled = isLoading || isSelfCustodialQuotePending || isCardMovePricing

  return (
    <Screen>
      <ScrollView style={styles.scrollViewContainer}>
        <View style={styles.conversionRate}>
          <Text type="p2" style={styles.conversionRateText}>
            1 BTC = {btcToUsdRate}
          </Text>
        </View>
        <View style={styles.conversionInfoCard}>
          <View style={styles.fromFieldContainer}>
            <CurrencyPill
              currency={fromBalance}
              containerSize="medium"
              containerStyle={pillWidthStyle}
              onLayout={onPillLayout(fromBalance)}
            />

            <View style={styles.walletSelectorBalanceContainer}>
              <Text style={styles.conversionInfoFieldValue}>
                {fromWalletBalanceFormatted}
              </Text>
              <Text style={styles.conversionInfoFieldConvertValue}>
                {fromSatsFormatted}
              </Text>
            </View>
          </View>
          <View style={styles.walletSeparator}>
            <View style={styles.line}></View>
            <TouchableOpacity style={styles.switchButton} disabled>
              <GaloyIcon name="arrow-down" color={colors.textDisabled} size={25} />
            </TouchableOpacity>
          </View>
          <View style={styles.toFieldContainer}>
            <CurrencyPill
              currency={toBalance}
              containerSize="medium"
              containerStyle={pillWidthStyle}
              onLayout={onPillLayout(toBalance)}
            />
            <View style={styles.walletSelectorBalanceContainer}>
              <Text style={styles.conversionInfoFieldValue}>
                {toWalletBalanceFormatted}
              </Text>
              {toSatsFormatted && (
                <Text style={styles.conversionInfoFieldConvertValue}>
                  {toSatsFormatted}
                </Text>
              )}
            </View>
          </View>
        </View>
        {isSelfCustodial && (
          <ConversionFeeRow
            feeText={nonCustodialConversion.feeText}
            isLoading={nonCustodialConversion.isQuoting}
            hasError={nonCustodialConversion.hasQuoteError}
          />
        )}
        {isEstimateShown && (
          <View style={styles.infoContainer}>
            <Text style={styles.conversionInfoFieldTitle}>{estimateInfo}</Text>
          </View>
        )}
        {visibleErrorMessage && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{visibleErrorMessage}</Text>
          </View>
        )}
      </ScrollView>
      <PanGestureHandler>
        <View style={styles.sliderContainer}>
          <GaloySliderButton
            isLoading={isLoading}
            initialText={LL.ConversionConfirmationScreen.transferButtonText({
              fromWallet: fromWalletLabel,
              toWallet: toWalletLabel,
            })}
            loadingText={LL.SendBitcoinConfirmationScreen.slideConfirming()}
            onSwipe={payWallet}
            disabled={isSliderDisabled}
          />
        </View>
      </PanGestureHandler>
      {activeCardMove && (
        <CardMoveConfirmationModal
          confirmation={shownCardMoveQuestion}
          onConfirm={activeCardMove.confirm}
          onDismiss={activeCardMove.dismiss}
        />
      )}
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  scrollViewContainer: {
    flexDirection: "column",
  },
  conversionInfoCard: {
    margin: 20,
    ...staticSurface(colors),
    borderRadius: 13,
    padding: 20,
  },
  conversionRate: {
    marginHorizontal: 20,
    padding: 20,
    paddingBottom: 0,
    marginBottom: 0,
  },
  conversionRateText: {
    color: colors.textPrimary,
  },
  conversionInfoFieldTitle: {
    color: colors.textSecondary,
    lineHeight: 25,
    fontFamily: fonts.regular,
  },
  conversionInfoFieldValue: {
    color: colors.textSecondary,
    fontFamily: fonts.bold,
    fontSize: 20,
  },
  conversionInfoFieldConvertValue: {
    color: colors.textMuted,
    fontSize: 14,
    fontFamily: fonts.regular,
  },
  errorContainer: {
    marginBottom: 10,
  },
  errorText: {
    color: colors.error,
    textAlign: "center",
  },
  fromFieldContainer: {
    flexDirection: "row",
    marginBottom: 15,
    alignItems: "center",
  },
  walletSelectorBalanceContainer: {
    marginTop: 5,
    flex: 1,
    flexDirection: "column",
    alignItems: "flex-end",
    justifyContent: "flex-end",
  },
  walletSeparator: {
    flexDirection: "row",
    height: 1,
    justifyContent: "center",
    alignItems: "center",
    position: "relative",
  },
  line: {
    backgroundColor: colors.neutral,
    height: 1,
    flex: 1,
  },
  switchButton: {
    position: "absolute",
    left: 100,
    height: 43,
    width: 43,
    borderRadius: 50,
    backgroundColor: colors.neutral,
    justifyContent: "center",
    alignItems: "center",
  },
  toFieldContainer: {
    flexDirection: "row",
    marginTop: 15,
    alignItems: "center",
  },
  infoContainer: {
    marginHorizontal: 20,
    ...staticSurface(colors),
    borderRadius: 6,
    padding: 20,
    paddingVertical: 12,
    borderLeftWidth: 2,
    borderLeftColor: colors.textOnBackground,
  },
  sliderContainer: {
    padding: 20,
  },
}))
