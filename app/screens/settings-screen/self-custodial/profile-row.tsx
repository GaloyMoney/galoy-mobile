import React, { useState } from "react"
import {
  AccessibilityActionEvent,
  ActivityIndicator,
  TouchableOpacity,
  View,
} from "react-native"

import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { ListItem, makeStyles, Text, useTheme } from "@rn-vui/themed"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { GaloyIconButton } from "@app/components/atomic/galoy-icon-button/galoy-icon-button"
import { useRemoteConfig } from "@app/config/feature-flags-context"
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { DeleteAccountConfirmModal } from "./delete-account-confirm-modal"
import { DeleteAccountHasFundsModal } from "./delete-account-has-funds-modal"
import { isRegtestNetwork } from "@app/self-custodial/config"
import { useLnurlServer } from "@app/self-custodial/hooks/use-lnurl-server"
import { useSparkNetwork } from "@app/self-custodial/hooks/use-spark-network"
import {
  probeSelfCustodialAccountWallets,
  ProbeAccountWalletsStatus,
} from "@app/self-custodial/probe-account-wallets"
import { useSelfCustodialWallet } from "@app/self-custodial/providers/wallet"
import { type SelfCustodialAccountEntry } from "@app/self-custodial/storage/account-index"
import { AccountType, type WalletState } from "@app/types/wallet"
import { reportError } from "@app/utils/error-logging"
import { hasFunds } from "@app/utils/has-funds"
import { testProps } from "@app/utils/testProps"
import { toastShow } from "@app/utils/toast"

import { selfCustodialAccountName } from "./account-name"
import { useAccountRemoval } from "./use-account-removal"

/** The row is one accessibility element, so VoiceOver can't focus the nested delete button: expose it as an action. */
const REMOVE_ACTION = "remove"

type ProfileRowProps = {
  entry: SelfCustodialAccountEntry
  isFirstItem?: boolean
  /** Required rather than defaulted: a caller that forgets it would offer the delete
   *  control for a wallet still owed a migration's funds, so the omission has to fail at
   *  compile time instead of failing open. */
  isDeletionBlocked: boolean
}

export const ProfileRow: React.FC<ProfileRowProps> = ({
  entry,
  isFirstItem,
  isDeletionBlocked,
}) => {
  const { id: accountId, lightningAddress: persistedLightningAddress } = entry
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()

  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { activeAccount, setActiveAccountId } = useAccountRegistry()
  const { lightningAddress: liveLightningAddress, wallets: liveWallets } =
    useSelfCustodialWallet()
  const { selfCustodialDepositClaimLeewayVbyte } = useRemoteConfig()
  const { requestRemoval, cancelRemoval, runPendingRemoval } = useAccountRemoval()
  const network = useSparkNetwork()
  const { domain: lnurlDomain } = useLnurlServer()

  const [confirmVisible, setConfirmVisible] = useState(false)
  const [hasFundsWarningVisible, setHasFundsWarningVisible] = useState(false)
  const [warningWallets, setWarningWallets] = useState<ReadonlyArray<WalletState>>([])
  const [probingBalance, setProbingBalance] = useState(false)

  const isActive =
    activeAccount?.type === AccountType.SelfCustodial && activeAccount.id === accountId

  const rowTitle = selfCustodialAccountName({
    isActive,
    liveLightningAddress,
    persistedLightningAddress,
    anonymousName: LL.common.anonymousUser(),
  })
  const accountTypeLabel = LL.AccountTypeSelectionScreen.selfCustodialLabel()
  const removeAccountLabel = LL.ProfileScreen.removeAccount()

  const handleSwitch = () => {
    if (isActive) return
    setActiveAccountId(accountId)
    toastShow({
      type: "success",
      message: LL.ProfileScreen.switchAccount(),
      LL,
    })
    /** Back to the Home already on the stack: `navigate` would push another one on top
     *  of this screen, and every switch would grow the stack by one. */
    navigation.popTo("Primary")
  }

  const openModalForWallets = (wallets: ReadonlyArray<WalletState>) => {
    if (hasFunds(wallets)) {
      setWarningWallets(wallets)
      setHasFundsWarningVisible(true)
      return
    }
    setConfirmVisible(true)
  }

  const surfaceProbeFailure = (err: Error) => {
    reportError("profile-row probeBalance", err)
    toastShow({
      type: "error",
      message: LL.AccountScreen.probeBalanceFailed(),
      LL,
    })
  }

  const handleRemovePress = async () => {
    if (probingBalance) return
    if (isDeletionBlocked) return

    /**
     * Regtest accounts are deletable regardless of funds, so the balance is
     * irrelevant: skip the probe (an SDK connect) and confirm directly.
     */
    if (isRegtestNetwork(network)) {
      setConfirmVisible(true)
      return
    }

    if (isActive) {
      openModalForWallets(liveWallets ?? [])
      return
    }

    setProbingBalance(true)
    const result = await probeSelfCustodialAccountWallets({
      accountId,
      network,
      leewaySatPerVbyte: selfCustodialDepositClaimLeewayVbyte,
      lnurlDomain,
    })
    setProbingBalance(false)

    switch (result.status) {
      case ProbeAccountWalletsStatus.Ok:
        openModalForWallets(result.wallets)
        return
      case ProbeAccountWalletsStatus.NoMnemonic:
        setConfirmVisible(true)
        return
      case ProbeAccountWalletsStatus.ProbeFailed:
        surfaceProbeFailure(result.error)
    }
  }

  const handleAccessibilityAction = ({ nativeEvent }: AccessibilityActionEvent) => {
    if (nativeEvent.actionName === REMOVE_ACTION) handleRemovePress()
  }

  const handleConfirm = () => {
    requestRemoval(accountId, rowTitle)
    setConfirmVisible(false)
  }

  const dismissHasFundsWarning = () => {
    setHasFundsWarningVisible(false)
    setWarningWallets([])
  }

  /**
   * No control at all while deletion is blocked: a disabled button invites a press it
   * cannot answer, and the row's job here is switching into the wallet. The Danger Zone
   * inside that wallet is where the reason is spelled out.
   */
  const renderDeleteControl = () => {
    if (isDeletionBlocked) return null
    if (probingBalance) {
      return (
        <ActivityIndicator
          size="small"
          color={colors.accent}
          {...testProps(`probe-spinner-${accountId}`)}
        />
      )
    }
    return (
      <GaloyIconButton
        name="close"
        size="small"
        onPress={handleRemovePress}
        backgroundColor={colors.neutral}
        testID={`delete-button-${accountId}`}
        accessibilityRole="button"
        accessibilityLabel={removeAccountLabel}
      />
    )
  }

  return (
    <>
      <TouchableOpacity
        onPress={handleSwitch}
        testID={`profile-row-${accountId}`}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${rowTitle}, ${accountTypeLabel}`}
        accessibilityState={{ selected: isActive }}
        accessibilityActions={
          isDeletionBlocked ? [] : [{ name: REMOVE_ACTION, label: removeAccountLabel }]
        }
        onAccessibilityAction={handleAccessibilityAction}
      >
        <ListItem
          bottomDivider
          containerStyle={[styles.listStyle, isFirstItem && styles.firstItem]}
        >
          {isActive ? (
            <GaloyIcon name="check-circle" size={20} color={colors.success} />
          ) : (
            <View style={styles.spacer} />
          )}
          <ListItem.Content>
            <ListItem.Title numberOfLines={1} ellipsizeMode="middle">
              {rowTitle}
            </ListItem.Title>
            <Text type="p3" style={styles.subtleText}>
              {accountTypeLabel}
            </Text>
          </ListItem.Content>
          {renderDeleteControl()}
        </ListItem>
      </TouchableOpacity>
      <DeleteAccountHasFundsModal
        isVisible={hasFundsWarningVisible}
        onClose={dismissHasFundsWarning}
        wallets={warningWallets}
      />
      <DeleteAccountConfirmModal
        isVisible={confirmVisible}
        onClose={() => {
          cancelRemoval()
          setConfirmVisible(false)
        }}
        onConfirm={handleConfirm}
        onModalHide={runPendingRemoval}
      />
    </>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  listStyle: {
    borderBottomWidth: 2,
    borderColor: colors.surfaceInteractive,
    backgroundColor: colors.backgroundDefault,
  },
  firstItem: {
    marginTop: 0,
    borderTopWidth: 2,
  },
  spacer: {
    width: 20,
  },
  subtleText: {
    color: colors.textMuted,
  },
}))
