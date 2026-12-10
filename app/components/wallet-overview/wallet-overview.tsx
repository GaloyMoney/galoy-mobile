import React, { useState } from "react"
import ContentLoader, { Rect } from "react-content-loader/native"
import { Pressable, View } from "react-native"

import { gql } from "@apollo/client"
import { radius } from "@app/rne-theme/radius"
import { DisabledFeature } from "@app/components/disabled-feature"
import { useRestrictedRegion } from "@app/components/restricted-region"
import { useWalletOverviewScreenQuery, WalletCurrency } from "@app/graphql/generated"
import { useHideAmount } from "@app/graphql/hide-amount-context"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import {
  AccountBalance,
  getBtcWallet,
  getCardAccount,
  getUsdWallet,
  getWallets,
} from "@app/graphql/wallets-utils"
import { useCardActivation } from "@app/hooks/use-card-activation"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useDollarBalanceGate } from "@app/hooks/use-dollar-balance-restricted"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { GateReason } from "@app/types/account"
import { CARD, toBtcMoneyAmount, toUsdMoneyAmount } from "@app/types/amounts"
import { testProps } from "@app/utils/testProps"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { HiddenBalancePlaceholder } from "@app/components/hidden-balance-placeholder/hidden-balance-placeholder"
import { GaloyIcon } from "../atomic/galoy-icon"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { NotificationBadge } from "@app/components/notification-badge"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { fonts } from "@app/rne-theme/fonts"
import { CurrencyPill, useEqualPillWidth } from "../atomic/currency-pill"

/** The skeleton fills the row exactly, so the balances replace it without moving the list. */
const BALANCE_ROW_HEIGHT = 45

const Loader = () => {
  const styles = useStyles()
  return (
    <View style={styles.loaderContainer} testID="balance-skeleton">
      <ContentLoader
        height={BALANCE_ROW_HEIGHT}
        width={"60%"}
        speed={1.2}
        backgroundColor={styles.loaderBackground.color}
        foregroundColor={styles.loaderForefound.color}
      >
        <Rect x="0" y="0" rx="4" ry="4" width="100%" height="100%" />
      </ContentLoader>
    </View>
  )
}

gql`
  query walletOverviewScreen {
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

type UnavailableLabelInputs = {
  reason: GateReason | null
  isRestrictedRegion: boolean
}

/**
 * A network with no dollar token, Anon and an undetermined region each get their own
 * words; a decided restriction keeps the region label. The sanctions block outranks the
 * undetermined region, in the same order the gated tap resolves: a sanctioned row opens
 * the sanctions modal, so a label inviting the user to pull and retry would promise a
 * check that cannot reopen it.
 */
const unavailableLabelFor = (
  { reason, isRestrictedRegion }: UnavailableLabelInputs,
  LL: TranslationFunctions,
): string => {
  if (reason === GateReason.Network) return LL.StablesatsRestriction.networkWalletLabel()
  if (reason === GateReason.Anon) return LL.StablesatsRestriction.anonModeWalletLabel()
  if (isRestrictedRegion) return LL.StablesatsRestriction.walletLabel()
  if (reason === GateReason.UnknownRegion) {
    return LL.StablesatsRestriction.unknownRegionWalletLabel()
  }
  return LL.StablesatsRestriction.walletLabel()
}

type Props = {
  loading: boolean
  setIsStablesatModalVisible: (value: boolean) => void
  onGatedTap?: () => void
  accounts?: readonly AccountBalance[]
  showBtcNotification?: boolean
  showUsdNotification?: boolean
}

const WalletOverview: React.FC<Props> = ({
  loading,
  setIsStablesatModalVisible,
  onGatedTap,
  accounts,
  showBtcNotification = false,
  showUsdNotification = false,
}) => {
  const {
    isGated: isDollarBalanceGated,
    isRegionPending,
    reason: dollarBalanceGateReason,
  } = useDollarBalanceGate()
  const { isRestrictedRegion } = useRestrictedRegion()
  const isDollarRowUnavailable = isDollarBalanceGated || isRestrictedRegion
  const { hideAmount, toggleHideAmount } = useHideAmount()

  const { LL } = useI18nContext()
  const unavailableLabel = unavailableLabelFor(
    { reason: dollarBalanceGateReason, isRestrictedRegion },
    LL,
  )
  const isAuthed = useIsAuthed()
  const {
    theme: { colors },
  } = useTheme()
  const styles = useStyles()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const { formatMoneyAmount, displayCurrency, moneyAmountToDisplayCurrencyString } =
    useDisplayCurrency()

  let btcInDisplayCurrencyFormatted: string | undefined = "$0.00"
  let usdInDisplayCurrencyFormatted: string | undefined = "$0.00"
  let btcInUnderlyingCurrency: string | undefined = "0 sat"
  let usdInUnderlyingCurrency: string | undefined = undefined
  let cardBalanceFormatted: string | undefined = undefined
  let cardInDisplayCurrency: string | undefined = undefined

  /** Only supplied wallets make the fallback query unnecessary: a card on its own does
   *  not carry the wallet balances, so it still needs them from the query. */
  const suppliedWallets = getWallets(accounts)
  const hasWallets = Boolean(suppliedWallets?.length)
  const { data } = useWalletOverviewScreenQuery({ skip: !isAuthed || hasWallets })
  const wallets = hasWallets ? suppliedWallets : data?.me?.defaultAccount?.wallets
  const cardAccount = getCardAccount(accounts)
  /** Until the card is set up, the Card line opens the activation where it was left. */
  const { resume: openCard } = useCardActivation({ skip: !cardAccount })
  const cardBalance = cardAccount?.balance
  const isCardBalanceKnown = cardBalance !== undefined

  const hasUsdBalance = (getUsdWallet(wallets)?.balance ?? 0) > 0
  /** A gated balance still shows its amount (the row stays disabled); the label only
   *  stands in when there is nothing to show. */
  const showsUnavailableLabel = isDollarRowUnavailable && !hasUsdBalance

  if (isAuthed || hasWallets) {
    const btcWallet = getBtcWallet(wallets)
    const usdWallet = getUsdWallet(wallets)

    const btcWalletBalance = toBtcMoneyAmount(btcWallet?.balance ?? NaN)

    const usdWalletBalance = toUsdMoneyAmount(usdWallet?.balance ?? NaN)

    btcInDisplayCurrencyFormatted = moneyAmountToDisplayCurrencyString({
      moneyAmount: btcWalletBalance,
      isApproximate: true,
    })

    usdInDisplayCurrencyFormatted = moneyAmountToDisplayCurrencyString({
      moneyAmount: usdWalletBalance,
      isApproximate: displayCurrency !== WalletCurrency.Usd,
    })

    btcInUnderlyingCurrency = formatMoneyAmount({ moneyAmount: btcWalletBalance })

    if (displayCurrency !== WalletCurrency.Usd) {
      usdInUnderlyingCurrency = formatMoneyAmount({ moneyAmount: usdWalletBalance })
    }
  }

  if (isCardBalanceKnown) {
    const cardMoneyAmount = toBtcMoneyAmount(cardBalance)
    cardBalanceFormatted = formatMoneyAmount({ moneyAmount: cardMoneyAmount })
    cardInDisplayCurrency = moneyAmountToDisplayCurrencyString({
      moneyAmount: cardMoneyAmount,
      isApproximate: true,
    })
  }
  const isCardBalanceLoading = loading || !isCardBalanceKnown

  const openTransactionHistory = (currencyFilter: WalletCurrency) => {
    if (!wallets || wallets.length === 0) return
    navigation.navigate("transactionHistory", {
      wallets,
      currencyFilter,
    })
  }

  const [pressedBtc, setPressedBtc] = useState(false)
  const [pressedUsd, setPressedUsd] = useState(false)
  const [pressedCard, setPressedCard] = useState(false)
  const { widthStyle: pillWidthStyle, onPillLayout } = useEqualPillWidth()

  /** The dollar row rides the same loader while the region resolves, and stays inert
   *  meanwhile: reading the unresolved region as unrestricted is what showed a restricted
   *  user their balance at launch. The explanation waits too, since it would be wrong for
   *  a user who turns out to be unrestricted. */
  const isDollarBalanceLoading = loading || isRegionPending
  const isDollarRowInert = isDollarRowUnavailable || isRegionPending
  const onDollarGatedPress = isRegionPending ? undefined : onGatedTap
  /** Carries the reason, since gating the row hides the label that states it. */
  const dollarRowAccessibilityLabel = isDollarRowUnavailable
    ? `${LL.common.dollar()}, ${unavailableLabel}`
    : LL.common.dollar()

  return (
    <View style={styles.container}>
      <View style={styles.myAccounts}>
        <Text type="p1" {...testProps(LL.HomeScreen.myAccounts())}>
          {LL.HomeScreen.myAccounts()}
        </Text>
        <Pressable onPress={toggleHideAmount}>
          <GaloyIcon name={hideAmount ? "eye-slash" : "eye"} size={24} />
        </Pressable>
      </View>

      <View style={[styles.separator, styles.titleSeparator]} />

      <Pressable
        onPressIn={() => setPressedBtc(true)}
        onPressOut={() => setPressedBtc(false)}
        onPress={() => {
          openTransactionHistory(WalletCurrency.Btc)
        }}
      >
        <View style={styles.displayTextView}>
          <View style={styles.currency}>
            <View style={styles.bubbleWrapper} pointerEvents="box-none">
              <View style={pressedBtc && styles.pressedOpacity}>
                <CurrencyPill
                  currency={WalletCurrency.Btc}
                  containerSize="medium"
                  containerStyle={pillWidthStyle}
                  onLayout={onPillLayout(WalletCurrency.Btc)}
                />
              </View>
              <NotificationBadge visible={showBtcNotification} />
            </View>
          </View>
          {loading ? (
            <Loader />
          ) : hideAmount ? (
            <HiddenBalancePlaceholder size="small" />
          ) : (
            <View style={[styles.hideableArea, pressedBtc && styles.pressedOpacity]}>
              <Text
                type="p1"
                bold
                style={styles.boldBalance}
                {...testProps("bitcoin-balance")}
              >
                {btcInUnderlyingCurrency}
              </Text>
              <Text type="p3">{btcInDisplayCurrencyFormatted}</Text>
            </View>
          )}
        </View>
      </Pressable>

      <View style={styles.separator} />

      <DisabledFeature
        disabled={isDollarRowInert}
        onDisabledPress={onDollarGatedPress}
        accessibilityLabel={dollarRowAccessibilityLabel}
      >
        <Pressable
          onPressIn={() => setPressedUsd(true)}
          onPressOut={() => setPressedUsd(false)}
          onPress={() => {
            openTransactionHistory(WalletCurrency.Usd)
          }}
        >
          <View style={styles.displayTextView}>
            <View style={styles.currency}>
              <View style={styles.bubbleWrapper} pointerEvents="box-none">
                <View style={pressedUsd && styles.pressedOpacity}>
                  <CurrencyPill
                    currency={WalletCurrency.Usd}
                    containerSize="medium"
                    containerStyle={pillWidthStyle}
                    onLayout={onPillLayout(WalletCurrency.Usd)}
                  />
                </View>
                <NotificationBadge visible={showUsdNotification} />
              </View>
              <Pressable onPress={() => setIsStablesatModalVisible(true)}>
                <GaloyIcon color={colors.textSecondary} name="question" size={18} />
              </Pressable>
            </View>
            {isDollarBalanceLoading ? (
              <Loader />
            ) : showsUnavailableLabel ? (
              <View style={[styles.hideableArea, styles.restrictionLabel]}>
                <Text type="p2" style={styles.restrictionLabelText}>
                  {unavailableLabel}
                </Text>
              </View>
            ) : (
              <View style={[styles.hideableArea, pressedUsd && styles.pressedOpacity]}>
                {!hideAmount && (
                  <>
                    {usdInUnderlyingCurrency ? (
                      <Text type="p1" bold style={styles.boldBalance}>
                        {usdInUnderlyingCurrency}
                      </Text>
                    ) : null}
                    <Text
                      {...testProps("stablesats-balance")}
                      type={usdInUnderlyingCurrency ? "p3" : "p1"}
                      bold={!usdInUnderlyingCurrency}
                      style={!usdInUnderlyingCurrency && styles.boldBalance}
                    >
                      {usdInDisplayCurrencyFormatted}
                    </Text>
                  </>
                )}
                {hideAmount && <HiddenBalancePlaceholder size="small" />}
              </View>
            )}
          </View>
        </Pressable>
      </DisabledFeature>

      {cardAccount && (
        <>
          <View style={styles.separator} />
          <Pressable
            onPressIn={() => setPressedCard(true)}
            onPressOut={() => setPressedCard(false)}
            onPress={openCard}
          >
            <View style={styles.displayTextView}>
              <View style={styles.currency}>
                <View style={styles.bubbleWrapper} pointerEvents="box-none">
                  <View style={pressedCard && styles.pressedOpacity}>
                    <CurrencyPill
                      currency={CARD}
                      containerSize="medium"
                      containerStyle={pillWidthStyle}
                      onLayout={onPillLayout(CARD)}
                    />
                  </View>
                </View>
              </View>
              {isCardBalanceLoading ? (
                <Loader />
              ) : hideAmount ? (
                <HiddenBalancePlaceholder size="small" />
              ) : (
                <View style={[styles.hideableArea, pressedCard && styles.pressedOpacity]}>
                  <Text
                    type="p1"
                    bold
                    style={styles.boldBalance}
                    {...testProps("card-balance")}
                  >
                    {cardBalanceFormatted}
                  </Text>
                  <Text type="p3">{cardInDisplayCurrency}</Text>
                </View>
              )}
            </View>
          </Pressable>
        </>
      )}
    </View>
  )
}

export default WalletOverview

const useStyles = makeStyles(({ colors }) => ({
  container: {
    backgroundColor: colors.surfaceInteractive,
    display: "flex",
    flexDirection: "column",
    borderRadius: radius.default,
    padding: 12,
    paddingBottom: 5,
  },
  loaderBackground: {
    color: colors.loaderBackground,
  },
  loaderForefound: {
    color: colors.loaderForeground,
  },
  myAccounts: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  displayTextView: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: BALANCE_ROW_HEIGHT,
    marginVertical: 4,
    marginTop: 5,
  },
  separator: {
    height: 1,
    backgroundColor: colors.neutral,
    marginVertical: 2,
  },
  titleSeparator: {
    marginTop: 12,
  },
  currency: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    columnGap: 10,
  },
  bubbleWrapper: {
    position: "relative",
  },
  hideableArea: {
    alignItems: "flex-end",
  },
  restrictionLabel: {
    flex: 1,
    marginLeft: 8,
  },
  restrictionLabelText: {
    textAlign: "right",
  },
  boldBalance: {
    fontFamily: fonts.bold,
  },
  loaderContainer: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "flex-end",
  },
  pressedOpacity: { opacity: 0.7 },
}))
