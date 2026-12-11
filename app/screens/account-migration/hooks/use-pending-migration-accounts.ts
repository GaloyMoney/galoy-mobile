import { useCallback } from "react"

import { StorageWriteError } from "@app/utils/storage/storage-failure"

import { savePendingProvisionedAccount } from "../utils/migration-checkpoint-storage"

import { useCustodialOwnerId } from "./use-custodial-owner-id"
import { usePendingProvisionedWallets } from "./use-pending-provisioned-wallets"

/**
 * Wallets provisioned for a migration but not yet activated, keyed by the custodial owner
 * (the real Galoy account id, so two profiles on one device stay separate). The record
 * never expires: a restarted flow reuses the owner's wallet instead of provisioning a
 * zombie, and the switcher hides every pending wallet until its migration activates it.
 *
 * It is also what marks a wallet as undeletable while it waits for the migration's funds,
 * so it is NOT dropped merely because its wallet became the active account: a user who
 * switched into the wallet by hand is exactly the case the mark has to survive. It is
 * cleared by wallet, through `clearPendingWallet`, and only once those funds are proven to
 * have landed.
 *
 * This is the owner-aware half; usePendingProvisionedWallets holds the record itself, for
 * callers that have no use for the owner and should not pay for the query that finds it.
 */
export const usePendingMigrationAccounts = () => {
  const { ownerId, loading: ownerLoading } = useCustodialOwnerId()
  const {
    pendingAccountIds,
    pendingByOwner,
    setPendingByOwner,
    clearPendingWallet,
    loading,
    hasError,
    storageFailure,
    refetch,
    storageKey,
  } = usePendingProvisionedWallets()

  const pendingForActiveAccount = ownerId ? pendingByOwner[ownerId] ?? null : null

  /** Run as provision's beforeCreate, so it MUST throw on failure: a swallowed error (or a
   *  missing owner) would let the wallet be created with no record behind it, the orphan
   *  #6 guards against. The write lands before the in-memory update so a failed write
   *  leaves no phantom record either. The caller (ensureAccount) reports and toasts.
   *  Only the store's own refusal is classified: the missing owner is not a storage
   *  failure, so it throws a plain error the caller cannot mistake for a full disk. */
  const savePendingAccount = useCallback(
    async (accountId: string): Promise<void> => {
      if (!ownerId) {
        throw new Error("Cannot record a pending migration account without an owner id")
      }
      try {
        await savePendingProvisionedAccount(storageKey, {
          custodialAccountId: ownerId,
          accountId,
        })
      } catch (err) {
        throw new StorageWriteError(err)
      }
      setPendingByOwner((previous) => ({ ...previous, [ownerId]: accountId }))
    },
    [storageKey, ownerId, setPendingByOwner],
  )

  return {
    pendingAccountIds,
    pendingForActiveAccount,
    ownerId,
    savePendingAccount,
    clearPendingWallet,
    loading: loading || ownerLoading,
    hasError,
    /** What the failed read was, when the message could say. */
    storageFailure,
    refetch,
  }
}
