import React, { useEffect, useState } from "react"
import { View } from "react-native"
import { TouchableWithoutFeedback } from "react-native-gesture-handler"
import { RouteProp, useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text } from "@rn-vui/themed"

import { radius } from "@app/rne-theme/radius"
import { ctaBottomGap } from "@app/rne-theme/tokens"
import { AmountInput } from "@app/components/amount-input"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { Screen } from "@app/components/screen"
import { usePaymentRequestQuery, WalletCurrency } from "@app/graphql/generated"
import { getBtcWallet } from "@app/graphql/wallets-utils"
import { usePriceConversion } from "@app/hooks"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { usePayments } from "@app/hooks/use-payments"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import {
  DisplayCurrency,
  MoneyAmount,
  toBtcMoneyAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import { AccountType } from "@app/types/wallet"
import { msatsToSats } from "@app/utils/amounts"
import { testProps } from "@app/utils/testProps"

type Prop = {
  route: RouteProp<RootStackParamList, "redeemBitcoinDetail">
}

const RedeemBitcoinDetailScreen: React.FC<Prop> = ({ route }) => {
  const styles = useStyles()

  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList, "redeemBitcoinDetail">>()

  const { formatMoneyAmount } = useDisplayCurrency()

  const { callback, domain, defaultDescription, k1, minWithdrawable, maxWithdrawable } =
    route.params.receiveDestination.validDestination

  const minWithdrawableSatoshis = toBtcMoneyAmount(msatsToSats(minWithdrawable))
  const maxWithdrawableSatoshis = toBtcMoneyAmount(msatsToSats(maxWithdrawable))

  const amountIsFlexible =
    minWithdrawableSatoshis.amount !== maxWithdrawableSatoshis.amount

  const [receiveCurrency, setReceiveCurrency] = useState<WalletCurrency>(
    WalletCurrency.Btc,
  )

  const { LL } = useI18nContext()
  const { accountType } = usePayments()
  const isSelfCustodial = accountType === AccountType.SelfCustodial
  const { data } = usePaymentRequestQuery({
    fetchPolicy: "cache-first",
    skip: isSelfCustodial,
  })

  const btcWallet = getBtcWallet(data?.me?.defaultAccount?.wallets)

  const btcWalletId = btcWallet?.id

  const usdWalletId = null // TODO: enable receiving USD when USD invoices support satoshi amounts

  useEffect(() => {
    if (receiveCurrency === WalletCurrency.Usd) {
      navigation.setOptions({ title: LL.RedeemBitcoinScreen.usdTitle() })
    }

    if (receiveCurrency === WalletCurrency.Btc) {
      navigation.setOptions({ title: LL.RedeemBitcoinScreen.title() })
    }
  }, [receiveCurrency, navigation, LL])

  const [unitOfAccountAmount, setUnitOfAccountAmount] = useState<
    MoneyAmount<WalletOrDisplayCurrency>
  >(minWithdrawableSatoshis)
  const { convertMoneyAmount } = usePriceConversion()

  if (!convertMoneyAmount) {
    console.log("convertMoneyAmount is undefined")
    return null
  }

  const btcMoneyAmount = convertMoneyAmount(unitOfAccountAmount, WalletCurrency.Btc)

  const validAmount =
    btcMoneyAmount.amount !== null &&
    btcMoneyAmount.amount <= maxWithdrawableSatoshis.amount &&
    btcMoneyAmount.amount >= minWithdrawableSatoshis.amount

  const navigate = () => {
    if (receiveCurrency !== WalletCurrency.Btc) {
      return
    }

    if (!isSelfCustodial && !btcWalletId) {
      return
    }

    const receivingWalletDescriptor = btcWalletId
      ? { id: btcWalletId, currency: receiveCurrency }
      : undefined

    navigation.replace("redeemBitcoinResult", {
      callback,
      domain,
      k1,
      defaultDescription,
      minWithdrawableSatoshis,
      maxWithdrawableSatoshis,
      receivingWalletDescriptor,
      unitOfAccountAmount,
      settlementAmount: btcMoneyAmount,
      displayAmount: convertMoneyAmount(btcMoneyAmount, DisplayCurrency),
    })
  }

  return (
    <Screen preset="scroll" style={styles.contentContainer}>
      {usdWalletId && (
        <View style={styles.tabRow}>
          <TouchableWithoutFeedback
            onPress={() => setReceiveCurrency(WalletCurrency.Btc)}
          >
            <View>
              <Text>BTC</Text>
            </View>
          </TouchableWithoutFeedback>
          <TouchableWithoutFeedback
            onPress={() => setReceiveCurrency(WalletCurrency.Usd)}
          >
            <View>
              <Text>USD</Text>
            </View>
          </TouchableWithoutFeedback>
        </View>
      )}
      <View style={[styles.inputForm, styles.container]}>
        {defaultDescription && (
          <Text {...testProps("description")} style={styles.withdrawableDescriptionText}>
            {defaultDescription}
          </Text>
        )}
        <Text style={styles.withdrawableAmountToRedeemText}>
          {LL.RedeemBitcoinScreen.amountToRedeemFrom({ domain })}
        </Text>
        <View style={styles.currencyInputContainer}>
          <AmountInput
            walletCurrency={receiveCurrency}
            unitOfAccountAmount={unitOfAccountAmount}
            setAmount={setUnitOfAccountAmount}
            maxAmount={maxWithdrawableSatoshis}
            minAmount={minWithdrawableSatoshis}
            convertMoneyAmount={convertMoneyAmount}
            canSetAmount={amountIsFlexible}
          />
          {amountIsFlexible && (
            <Text
              style={
                unitOfAccountAmount.amount <= maxWithdrawableSatoshis.amount &&
                unitOfAccountAmount.amount >= minWithdrawableSatoshis.amount
                  ? styles.infoText
                  : styles.withdrawalErrorText
              }
            >
              {LL.RedeemBitcoinScreen.minMaxRange({
                minimumAmount: formatMoneyAmount({
                  moneyAmount: minWithdrawableSatoshis,
                }),
                maximumAmount: formatMoneyAmount({
                  moneyAmount: maxWithdrawableSatoshis,
                }),
              })}
            </Text>
          )}
        </View>
      </View>
      <View style={styles.buttonsContainer}>
        <GaloyPrimaryButton
          title={LL.RedeemBitcoinScreen.redeemBitcoin()}
          disabled={!validAmount}
          onPress={navigate}
        />
      </View>
    </Screen>
  )
}

export default RedeemBitcoinDetailScreen

const useStyles = makeStyles(({ colors }) => ({
  tabRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    justifyContent: "center",
    marginTop: 14,
  },
  container: {
    marginTop: 14,
    marginLeft: 20,
    marginRight: 20,
  },
  inputForm: {
    marginVertical: 20,
  },
  currencyInputContainer: {
    padding: 20,
    borderRadius: radius.default,
  },
  infoText: {
    color: colors.textMuted,
    fontSize: 14,
  },
  withdrawalErrorText: {
    color: colors.error,
    fontSize: 14,
  },
  withdrawableDescriptionText: {
    fontSize: 16,
    textAlign: "center",
  },
  withdrawableAmountToRedeemText: {
    fontSize: 16,
    textAlign: "center",
  },
  currencyInput: {
    flexDirection: "column",
    flex: 1,
  },
  toggle: {
    justifyContent: "flex-end",
  },
  button: {
    height: 60,
    borderRadius: radius.default,
    marginTop: 40,
  },
  buttonsContainer: {
    flex: 1,
    justifyContent: "flex-end",
    paddingTop: 10,
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: ctaBottomGap,
    flexGrow: 1,
  },
}))
