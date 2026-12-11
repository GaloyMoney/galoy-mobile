import React, { useState } from "react"
import { Pressable, View } from "react-native"
import { makeStyles, Text } from "@rn-vui/themed"

import { radius } from "@app/rne-theme/radius"
import { AmountInputModal } from "@app/components/amount-input/amount-input-modal"
import { WalletCurrency } from "@app/graphql/generated"
import { WalletSwitch } from "@app/components/wallet-switch"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { useI18nContext } from "@app/i18n/i18n-react"
import { ConvertMoneyAmount } from "@app/screens/send-bitcoin-screen/payment-details"
import {
  BtcMoneyAmount,
  CardCurrency,
  DisplayCurrency,
  isNonZeroMoneyAmount,
  MoneyAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import { fonts } from "@app/rne-theme/fonts"
import { haptics } from "@app/utils/haptics"

export const RECEIVE_AMOUNT_ROW_TEST_ID = "receive-amount-row"

type FormattedAmounts = { formattedPrimary: string; formattedSecondary: string }

type FormatAmountsParams = {
  unitOfAccountAmount?: MoneyAmount<WalletOrDisplayCurrency>
  requestedSats?: BtcMoneyAmount
  convertMoneyAmount: ConvertMoneyAmount
  formatMoneyAmount: ReturnType<typeof useDisplayCurrency>["formatMoneyAmount"]
  getSecondaryAmountIfCurrencyIsDifferent: ReturnType<
    typeof useDisplayCurrency
  >["getSecondaryAmountIfCurrencyIsDifferent"]
}

const formatAmounts = ({
  unitOfAccountAmount,
  requestedSats,
  convertMoneyAmount,
  formatMoneyAmount,
  getSecondaryAmountIfCurrencyIsDifferent,
}: FormatAmountsParams): FormattedAmounts => {
  if (!isNonZeroMoneyAmount(unitOfAccountAmount))
    return { formattedPrimary: "", formattedSecondary: "" }

  const displayAmount = convertMoneyAmount(unitOfAccountAmount, DisplayCurrency)
  const btcAmount =
    requestedSats ?? convertMoneyAmount(unitOfAccountAmount, WalletCurrency.Btc)

  const secondaryAmount = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: displayAmount,
    walletAmount: btcAmount,
    displayAmount,
  })

  return {
    formattedPrimary: formatMoneyAmount({ moneyAmount: displayAmount }),
    formattedSecondary: secondaryAmount
      ? formatMoneyAmount({ moneyAmount: secondaryAmount })
      : "",
  }
}

type ReceiveAmountRowProps = {
  unitOfAccountAmount?: MoneyAmount<WalletOrDisplayCurrency>
  /** The sats the request asks for, when it counted them as the amount was set, as a
   *  card deposit does: shown as they are, so a price that moves never shows other sats
   *  than the QR asks for. Without them the sats are counted at the current price. */
  requestedSats?: BtcMoneyAmount
  walletCurrency: WalletCurrency
  /** A balance other than the wallet the amount is counted in, such as the Card
   *  Balance, named by the pill in place of the wallet. */
  destination?: CardCurrency
  convertMoneyAmount: ConvertMoneyAmount
  setAmount: (amount: MoneyAmount<WalletOrDisplayCurrency>) => void
  canSetAmount: boolean
  onToggleWallet: () => void
  canToggleWallet: boolean
  disabled?: boolean
}

export const ReceiveAmountRow: React.FC<ReceiveAmountRowProps> = ({
  unitOfAccountAmount,
  requestedSats,
  walletCurrency,
  destination,
  convertMoneyAmount,
  setAmount,
  canSetAmount,
  onToggleWallet,
  canToggleWallet,
  disabled,
}) => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const isSmallDevice = useIsSmallDevice()
  const { formatMoneyAmount, getSecondaryAmountIfCurrencyIsDifferent } =
    useDisplayCurrency()
  const [isPressed, setIsPressed] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)

  /** A fixed destination, such as the Card Balance, takes the wallet's place in the pill. */
  const pillCurrency = destination ?? walletCurrency

  const { formattedPrimary, formattedSecondary } = formatAmounts({
    unitOfAccountAmount,
    requestedSats,
    convertMoneyAmount,
    formatMoneyAmount,
    getSecondaryAmountIfCurrencyIsDifferent,
  })

  const onPressAmount = () => {
    if (!canSetAmount) return
    setIsModalOpen(true)
  }

  const onSetAmount = (amount: MoneyAmount<WalletOrDisplayCurrency>) => {
    setAmount(amount)
    setIsModalOpen(false)
  }

  return (
    <>
      <View
        testID={RECEIVE_AMOUNT_ROW_TEST_ID}
        style={[
          styles.container,
          isSmallDevice && styles.containerCompact,
          isPressed && styles.pressedBg,
        ]}
      >
        {disabled && <View pointerEvents="none" style={styles.disabledOverlay} />}
        <Pressable
          style={[
            styles.amountSection,
            isSmallDevice && styles.sectionCompact,
            disabled && styles.textDisabled,
          ]}
          onPress={onPressAmount}
          onPressIn={() => setIsPressed(true)}
          onPressOut={() => setIsPressed(false)}
          disabled={disabled || !canSetAmount}
          accessibilityRole="button"
          accessibilityLabel={formattedPrimary || LL.AmountInputButton.tapToSetAmount()}
        >
          <Text style={formattedPrimary ? styles.amountText : styles.placeholderText}>
            {formattedPrimary || LL.AmountInputButton.tapToSetAmount()}
          </Text>
          {formattedSecondary ? (
            <Text style={styles.secondaryText}>{formattedSecondary}</Text>
          ) : null}
        </Pressable>
        <Pressable
          style={[styles.walletSection, isSmallDevice && styles.sectionCompact]}
          onPress={() => {
            haptics.select()
            onToggleWallet()
          }}
          onPressIn={() => setIsPressed(true)}
          onPressOut={() => setIsPressed(false)}
          disabled={!canToggleWallet}
          accessibilityRole="button"
          accessibilityLabel="Toggle wallet"
        >
          <WalletSwitch currency={pillCurrency} canToggle={canToggleWallet} />
        </Pressable>
      </View>
      <AmountInputModal
        moneyAmount={unitOfAccountAmount}
        walletCurrency={walletCurrency}
        convertMoneyAmount={convertMoneyAmount}
        onSetAmount={onSetAmount}
        isOpen={isModalOpen}
        close={() => setIsModalOpen(false)}
      />
    </>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flexDirection: "row",
    borderRadius: radius.default,
    minHeight: 67,
    overflow: "hidden",
    backgroundColor: colors.surfaceInteractive,
  },
  /** A short phone's row, the same 60 as the send wallet card. */
  containerCompact: {
    minHeight: 60,
  },
  sectionCompact: {
    paddingVertical: 10,
  },
  disabledOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.background,
    opacity: 0.5,
  },
  textDisabled: {
    opacity: 0.5,
  },
  amountSection: {
    flex: 1,
    justifyContent: "center",
    paddingLeft: 14,
    paddingVertical: 14,
  },
  amountText: {
    fontSize: 16,
    fontFamily: fonts.regular,
    lineHeight: 22,
    color: colors.textOnBackground,
  },
  placeholderText: {
    fontSize: 16,
    fontFamily: fonts.regular,
    lineHeight: 22,
    color: colors.textOnBackground,
  },
  secondaryText: {
    fontSize: 12,
    fontFamily: fonts.regular,
    lineHeight: 18,
    color: colors.textOnBackground,
  },
  walletSection: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  pressedBg: {
    backgroundColor: colors.surfacePressed,
  },
}))
