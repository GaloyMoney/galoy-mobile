import React, { useState } from "react"
import { View } from "react-native"

import { makeStyles, Text } from "@rn-vui/themed"

import { InfoCard } from "@app/components/card-screen"
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { useI18nContext } from "@app/i18n/i18n-react"
import { useMigrationDeletionGuard } from "@app/screens/account-migration/hooks/use-migration-deletion-guard"
import { isRegtestNetwork } from "@app/self-custodial/config"
import { useSparkNetwork } from "@app/self-custodial/hooks/use-spark-network"
import { useSelfCustodialWallet } from "@app/self-custodial/providers/wallet"
import { AccountType } from "@app/types/wallet"
import { hasFunds } from "@app/utils/has-funds"
import { testProps } from "@app/utils/testProps"

import { SettingsButton } from "../button"

import { selfCustodialAccountName } from "./account-name"
import { DeleteAccountConfirmModal } from "./delete-account-confirm-modal"
import { DeleteAccountHasFundsModal } from "./delete-account-has-funds-modal"
import { useAccountRemoval } from "./use-account-removal"

export const DeleteAccount: React.FC = () => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const { activeAccount, selfCustodialEntries } = useAccountRegistry()
  const { requestRemoval, cancelRemoval, runPendingRemoval } = useAccountRemoval()
  const { wallets, lightningAddress } = useSelfCustodialWallet()
  const network = useSparkNetwork()

  const [confirmVisible, setConfirmVisible] = useState(false)
  const [warningVisible, setWarningVisible] = useState(false)

  const {
    isDeletionBlocked,
    isLoading: isGuardLoading,
    hasRecordError,
    retryRecordRead,
  } = useMigrationDeletionGuard()

  const activeSelfCustodialAccountId =
    activeAccount?.type === AccountType.SelfCustodial ? activeAccount.id : null
  const isDeletionBlockedForWallet =
    activeSelfCustodialAccountId !== null &&
    isDeletionBlocked(activeSelfCustodialAccountId)

  const handleDeletePress = () => {
    if (isDeletionBlockedForWallet) return
    if (!isRegtestNetwork(network) && hasFunds(wallets)) {
      setWarningVisible(true)
      return
    }
    setConfirmVisible(true)
  }

  const handleConfirm = () => {
    if (activeAccount?.type !== AccountType.SelfCustodial) return
    const identifier = selfCustodialAccountName({
      isActive: true,
      liveLightningAddress: lightningAddress,
      persistedLightningAddress: selfCustodialEntries.find(
        (entry) => entry.id === activeAccount.id,
      )?.lightningAddress,
      anonymousName: LL.common.anonymousUser(),
    })
    requestRemoval(activeAccount.id, identifier)
    setConfirmVisible(false)
  }

  /**
   * Neither control until the record has been read: offering the button would mean taking
   * it back, and offering the reason would explain something not yet known to be true.
   *
   * A record that could not be read is blocked too, but for a reason the blocked copy does
   * not describe, so it says what actually went wrong rather than leaving the section empty
   * with no button, no reason and nothing to act on.
   */
  const renderDeleteControl = () => {
    if (isGuardLoading) return null
    if (hasRecordError) {
      return (
        <>
          <Text
            type="p2"
            style={styles.blockedNotice}
            {...testProps("self-custodial-danger-zone-record-error")}
          >
            {LL.errors.generic()}
          </Text>
          <SettingsButton
            title={LL.common.tryAgain()}
            variant="warning"
            onPress={() => retryRecordRead()}
            {...testProps("self-custodial-danger-zone-record-retry")}
          />
        </>
      )
    }
    if (isDeletionBlockedForWallet) {
      return (
        <Text
          type="p2"
          style={styles.blockedNotice}
          {...testProps("self-custodial-danger-zone-blocked-notice")}
        >
          {LL.SelfCustodialDelete.dangerZoneMigrationPendingNotice()}
        </Text>
      )
    }
    return (
      <SettingsButton
        title={LL.SelfCustodialDelete.dangerZoneDeleteButton()}
        variant="critical"
        onPress={handleDeletePress}
        {...testProps("self-custodial-danger-zone-delete-button")}
      />
    )
  }

  const bulletItems = [
    LL.SelfCustodialDelete.dangerZoneBulletReinstated(),
    LL.SelfCustodialDelete.dangerZoneBulletPermanent(),
    LL.SelfCustodialDelete.dangerZoneBulletEmpty(),
  ]

  return (
    <View style={styles.container}>
      <InfoCard
        title={LL.SelfCustodialDelete.dangerZoneImportantTitle()}
        bulletItems={bulletItems}
        bulletSpacing={4}
      />

      {renderDeleteControl()}

      <DeleteAccountHasFundsModal
        isVisible={warningVisible}
        onClose={() => setWarningVisible(false)}
        wallets={wallets}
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
    </View>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flexDirection: "column",
    rowGap: 18,
    marginTop: 8,
  },
  blockedNotice: {
    color: colors.textMuted,
  },
}))
