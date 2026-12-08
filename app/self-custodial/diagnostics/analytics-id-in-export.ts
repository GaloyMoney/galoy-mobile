import { AccountMode } from "@app/types/account"

import { listSelfCustodialAccounts, StorageReadStatus } from "../storage/account-index"
import { peekTelemetryInstanceId } from "../telemetry-instance-id"

/**
 * Whether the log export may carry the install's analytics id (Telemetry PRD 2, R27,
 * KB-26): only when the active account is Enhanced, and only when every self-custodial
 * wallet on the device is Enhanced too.
 *
 * The second half matters because the file holds the logs and wallet identifiers of every
 * self-custodial wallet on the device, not only the active one. An Incognito wallet, or
 * one with no mode yet, must never end up in the same file as the id its install reports
 * under: Incognito gets no analytics id, and that holds even inside one support case.
 *
 * `activeMode` is null while custodial is active or the active wallet has no mode.
 */
export const shouldIncludeAnalyticsId = ({
  activeMode,
  selfCustodialModes,
}: {
  activeMode: AccountMode | null
  selfCustodialModes: ReadonlyArray<AccountMode | null>
}): boolean =>
  activeMode === AccountMode.Enhanced &&
  selfCustodialModes.every((mode) => mode === AccountMode.Enhanced)

/**
 * The analytics id this export may carry, or null. The device's wallets are read from the
 * account index itself, never from the registry's state: the registry starts out holding
 * only the active wallet and keeps that list when an index read fails, so a check against
 * it would pass for a device whose other wallets were never enumerated. A failed read
 * leaves the id out.
 *
 * Null too when the install has no id yet, so the disclosure says the file carries one
 * only when there is one to carry. Never rejects: any failure leaves the id out.
 */
export const resolveExportAnalyticsId = async ({
  activeMode,
  getModeFor,
}: {
  activeMode: AccountMode | null
  getModeFor: (accountId: string) => AccountMode | null
}): Promise<string | null> => {
  if (activeMode !== AccountMode.Enhanced) return null
  try {
    const index = await listSelfCustodialAccounts()
    if (index.status !== StorageReadStatus.Ok) return null
    const selfCustodialModes = index.entries.map((entry) => getModeFor(entry.id))
    if (!shouldIncludeAnalyticsId({ activeMode, selfCustodialModes })) return null
    return await peekTelemetryInstanceId()
  } catch {
    return null
  }
}
