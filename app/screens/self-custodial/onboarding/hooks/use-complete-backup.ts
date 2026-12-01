import { useCallback } from "react"

import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { useIsSelfCustodialAccount } from "@app/hooks/use-is-self-custodial-account"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { useMigrationCheckpointState } from "@app/screens/account-migration/hooks"
import { useSelfCustodialAccountMode } from "@app/self-custodial/hooks/use-self-custodial-account-mode"
import { measureFor, ScEvent } from "@app/self-custodial/measurement"
import {
  BackupMethod,
  BackupStatus,
  markBackupCompletedFor,
  useBackupState,
} from "@app/self-custodial/providers/backup-state"
import { AccountMode } from "@app/types/account"
import { reportError } from "@app/utils/error-logging"
import { toastShow } from "@app/utils/toast"

type CompleteBackupOptions = {
  method: BackupMethod
  message?: string
}

/**
 * Records a finished backup and routes onward, shared by every backup method. A migration
 * records Enhanced for the new account and continues to the balances overview (the commit
 * point where Approve starts the transfer); a standalone backup marks the active
 * self-custodial account and finishes.
 */
export const useCompleteBackup = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { LL } = useI18nContext()
  /** Account type, not useActiveWallet().isSelfCustodial: that also encodes SDK
   *  availability, so it reads false at cold start and right after an account
   *  switch, and a self-custodial user finishing a backup in that window would be
   *  routed as if the account were custodial. */
  const isSelfCustodialAccount = useIsSelfCustodialAccount()
  const { backupState, setBackupCompleted } = useBackupState()
  const { setAccountMode } = useSelfCustodialAccountMode()
  const { checkpoint: migrationCheckpoint, accountId: migrationAccountId } =
    useMigrationCheckpointState()

  const isAlreadyBackedUp = backupState.status === BackupStatus.Completed
  /** Migration only applies on a custodial account; self-custodial backups are standalone. */
  const isMigrating =
    !isSelfCustodialAccount && migrationCheckpoint !== null && !isAlreadyBackedUp

  return useCallback(
    async ({ method, message }: CompleteBackupOptions) => {
      if (isMigrating && !migrationAccountId) {
        /** A checkpoint without its provisioned account means the resume state was lost;
         *  a fake standalone success would dead-end the migration silently, so surface
         *  the failure and restart the flow from the explainer. */
        reportError(
          "Migration backup without provisioned account",
          new Error("Checkpoint has no accountId"),
        )
        toastShow({ message: LL.AccountMigration.resumeFailed(), LL })
        navigation.navigate("accountMigrationExplainer")
        return
      }

      if (isMigrating && migrationAccountId) {
        /** Persist the provisioned account's backup before the balance summary, so the
         *  swap that follows Approve reads the committed backup state. A failed write must
         *  stop here, like the checkpoint saves: advancing would later nag the user that a
         *  backup they just completed is missing. The screen stays so a retry re-runs it. */
        const isBackupPersisted = await markBackupCompletedFor(migrationAccountId, method)
          .then(() => true)
          .catch((err) => {
            reportError("Migration backup state persist", err)
            return false
          })
        if (!isBackupPersisted) {
          toastShow({ message: LL.errors.generic(), LL })
          return
        }
        /** A migrating user was custodial, so their region is already known: Enhanced
         *  costs them nothing and keeps their Lightning address, so there is no mode to ask. */
        setAccountMode(migrationAccountId, AccountMode.Enhanced)
        measureFor(
          { accountId: migrationAccountId, mode: AccountMode.Enhanced },
          ScEvent.AccountModeSelected,
          { mode: AccountMode.Enhanced },
        )
        navigation.navigate("accountMigrationBalancesOverview")
        return
      }

      setBackupCompleted(method)
      navigation.navigate("selfCustodialBackupSuccess", {
        reBackup: isAlreadyBackedUp,
        message,
      })
    },
    [
      navigation,
      isMigrating,
      migrationAccountId,
      setAccountMode,
      isAlreadyBackedUp,
      setBackupCompleted,
      LL,
    ],
  )
}
