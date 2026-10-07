import React from "react"
import { render, waitFor } from "@testing-library/react-native"

import { MigrationGate } from "@app/screens/account-migration/to-non-custodial/migration-gate"

import { pendingDepositsQueryResult, walletOverviewQueryResult } from "../helpers"

/**
 * Integration seam the unit specs cannot reach: the gate spec mocks
 * useReusablePendingWallet wholesale and the hook specs mock each other, so nothing
 * exercises the gate's resume-or-handover decision against the REAL pending-account
 * logic. Here only storage and the unrelated gate inputs are mocked; the pending
 * record chain (usePendingMigrationAccounts → useReusablePendingWallet → gate) runs
 * for real, including the self-heal that drops a record pointing at the active account.
 */

const mockNavigate = jest.fn()
const mockNavigateToCheckpoint = jest.fn()
const mockLoadPendingProvisionedAccounts = jest.fn()
const mockClearPendingProvisionedAccount = jest.fn()
const mockReportError = jest.fn()
let mockActiveAccount: { id: string; type: string } | undefined
let mockRegistryAccounts: { id: string }[] = []
let mockHasResumableCheckpoint = false

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useIsFocused: () => true,
  /** The real pending-accounts hook loads through useFocusEffect; outside a navigation
   *  container it must run as a plain effect. */
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual("react")
    useEffect(() => callback(), [callback])
  },
}))

jest.mock("@rn-vui/themed", () => ({
  ...jest.requireActual("@rn-vui/themed"),
  useTheme: () => ({ theme: { colors: { accent: "#fb5607", warning: "#f0a202" } } }),
}))

jest.mock("@app/components/screen", () => ({
  Screen: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

/** The barrel spread keeps usePendingMigrationAccounts real; the checkpoint hook is
 *  stubbed, to "nothing resumable" unless a case says otherwise, so the decision rides on
 *  the pending chain alone. */
jest.mock("@app/screens/account-migration/hooks", () => ({
  ...jest.requireActual("@app/screens/account-migration/hooks"),
  useActiveApiKeys: () => ({
    hasActiveApiKeys: false,
    loading: false,
    isReady: true,
    hasError: false,
    refetch: jest.fn(),
  }),
  useMigrationCheckpoint: () => ({
    navigateToCheckpoint: mockNavigateToCheckpoint,
    loading: false,
    hasError: false,
    refetch: jest.fn().mockResolvedValue(undefined),
    hasResumableCheckpoint: mockHasResumableCheckpoint,
  }),
}))

const mockSendDepositSupportEmail = jest.fn()
const mockUseMigrationSupportEmail = jest.fn()
jest.mock("@app/screens/account-migration/hooks/use-migration-support-email", () => ({
  useMigrationSupportEmail: (reason: string) => {
    mockUseMigrationSupportEmail(reason)
    return {
      sendSupportEmail: mockSendDepositSupportEmail,
      cardDetails: [],
      supportDetailsText: "",
    }
  },
}))

jest.mock("@app/screens/account-migration/hooks/use-migration-lock", () => ({
  useMigrationLock: () => ({
    isLocked: true,
    loading: false,
    hasError: false,
    refetch: jest.fn().mockResolvedValue(undefined),
  }),
}))

jest.mock("@app/screens/account-migration/utils/migration-checkpoint-storage", () => ({
  ...jest.requireActual(
    "@app/screens/account-migration/utils/migration-checkpoint-storage",
  ),
  loadPendingProvisionedAccounts: (...args: readonly unknown[]) =>
    mockLoadPendingProvisionedAccounts(...args),
  clearPendingProvisionedAccount: (...args: readonly unknown[]) =>
    mockClearPendingProvisionedAccount(...args),
}))

/**
 * Mirrors the real hook: the owner id comes from the custodial `me` query, which is
 * skipped for any session that is not custodial. A flat "custodial-1" here would let the
 * gate look up a record no non-custodial session can actually reach.
 */
jest.mock("@app/screens/account-migration/hooks/use-custodial-owner-id", () => ({
  useCustodialOwnerId: () => ({
    ownerId: mockActiveAccount?.type === "custodial" ? "custodial-1" : null,
    loading: false,
  }),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({
    accounts: mockRegistryAccounts,
    activeAccount: mockActiveAccount,
    loading: false,
    reloadSelfCustodialAccounts: jest.fn().mockResolvedValue(undefined),
  }),
}))

jest.mock("@app/hooks/use-app-config", () => ({
  useAppConfig: () => ({
    appConfig: { galoyInstance: { name: "Main" } },
  }),
}))

jest.mock("@app/screens/account-migration/hooks/use-custodial-wind-down", () => ({
  useCustodialWindDown: () => null,
}))

jest.mock("@app/screens/account-migration/hooks/use-self-custodial-disabled", () => ({
  useSelfCustodialDisabled: () => false,
}))

jest.mock("@app/screens/conversion-flow/drain-conversion", () => ({
  armMigrationConversion: jest.fn(),
}))

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useWalletOverviewScreenQuery: () => walletOverviewQueryResult({ usdBalance: 0 }),
  useMigrationPendingDepositsQuery: () => pendingDepositsQueryResult(),
}))

jest.mock("@app/graphql/is-authed-context", () => ({
  ...jest.requireActual("@app/graphql/is-authed-context"),
  useIsAuthed: () => true,
}))

jest.mock("@app/hooks/use-transfer-blocked", () => ({
  useTransferBlocked: () => false,
}))

jest.mock("@app/hooks/use-dollar-balance-restricted", () => ({
  useDollarBalanceRestriction: () => ({
    isRestricted: false,
    isRegionPending: false,
    isRegionDetermined: false,
  }),
}))

jest.mock("@app/components/dollar-balance-migration-modal", () => ({
  DollarBalanceMigrationModal: () => null,
}))

jest.mock("@app/screens/account-migration/to-non-custodial/api-service-screen", () => ({
  MigrationApiServiceScreen: () => null,
}))

jest.mock(
  "@app/screens/account-migration/to-non-custodial/migration-required-screen",
  () => ({
    MigrationRequiredScreen: () => null,
  }),
)

jest.mock("@app/screens/feature-unavailable/temporarily-unavailable-screen", () => ({
  TemporarilyUnavailableScreen: () => null,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      errors: { generic: () => "generic error" },
      common: { tryAgain: () => "Try Again" },
      AccountMigration: {
        storageUnavailable: {
          outOfSpaceBody: () => "no space left",
          unreadableBody: () => "could not read your progress",
          contactSupportCta: () => "Contact support",
        },
      },
    },
  }),
}))

jest.mock("@app/components/atomic/galoy-primary-button", () => ({
  GaloyPrimaryButton: () => null,
}))

jest.mock("@app/components/atomic/galoy-icon", () => ({
  GaloyIcon: () => null,
}))

jest.mock("@app/utils/error-logging", () => ({
  ...jest.requireActual("@app/utils/error-logging"),
  reportError: (...args: readonly unknown[]) => mockReportError(...args),
}))

describe("MigrationGate pending-wallet integration", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockActiveAccount = { id: "custodial-1", type: "custodial" }
    mockRegistryAccounts = [{ id: "custodial-1" }]
    mockHasResumableCheckpoint = false
    mockLoadPendingProvisionedAccounts.mockResolvedValue({})
    mockClearPendingProvisionedAccount.mockResolvedValue(undefined)
  })

  /** A crash without a reinstall keeps the record and its wallet: the real chain must
   *  read the stored record, find the wallet in the registry, and resume — the same
   *  predicate ensureAccount will apply when the restarted flow reuses that wallet. */
  it("resumes when the stored pending record's wallet still exists on the device", async () => {
    mockLoadPendingProvisionedAccounts.mockResolvedValue({
      "custodial-1": "sc-account-1",
    })
    mockRegistryAccounts = [{ id: "custodial-1" }, { id: "sc-account-1" }]

    render(<MigrationGate />)

    await waitFor(() => expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1))
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  /**
   * A record pointing at the ACTIVE account is a completed migration whose cleanup write
   * was lost. The session is self-custodial by then, so it has no owner id to look that
   * record up under and nothing is reusable: the locked gate hands over instead of
   * "resuming" onto the account already in use.
   *
   * The record itself stays, because it is also what marks that wallet undeletable while
   * the migration may still owe it funds.
   */
  it("hands over for a record pointing at the active account, without dropping it", async () => {
    mockLoadPendingProvisionedAccounts.mockResolvedValue({
      "custodial-1": "sc-wallet-1",
    })
    mockActiveAccount = { id: "sc-wallet-1", type: "selfCustodial" }
    mockRegistryAccounts = [{ id: "custodial-1" }, { id: "sc-wallet-1" }]

    render(<MigrationGate />)

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
        reason: "locked-without-checkpoint",
        origin: "gate",
      }),
    )
    expect(mockClearPendingProvisionedAccount).not.toHaveBeenCalled()
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
  })

  /** The classifier's own seam, which every other spec fakes by injecting the kind into a
   *  mocked hook. */
  it("names a full device from the error the real hook caught", async () => {
    mockLoadPendingProvisionedAccounts.mockRejectedValue(
      new Error("database or disk is full (code 13 SQLITE_FULL)"),
    )

    const { getByText } = render(<MigrationGate />)

    await waitFor(() => expect(getByText("no space left")).toBeTruthy())
  })

  /** And the other half: a message that says nothing must not be dressed up as advice. */
  it("keeps the generic storage wording when the message says nothing", async () => {
    mockLoadPendingProvisionedAccounts.mockRejectedValue(new Error("Database Error"))

    const { getByText, queryByText } = render(<MigrationGate />)

    await waitFor(() => expect(getByText("could not read your progress")).toBeTruthy())
    expect(queryByText("no space left")).toBeNull()
  })

  /** The real hook's read failure under a checkpoint that already answered: the pending
   *  record is only the fallback, so it must not stop a resume it could not have changed. */
  it("resumes from a resumable checkpoint even when the pending-wallet read fails", async () => {
    mockHasResumableCheckpoint = true
    mockLoadPendingProvisionedAccounts.mockRejectedValue(new Error("Database Error"))

    const { queryByText } = render(<MigrationGate />)

    await waitFor(() => expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1))
    expect(mockLoadPendingProvisionedAccounts).toHaveBeenCalled()
    expect(queryByText("could not read your progress")).toBeNull()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  /** The wiped-device signature end to end: an empty store (fresh reinstall) with the
   *  lock still set must end at support, never at another provisioned orphan. */
  it("hands over when the store holds no pending record at all", async () => {
    render(<MigrationGate />)

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
        reason: "locked-without-checkpoint",
        origin: "gate",
      }),
    )
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
  })
})
