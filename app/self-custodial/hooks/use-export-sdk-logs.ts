import { useEffect, useState } from "react"
import { Platform } from "react-native"
import { getReadableVersion } from "react-native-device-info"

import { useAppConfig } from "@app/hooks/use-app-config"
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { useI18nContext } from "@app/i18n/i18n-react"
import { AccountType } from "@app/types/wallet"
import { shareTextFile } from "@app/utils/share-file"

import { networkLabelFor } from "../config"
import { resolveExportAnalyticsId } from "../diagnostics/analytics-id-in-export"
import { SDK_LOG_EXPORT_BASENAME, exportSdkLogs } from "../diagnostics/export-sdk-logs"
import { buildLogExportHeader } from "../diagnostics/log-export-header"

import { useSelfCustodialAccountMode } from "./use-self-custodial-account-mode"
import { useSparkNetwork } from "./use-spark-network"

export const ExportLogsOutcome = {
  Shared: "shared",
  Dismissed: "dismissed",
  NoLogs: "noLogs",
} as const

export type ExportLogsOutcome = (typeof ExportLogsOutcome)[keyof typeof ExportLogsOutcome]

/**
 * The analytics id the export would carry, resolved ahead of the disclosure so that its
 * line on the analytics id is shown only when there is an id to carry. Null until resolved,
 * which leaves the line off: a disclosure that does not mention the id never lets the file
 * carry it (see `exportLogs`).
 *
 * Re-resolved whenever the modes or the registry change, so a wallet switched to Incognito
 * while the screen is open takes the line away.
 */
const useExportAnalyticsId = (): string | null => {
  const { accountMode, getModeFor } = useSelfCustodialAccountMode()
  const { accounts } = useAccountRegistry()
  const [analyticsId, setAnalyticsId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setAnalyticsId(null)
    resolveExportAnalyticsId({ activeMode: accountMode, getModeFor }).then((id) => {
      if (active) setAnalyticsId(id)
    })
    return () => {
      active = false
    }
  }, [accountMode, getModeFor, accounts])

  return analyticsId
}

export type ExportLogsOptions = {
  /** Whether the disclosure the user confirmed said the file carries the analytics id. */
  withAnalyticsId: boolean
}

/**
 * Builds the SDK log export and opens the share sheet on it. Reads files only, so it
 * works while the SDK is disconnected or failed. Rejects only on real errors.
 *
 * The loading flag covers building the file only: a share target can hold the sheet
 * open indefinitely, and that must not pin the caller's spinner.
 */
export const useExportSdkLogs = () => {
  const { LL } = useI18nContext()
  const { appConfig } = useAppConfig()
  const network = useSparkNetwork()
  const { accountMode, getModeFor } = useSelfCustodialAccountMode()
  const { accounts } = useAccountRegistry()
  const disclosedAnalyticsId = useExportAnalyticsId()
  const [loading, setLoading] = useState(false)

  /**
   * The id goes in only when the confirmed disclosure said so and it still resolves now:
   * a disclosure the user saw without the line never lets the file carry the id, and a
   * wallet that changed mode since the disclosure opened takes it out.
   */
  const exportLogs = async ({
    withAnalyticsId,
  }: ExportLogsOptions): Promise<ExportLogsOutcome> => {
    setLoading(true)
    let path: string | null
    try {
      const now = new Date()
      const analyticsId = withAnalyticsId
        ? await resolveExportAnalyticsId({ activeMode: accountMode, getModeFor })
        : null
      const header = buildLogExportHeader({
        appVersion: getReadableVersion(),
        os: Platform.OS,
        osVersion: Platform.Version,
        network: networkLabelFor(network),
        accountMode,
        analyticsId,
        selfCustodialAccountCount: accounts.filter(
          (account) => account.type === AccountType.SelfCustodial,
        ).length,
        now,
      })
      path = await exportSdkLogs(header, now)
    } finally {
      setLoading(false)
    }
    if (path === null) return ExportLogsOutcome.NoLogs

    const shared = await shareTextFile(path, {
      title: SDK_LOG_EXPORT_BASENAME,
      subject: LL.support.defaultEmailSubject({ bankName: appConfig.galoyInstance.name }),
    })
    return shared ? ExportLogsOutcome.Shared : ExportLogsOutcome.Dismissed
  }

  return { exportLogs, loading, includesAnalyticsId: disclosedAnalyticsId !== null }
}
