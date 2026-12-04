import React from "react"
import { ActivityIndicator, TouchableOpacity, View } from "react-native"
import { radius } from "@app/rne-theme/radius"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { Text, makeStyles } from "@rn-vui/themed"

import { useI18nContext } from "@app/i18n/i18n-react"

type CardBalanceSectionProps = {
  /** Undefined while the balance is not known, which shows a loader rather than a zero. */
  balancePrimary: string | undefined
  balanceSecondary: string | undefined
  isDisabled: boolean
  onAddFunds: () => void
}

export const CardBalanceSection: React.FC<CardBalanceSectionProps> = ({
  balancePrimary,
  balanceSecondary,
  isDisabled,
  onAddFunds,
}) => {
  const styles = useStyles()
  const { LL } = useI18nContext()

  const isBalanceUnknown = balancePrimary === undefined

  return (
    <View style={styles.container}>
      {isBalanceUnknown ? (
        <ActivityIndicator
          testID="card-balance-loading"
          color={styles.primaryColor.color}
        />
      ) : (
        <View style={styles.balanceColumn}>
          <Text type="p1" bold style={styles.balancePrimary}>
            {balancePrimary}
          </Text>
          <Text type="p4" style={styles.balanceSecondary}>
            {balanceSecondary}
          </Text>
        </View>
      )}
      <TouchableOpacity
        style={[styles.addFundsButton, isDisabled && styles.addFundsDisabled]}
        onPress={onAddFunds}
        disabled={isDisabled}
        activeOpacity={0.7}
      >
        <Text type="p3" style={styles.addFundsText}>
          {LL.CardFlow.CardDashboard.addFunds()}
        </Text>
        <GaloyIcon name="plus" size={18} color={styles.primaryColor.color} />
      </TouchableOpacity>
    </View>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    marginTop: 14,
  },
  balanceColumn: {
    flexDirection: "column",
  },
  balancePrimary: {
    color: colors.textOnBackground,
  },
  balanceSecondary: {
    color: colors.textSecondary,
  },
  addFundsButton: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceInteractive,
    borderRadius: radius.default,
    paddingHorizontal: 14,
    height: 40,
    gap: 6,
  },
  addFundsDisabled: {
    opacity: 0.5,
  },
  addFundsText: {
    color: colors.textOnBackground,
  },
  primaryColor: {
    color: colors.accent,
  },
}))
