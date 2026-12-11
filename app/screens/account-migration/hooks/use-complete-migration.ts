import { useCallback } from "react"

import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { MigrationCompletion } from "@app/types/migration"
import { reportError } from "@app/utils/error-logging"

import { clearReceiveDelayedSince } from "../utils/migration-receive-delay-storage"

import {
  AccountCloseOutcome,
  useCloseCustodialAccount,
} from "./use-close-custodial-account"
import { useCustodialOwnerId } from "./use-custodial-owner-id"
import { useDiscardCustodialSession } from "./use-discard-custodial-session"
import { useMigrationCheckpointState } from "./use-migration-checkpoint-state"
import { usePendingMigrationAccounts } from "./use-pending-migration-accounts"
import { useSeedMigratedAccountSettings } from "./use-seed-migrated-account-settings"

/** Module-level, because the callers are separate hook instances with no view of each
 *  other's refs: the resume hook stays mounted in the tab navigator underneath the pushed
 *  migration stack, so it and the transfer screen can both decide to finish at the same
 *  moment, and two runs mean two account deletions and two competing navigation resets.
 *
 *  The second caller waits on the first rather than being turned away: both are watching
 *  the same migration, and answering one of them "unavailable" would raise a retry footer,
 *  or a support handover, over a migration the other just finished. */
let completionInFlight: Promise<MigrationCompletion> | null = null

/** Repeated inside the Error because `reportError` forwards only the message. */
const OWNER_MISMATCH_REPORT = "Migration completion owner mismatch"

/** One report per process: the state is anomalous but stable, so every launch and every
 *  retry press would otherwise raise the same non-fatal again. */
const OWNER_MISMATCH_DEDUP_KEY = "migration-completion-owner-mismatch"

/** Repeated inside the Error because `reportError` forwards only the message. */
const UNPROVEN_RECEIVE_REPORT = "Migration completion without a proven receive"

/** One report per process: the release is an operator decision that holds for the whole
 *  session, so every launch and every retry press would raise the same non-fatal again. */
const UNPROVEN_RECEIVE_DEDUP_KEY = "migration-completion-unproven-receive"

type CompleteMigrationArgs = {
  /** Whether the receive gate saw the payment land, rather than releasing on the notice
   *  window. False skips the close: the funds may still be in the custodial account, and
   *  a deleted account takes them with it. */
  isReceiveProven: boolean
}

type FinishOnDeviceArgs = {
  selfCustodialAccountId: string
  /** The outcome rather than a boolean derived from it: a caller cannot invert what it does
   *  not compute. Absent where the close never ran, which leaves the session alive. */
  closeOutcome?: AccountCloseOutcome
  /** Whether the funds are proven to be in the provisioned wallet. Only a proven receive
   *  releases the mark that keeps that wallet from being deleted. */
  isReceiveProven: boolean
}

/** Closes the emptied custodial account, discards its session, then switches to the
 *  provisioned self-custodial account and clears the checkpoint plus the pending-wallet
 *  record. The order is forced, not preferred: the close authenticates with the custodial
 *  token that the discard destroys, so it is the one step no later launch can retry.
 *
 *  Every outcome either finishes the migration or leaves a retry that can actually succeed.
 *  A state the device can never prove its way out of resolves the same way a server refusal
 *  does, because the alternative is a user holding self-custodial funds behind a button
 *  that will never work. */
export const useCompleteMigration = () => {
  const {
    checkpoint,
    accountId,
    expectedReceiveSats,
    checkpointOwnerId,
    loading,
    clearCheckpoint,
  } = useMigrationCheckpointState()
  const { clearPendingWallet } = usePendingMigrationAccounts()
  const { setActiveAccountId, accounts, loading: accountsLoading } = useAccountRegistry()
  const { ownerId: custodialOwnerId } = useCustodialOwnerId()
  const { closeCustodialAccount } = useCloseCustodialAccount()
  const { discardCustodialSession } = useDiscardCustodialSession()
  const { seedMigratedSettings } = useSeedMigratedAccountSettings()

  /** The half of the migration that runs on this device, and the only half left once the
   *  close has had its one attempt: the custodial session goes, the provisioned account
   *  becomes active, and the records that would resume the flow are cleared. */
  const finishOnDevice = useCallback(
    async ({
      selfCustodialAccountId,
      closeOutcome,
      isReceiveProven,
    }: FinishOnDeviceArgs): Promise<void> => {
      /** A closed account took its Kratos identity with it, so the revocation the discard
       *  would fire has nothing left to authenticate with. */
      const isSessionAlive = closeOutcome !== AccountCloseOutcome.Closed
      await discardCustodialSession({ isSessionAlive })
      setActiveAccountId(selfCustodialAccountId)
      await clearCheckpoint()
      /** Dropped with the checkpoint whatever the receive's state: it times this run's
       *  wait, and the run is over. */
      await clearReceiveDelayedSince(selfCustodialAccountId)

      /**
       * The mark goes only once the funds are proven to be here. It is what keeps this
       * wallet from being deleted while a migration still owes it, so dropping it on a
       * handover that never confirmed the receive would hand out the only key to funds
       * that may still arrive.
       *
       * Cleared by wallet rather than by owner: the owner-mismatch path finishes under the
       * session's owner while the record was filed under the checkpoint's, so clearing by
       * owner there clears nothing and leaves the wallet marked, and so undeletable, for
       * good.
       */
      if (!isReceiveProven) return

      await clearPendingWallet(selfCustodialAccountId)
    },
    [discardCustodialSession, setActiveAccountId, clearCheckpoint, clearPendingWallet],
  )

  const runCompletion = useCallback(
    async ({ isReceiveProven }: CompleteMigrationArgs): Promise<MigrationCompletion> => {
      if (!accountId) return MigrationCompletion.AccountMissing
      /** A keychain loss in the resume window would otherwise switch to an account that is
       *  gone, stranding the user with neither. */
      const accountExists = accounts.some((account) => account.id === accountId)
      if (!accountExists) return MigrationCompletion.AccountMissing

      /** Copy the custodial display currency / language / theme onto the migrated account
       *  while its session is still live — the close and the discard below are what make
       *  the server values unreachable. Ahead of the refusal checks, not after them: a
       *  refusal still hands the user their self-custodial wallet, so it needs the
       *  preferences just as much as a clean close does. On this path rather than at
       *  provision time so resumed runs (which never mount the migration screens) are
       *  covered too (#4099). Reported but never rethrown: losing a currency preference
       *  must not strand a user mid-migration, and the account keeps today's defaults if
       *  the copy fails. */
      try {
        await seedMigratedSettings(accountId)
      } catch (err) {
        reportError("Migration settings carry-over", err)
      }

      /** The close deletes whatever account the active token authenticates, so it may only
       *  run once this session is proven to be the one that saved the checkpoint. The owner
       *  query has not answered yet here (a launch with no connection), which the next
       *  attempt can still resolve: nothing is spent and nothing is reported, since this is
       *  a waiting state rather than a fault. */
      if (!custodialOwnerId) return MigrationCompletion.CloseUnavailable

      /** A record written before owners existed is claimed by whoever is active, so the
       *  deletion could aim at a stranger's account and no later attempt makes it provable.
       *  Terminal, therefore, and terminal in the direction that keeps the user moving: the
       *  funds are already self-custodial, so the migration finishes here and the account
       *  itself goes to support, exactly as a server-refused close does. */
      const isCheckpointOwnedByActiveSession = checkpointOwnerId === custodialOwnerId
      if (!isCheckpointOwnedByActiveSession) {
        reportError(
          OWNER_MISMATCH_REPORT,
          new Error(
            `${OWNER_MISMATCH_REPORT}: checkpoint ${
              checkpointOwnerId ?? "unknown"
            }, session ${custodialOwnerId}`,
          ),
          { dedupKey: OWNER_MISMATCH_DEDUP_KEY },
        )
        await finishOnDevice({
          selfCustodialAccountId: accountId,
          isReceiveProven,
        })
        return MigrationCompletion.CloseRefused
      }

      /** The caller released the swap on the notice window rather than a confirmed receive
       *  (the delayed-redirect flag), so where the funds sit is unknown and the deletion
       *  cannot run — an account deleted while they are still in it takes them with it.
       *  Resolved as a refusal because it is terminal in the same way: the user moves on to
       *  the self-custodial wallet and the custodial account, still open, goes to support. */
      if (!isReceiveProven) {
        reportError(
          UNPROVEN_RECEIVE_REPORT,
          new Error(`${UNPROVEN_RECEIVE_REPORT}: account ${custodialOwnerId}`),
          { dedupKey: UNPROVEN_RECEIVE_DEDUP_KEY },
        )
        await finishOnDevice({
          selfCustodialAccountId: accountId,
          isReceiveProven: false,
        })
        return MigrationCompletion.CloseRefused
      }

      /** Nothing settled, so nothing is spent: leave the session and the checkpoint exactly
       *  as they are and let the caller offer another attempt. */
      const closeOutcome = await closeCustodialAccount(custodialOwnerId)
      if (closeOutcome === AccountCloseOutcome.Retryable)
        return MigrationCompletion.CloseUnavailable

      const isAccountClosed = closeOutcome === AccountCloseOutcome.Closed
      await finishOnDevice({
        selfCustodialAccountId: accountId,
        closeOutcome,
        isReceiveProven: true,
      })

      /** A refused close still finishes the migration: the funds are already self-custodial,
       *  and holding the user on a dead custodial session would cost them their wallet over
       *  an account only support can now remove. */
      return isAccountClosed
        ? MigrationCompletion.Completed
        : MigrationCompletion.CloseRefused
    },
    [
      accountId,
      accounts,
      custodialOwnerId,
      checkpointOwnerId,
      seedMigratedSettings,
      closeCustodialAccount,
      finishOnDevice,
    ],
  )

  const completeMigration = useCallback(
    (args: CompleteMigrationArgs): Promise<MigrationCompletion> => {
      if (completionInFlight) return completionInFlight

      const attempt = runCompletion(args).finally(() => {
        completionInFlight = null
      })
      completionInFlight = attempt

      return attempt
    },
    [runCompletion],
  )

  /** The account check is only trustworthy once both the checkpoint and the registry have
   *  hydrated: the registry's accounts start empty and fill after an async keystore read. */
  const isMigrationDataLoading = loading || accountsLoading

  /** The account this migration emptied, which is the checkpoint's owner wherever the two
   *  disagree; null only on checkpoints saved before owners existed. */
  const emptiedCustodialAccountId = checkpointOwnerId ?? custodialOwnerId

  return {
    migrationCheckpoint: checkpoint,
    migrationAccountId: accountId,
    /** What the receive gate waits for; null on checkpoints saved before the field existed. */
    migrationExpectedReceiveSats: expectedReceiveSats,
    /** Read before the discard clears it, so a handover raised after the swap can still
     *  name the custodial account support has to close. */
    custodialAccountId: emptiedCustodialAccountId,
    migrationLoading: isMigrationDataLoading,
    completeMigration,
  }
}
