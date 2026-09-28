import React from "react"
import { render, act, fireEvent } from "@testing-library/react-native"

import { MigrationGate } from "@app/screens/account-migration/to-non-custodial/migration-gate"
import {
  MigrationSupportOrigin,
  MigrationSupportReason,
  PendingDepositCheckStatus,
} from "@app/types/migration"
import { WindDown, WindDownReason, WindDownStatus } from "@app/types/wind-down"
import { StorageFailure } from "@app/utils/storage/storage-failure"

import { walletOverviewQueryResult } from "../helpers"

const mockNavigate = jest.fn()
const mockGoBack = jest.fn()
let mockIsFocused = true
const mockUseActiveApiKeys = jest.fn()
let mockWindDown: WindDown | null = null
let mockIsMigrationLocked = false
let mockIsMigrationCommitted = false
let mockIsMigrationCompleted = false
let mockCanGoBack = true
let mockIsBlockerVisible = true
const mockToastShow = jest.fn()

jest.mock("@app/utils/toast", () => ({
  toastShow: (...args: readonly unknown[]) => mockToastShow(...args),
}))
const mockRefetchBlocker = jest.fn()
let mockLockLoading = false
let mockLockError = false
const mockRefetchLock = jest.fn()
let mockCheckpointLoading = false
let mockCheckpointError = false
let mockCheckpointStorageFailure: StorageFailure | null = null
const mockRefetchCheckpoint = jest.fn()
let mockHasResumableCheckpoint = true
const mockNavigateToCheckpoint = jest.fn()
let mockReusablePendingAccountId: string | null = null
let mockPendingWalletLoading = false
let mockPendingWalletError = false
let mockPendingWalletStorageFailure: StorageFailure | null = null
const mockRefetchPendingWallet = jest.fn()
const mockUseTransferBlocked = jest.fn()
const mockUseDollarBalanceRestricted = jest.fn()
const mockUseWalletOverviewScreenQuery = jest.fn()
/** Every query result carries a refetch that settles, unless a case overrides it: without
 *  one the gate's retry throws before its first await, never disables itself, and lets a
 *  burst of presses count as attempts no user could make. */
const mockRefetchWalletOverview = jest.fn()
const mockReportError = jest.fn()
/** The child mocks render a Pressable per action instead of returning null, so tests drive
 *  them with real fireEvent (which honours `disabled`) rather than calling captured props;
 *  the children stay mocked, so no real screen or its dependency tree is pulled in. */
const mockApiServiceScreen = jest.fn(
  (props: { onContinue: () => void; onClose?: () => void }) => {
    const { Pressable } = jest.requireActual("react-native")
    return (
      <>
        <Pressable testID="gate-api-continue" onPress={props.onContinue} />
        {props.onClose ? (
          <Pressable testID="gate-api-close" onPress={props.onClose} />
        ) : null}
      </>
    )
  },
)
const mockRequiredScreen = jest.fn(
  (_props: { mode: string; onClose?: () => void; isExitBlocked?: boolean }) => null,
)
const mockDollarBalanceModal = jest.fn(
  (props: {
    isVisible: boolean
    toggleModal: () => void
    onTransfer?: () => void
    showCloseIconButton?: boolean
  }) => {
    const { Pressable } = jest.requireActual("react-native")
    return (
      <>
        <Pressable testID="gate-modal-dismiss" onPress={props.toggleModal} />
        {props.onTransfer ? (
          <Pressable testID="gate-modal-transfer" onPress={props.onTransfer} />
        ) : null}
      </>
    )
  },
)
const mockPendingDepositModal = jest.fn(
  (props: {
    isVisible: boolean
    onAcknowledge: () => void
    showCloseIconButton?: boolean
  }) => {
    const { Pressable } = jest.requireActual("react-native")
    return <Pressable testID="gate-pending-deposit-ok" onPress={props.onAcknowledge} />
  },
)
const mockUseCustodialPendingDeposits = jest.fn()
const mockUnavailableScreen = jest.fn(() => null)
/** Keeps the testID the gate hands it, so the specs find the button by the id the screen
 *  actually ships rather than one the mock invents. */
const mockSecondaryButton = jest.fn(
  (props: { title: string; onPress: () => void; testID?: string }) => {
    const { Pressable, Text } = jest.requireActual("react-native")
    return (
      <Pressable testID={props.testID} onPress={props.onPress}>
        <Text>{props.title}</Text>
      </Pressable>
    )
  },
)

const mockPrimaryButton = jest.fn(
  (props: { title: string; onPress: () => void; disabled?: boolean }) => {
    const { Pressable, Text } = jest.requireActual("react-native")
    return (
      <Pressable
        testID="gate-retry-button"
        onPress={props.onPress}
        disabled={props.disabled}
        accessibilityState={{ disabled: Boolean(props.disabled) }}
      >
        <Text>{props.title}</Text>
      </Pressable>
    )
  },
)
let mockSelfCustodialDisabled = false

/** The api-keys hook now reports readiness and errors, not just loading; tests override
 *  only the fields they care about on top of a settled, no-keys default. */
const apiKeysState = (overrides: Record<string, unknown> = {}) => ({
  hasActiveApiKeys: false,
  loading: false,
  isReady: true,
  hasError: false,
  refetch: jest.fn().mockResolvedValue(undefined),
  ...overrides,
})

/** A settled check with nothing pending, which cases override field by field. */
const pendingDepositsState = (overrides: Record<string, unknown> = {}) => ({
  hasPendingDeposit: false,
  loading: false,
  isReady: true,
  hasError: false,
  check: jest.fn().mockResolvedValue({ status: PendingDepositCheckStatus.Clear }),
  recheck: jest.fn().mockResolvedValue({ status: PendingDepositCheckStatus.Clear }),
  isRecheckRunning: false,
  isStillPending: false,
  ...overrides,
})

/** Only the status drives the intro mode, so the display fields stay fixed across cases. */
const windDownWith = (status: WindDownStatus): WindDown => ({
  status,
  reason: WindDownReason.Region,
  receiveDisabledAt: 0,
  finalDeadline: 0,
  gateArmsAt: 0,
  timezone: "Europe/Paris",
})

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
    canGoBack: () => mockCanGoBack,
  }),
  useIsFocused: () => mockIsFocused,
}))

jest.mock("@rn-vui/themed", () => ({
  ...jest.requireActual("@rn-vui/themed"),
  useTheme: () => ({ theme: { colors: { accent: "#fb5607", warning: "#f0a202" } } }),
}))

jest.mock("@app/components/screen", () => ({
  Screen: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock("@app/screens/account-migration/hooks", () => ({
  ...jest.requireActual("@app/screens/account-migration/hooks"),
  useActiveApiKeys: () => mockUseActiveApiKeys(),
  useMigrationCheckpoint: () => ({
    navigateToCheckpoint: mockNavigateToCheckpoint,
    loading: mockCheckpointLoading,
    hasError: mockCheckpointError,
    storageFailure: mockCheckpointStorageFailure,
    refetch: mockRefetchCheckpoint,
    hasResumableCheckpoint: mockHasResumableCheckpoint,
  }),
}))

jest.mock("@app/screens/account-migration/hooks/use-reusable-pending-wallet", () => ({
  useReusablePendingWallet: () => ({
    reusablePendingAccountId: mockReusablePendingAccountId,
    loading: mockPendingWalletLoading,
    hasError: mockPendingWalletError,
    storageFailure: mockPendingWalletStorageFailure,
    refetch: mockRefetchPendingWallet,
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

jest.mock("@app/screens/account-migration/hooks/use-custodial-pending-deposits", () => ({
  useCustodialPendingDeposits: (options: { skip?: boolean }) =>
    mockUseCustodialPendingDeposits(options),
}))

jest.mock("@app/screens/account-migration/pending-deposit-modal", () => ({
  PendingDepositModal: (props: {
    isVisible: boolean
    onAcknowledge: () => void
    showCloseIconButton?: boolean
  }) => mockPendingDepositModal(props),
}))

jest.mock("@app/screens/account-migration/hooks/use-custodial-wind-down", () => ({
  useCustodialWindDown: () => mockWindDown,
}))

jest.mock("@app/screens/account-migration/hooks/use-migration-lock", () => ({
  useMigrationLock: () => ({
    isLocked: mockIsMigrationLocked,
    isCommitted: mockIsMigrationCommitted,
    isCompleted: mockIsMigrationCompleted,
    loading: mockLockLoading,
    hasError: mockLockError,
    refetch: mockRefetchLock,
  }),
}))

jest.mock("@app/screens/account-migration/hooks/use-migration-blocker", () => ({
  useMigrationBlocker: () => ({
    isVisible: mockIsBlockerVisible,
    refetch: mockRefetchBlocker,
  }),
}))

jest.mock("@app/hooks/use-transfer-blocked", () => ({
  useTransferBlocked: () => mockUseTransferBlocked(),
  useTransferGated: () => mockUseTransferBlocked(),
}))

jest.mock("@app/hooks/use-dollar-balance-restricted", () => ({
  useDollarBalanceGated: () => mockUseDollarBalanceRestricted(),
  useDollarBalanceGate: () => ({
    isGated: mockUseDollarBalanceRestricted(),
    isRegionPending: false,
  }),
}))

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useWalletOverviewScreenQuery: () => ({
    refetch: mockRefetchWalletOverview,
    ...mockUseWalletOverviewScreenQuery(),
  }),
}))

jest.mock("@app/graphql/is-authed-context", () => ({
  ...jest.requireActual("@app/graphql/is-authed-context"),
  useIsAuthed: () => true,
}))

jest.mock("@app/components/dollar-balance-migration-modal", () => ({
  DollarBalanceMigrationModal: (props: {
    isVisible: boolean
    toggleModal: () => void
    onTransfer?: () => void
  }) => mockDollarBalanceModal(props),
}))

const mockArmMigrationConversion = jest.fn()
jest.mock("@app/screens/conversion-flow/drain-conversion", () => ({
  armMigrationConversion: () => mockArmMigrationConversion(),
}))

jest.mock("@app/screens/account-migration/to-non-custodial/api-service-screen", () => ({
  MigrationApiServiceScreen: (props: { onContinue: () => void; onClose?: () => void }) =>
    mockApiServiceScreen(props),
}))

jest.mock(
  "@app/screens/account-migration/to-non-custodial/migration-required-screen",
  () => ({
    MigrationRequiredScreen: (props: {
      mode: string
      onClose?: () => void
      isExitBlocked?: boolean
    }) => mockRequiredScreen(props),
  }),
)

jest.mock("@app/screens/account-migration/hooks/use-self-custodial-disabled", () => ({
  useSelfCustodialDisabled: () => mockSelfCustodialDisabled,
}))

jest.mock("@app/screens/feature-unavailable/temporarily-unavailable-screen", () => ({
  TemporarilyUnavailableScreen: () => mockUnavailableScreen(),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      errors: { generic: () => "generic error" },
      common: { tryAgain: () => "Try Again" },
      AccountMigration: {
        storageUnavailable: {
          unreadableBody: () => "could not read your progress",
          outOfSpaceBody: () => "no space left",
          contactSupportCta: () => "Contact support",
        },
      },
    },
  }),
}))

jest.mock("@app/components/atomic/galoy-primary-button", () => ({
  GaloyPrimaryButton: (props: { title: string; onPress: () => void }) =>
    mockPrimaryButton(props),
}))

jest.mock("@app/components/atomic/galoy-secondary-button", () => ({
  GaloySecondaryButton: (props: { title: string; onPress: () => void }) =>
    mockSecondaryButton(props),
}))

jest.mock("@app/components/atomic/galoy-icon", () => ({
  GaloyIcon: () => null,
}))

jest.mock("@app/utils/error-logging", () => ({
  ...jest.requireActual("@app/utils/error-logging"),
  reportError: (operation: string, err: unknown, options?: unknown) =>
    options === undefined
      ? mockReportError(operation, err)
      : mockReportError(operation, err, options),
}))

const resetGateMocks = (): void => {
  jest.clearAllMocks()
  mockIsFocused = true
  mockWindDown = null
  mockSelfCustodialDisabled = false
  mockIsMigrationLocked = false
  mockIsMigrationCommitted = false
  mockIsMigrationCompleted = false
  mockCanGoBack = true
  mockIsBlockerVisible = true
  mockRefetchBlocker.mockResolvedValue(undefined)
  mockLockLoading = false
  mockLockError = false
  mockCheckpointLoading = false
  mockCheckpointError = false
  mockCheckpointStorageFailure = null
  mockPendingWalletStorageFailure = null
  mockHasResumableCheckpoint = true
  mockReusablePendingAccountId = null
  mockPendingWalletLoading = false
  mockPendingWalletError = false
  mockUseActiveApiKeys.mockReturnValue(apiKeysState())
  mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState())
  mockRefetchWalletOverview.mockResolvedValue(undefined)
  mockRefetchLock.mockResolvedValue(undefined)
  mockRefetchCheckpoint.mockResolvedValue(undefined)
  mockRefetchPendingWallet.mockResolvedValue(undefined)
  mockUseTransferBlocked.mockReturnValue(false)
  mockUseDollarBalanceRestricted.mockReturnValue(false)
  mockUseWalletOverviewScreenQuery.mockReturnValue(
    walletOverviewQueryResult({ usdBalance: 0 }),
  )
}

describe("MigrationGate", () => {
  beforeEach(resetGateMocks)

  it("shows the temporarily-unavailable screen while the kill-switch is on, whatever the entry", () => {
    mockSelfCustodialDisabled = true
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockUnavailableScreen).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockApiServiceScreen).not.toHaveBeenCalled()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
  })

  it("holds a loading screen while the API-key check loads", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ loading: true, isReady: false }))

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
    expect(mockApiServiceScreen).not.toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  it("holds a loading screen while the wallet balances load", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue({ loading: true, data: undefined })

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  it("waits instead of assuming zero when the wallet balance is not yet available", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue({ loading: false, data: undefined })

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
  })

  it("shows a retry instead of waving the user in when the API-keys query fails", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasError: true, isReady: false }))

    render(<MigrationGate />)

    expect(mockPrimaryButton).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockApiServiceScreen).not.toHaveBeenCalled()
  })

  it("shows a retry instead of assuming zero when the balance query fails", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      loading: false,
      error: new Error("network"),
      data: undefined,
      refetch: jest.fn(),
    })

    render(<MigrationGate />)

    expect(mockPrimaryButton).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
  })

  it("refetches both queries when the retry button is pressed", async () => {
    const refetchApiKeys = jest.fn().mockResolvedValue(undefined)
    const refetchBalances = jest.fn().mockResolvedValue(undefined)
    mockUseActiveApiKeys.mockReturnValue(
      apiKeysState({ hasError: true, isReady: false, refetch: refetchApiKeys }),
    )
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      loading: false,
      error: new Error("network"),
      data: undefined,
      refetch: refetchBalances,
    })

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(refetchApiKeys).toHaveBeenCalledTimes(1)
    expect(refetchBalances).toHaveBeenCalledTimes(1)
  })

  it("disables the retry button while a retry is in flight, re-enabling it after", async () => {
    let resolveRetry: () => void = () => {}
    const refetchApiKeys = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRetry = resolve
        }),
    )
    mockUseActiveApiKeys.mockReturnValue(
      apiKeysState({ hasError: true, isReady: false, refetch: refetchApiKeys }),
    )
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      loading: false,
      error: new Error("network"),
      data: undefined,
      refetch: jest.fn().mockResolvedValue(undefined),
    })

    const { getByTestId } = render(<MigrationGate />)
    expect(mockPrimaryButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: false }),
    )

    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})
    expect(mockPrimaryButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: true }),
    )

    await act(async () => {
      resolveRetry()
    })
    expect(mockPrimaryButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: false }),
    )
  })

  /** A retry whose own refetch rejects must not fail silently: the rejection is reported
   *  and the button re-enables so the user can try again rather than being stuck on a
   *  spinner. */
  it("reports a retry whose refetch rejects and re-enables the button", async () => {
    const refetchApiKeys = jest.fn().mockRejectedValue(new Error("still offline"))
    mockUseActiveApiKeys.mockReturnValue(
      apiKeysState({ hasError: true, isReady: false, refetch: refetchApiKeys }),
    )
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      loading: false,
      error: new Error("network"),
      data: undefined,
      refetch: jest.fn().mockResolvedValue(undefined),
    })

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(mockReportError).toHaveBeenCalledWith(
      "Migration gate retry",
      expect.objectContaining({ message: "still offline" }),
    )
    expect(mockPrimaryButton).toHaveBeenLastCalledWith(
      expect.objectContaining({ disabled: false }),
    )
  })

  it("refetches balances when the gate regains focus after the dollar transfer", () => {
    const refetchBalances = jest.fn().mockResolvedValue(undefined)
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      ...walletOverviewQueryResult({ usdBalance: 20 }),
      refetch: refetchBalances,
    })

    const { rerender } = render(<MigrationGate />)
    expect(refetchBalances).not.toHaveBeenCalled()

    mockIsFocused = false
    rerender(<MigrationGate />)
    mockIsFocused = true
    rerender(<MigrationGate />)

    expect(refetchBalances).toHaveBeenCalledTimes(1)
  })

  it("blocks entry with the dollar-balance modal when the custodial Dollar Balance is above zero", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockDollarBalanceModal).toHaveBeenCalled()
    expect(mockApiServiceScreen).not.toHaveBeenCalled()
  })

  it("keeps the required screen behind the dollar-balance modal instead of a blank background", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockDollarBalanceModal).toHaveBeenCalled()
    expect(mockRequiredScreen).toHaveBeenCalled()
  })

  it("shows the dollar-balance modal only while the gate has focus", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].isVisible).toBe(true)
  })

  it("hides the dollar-balance modal while a pushed screen has focus", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockIsFocused = false

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].isVisible).toBe(false)
  })

  it("arms the migration flag and opens the convert flow from the transfer action", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    const { getByTestId } = render(<MigrationGate />)

    fireEvent.press(getByTestId("gate-modal-transfer"))

    expect(mockArmMigrationConversion).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith("conversionDetails")
  })

  /** Restricted regions used to get a dead-end Close; now every affected user converts from
   *  here, since the convert screen waives its region bounce for a migration step. */
  it("still offers the conversion in a region that blocks or restricts the transfer", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockUseTransferBlocked.mockReturnValue(true)
    mockUseDollarBalanceRestricted.mockReturnValue(true)

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].onTransfer).toBeDefined()
  })

  it("exits the flow when the dollar-balance modal is dismissed", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    const { getByTestId } = render(<MigrationGate />)

    fireEvent.press(getByTestId("gate-modal-dismiss"))

    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  /** The backend rejects a migration whose USD wallet holds anything and never converts
   *  it, so letting the armed gate through would only move the refusal to a screen the
   *  user cannot leave. Every phase blocks on the same precondition. */
  it("blocks on the dollar balance after the gate arms too", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockDollarBalanceModal).toHaveBeenCalled()
  })

  /** The armed gate has no way back, so the modal drops its close: Transfer is the only
   *  action, matching the non-dismissible gate behind it. */
  it("hides the modal close icon once the gate is armed", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].showCloseIconButton).toBe(false)
  })

  /** A locked migration is as final as the armed gate, so its modal drops the close too. */
  it("hides the modal close icon while the migration is locked", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockIsMigrationLocked = true

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].showCloseIconButton).toBe(false)
  })

  /** The voluntary flow, reached from Settings, can still be left, so the close stays. */
  it("keeps the modal close icon in the voluntary flow", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockDollarBalanceModal.mock.calls[0][0].showCloseIconButton).toBe(true)
  })

  /** The intro exists to convince someone who has not started. The server already
   *  recorded this account as migrating, so it resumes instead of re-pitching. */
  it("resumes a locked migration at its checkpoint instead of showing the intro", () => {
    mockIsMigrationLocked = true

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  /** The gate must not decide before it knows: rendering the intro while the lock is
   *  still in flight is what flashed the pitch at a user about to be resumed. */
  it("holds a loading screen while the lock is still in flight", () => {
    mockLockLoading = true

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  /** A failed lock read must block with a retry, not read as unlocked and re-pitch the intro
   *  to a user the server has already locked into the migration. */
  it("shows a retry instead of the intro when the lock read fails", () => {
    mockLockError = true

    render(<MigrationGate />)

    expect(mockPrimaryButton).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  it("refetches the lock too when the retry button is pressed", async () => {
    const refetchApiKeys = jest.fn().mockResolvedValue(undefined)
    const refetchBalances = jest.fn().mockResolvedValue(undefined)
    mockLockError = true
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ refetch: refetchApiKeys }))
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      ...walletOverviewQueryResult({ usdBalance: 0 }),
      refetch: refetchBalances,
    })

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(mockRefetchLock).toHaveBeenCalledTimes(1)
  })

  it("waits for the checkpoint to load before resuming a locked migration", () => {
    mockIsMigrationLocked = true
    mockCheckpointLoading = true

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
  })

  /**
   * The preconditions still outrank the resume: a Dollar Balance that arrived mid-flow
   * has to be emptied whatever the phase, or the commit is refused. The intro shows
   * behind the modal, in the wind-down's own mode, with no way out.
   */
  it("empties the dollars before resuming, even for a locked migration", () => {
    mockIsMigrationLocked = true
    mockWindDown = windDownWith(WindDownStatus.PreCutoff)
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockDollarBalanceModal).toHaveBeenCalled()
    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "forcedPreDeadline", isExitBlocked: true }),
    )
  })

  /** A locked account with nothing to resume and no wallet to reuse would restart at the
   *  explainer and provision a fresh orphan every crash-reinstall cycle (#4070); only
   *  support can release the server-side lock, so the gate hands over instead. */
  it("hands a locked migration with nothing to resume over to support", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false

    render(<MigrationGate />)

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
      reason: "locked-without-checkpoint",
      origin: "gate",
    })
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  it("records the lockout once when handing over to support", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false

    render(<MigrationGate />)

    expect(mockReportError).toHaveBeenCalledTimes(1)
    expect(mockReportError).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Error),
      expect.objectContaining({
        dedupKey: "migration-locked-without-checkpoint",
        alwaysRecord: true,
      }),
    )
  })

  /** A crash or 48h checkpoint expiry without a reinstall keeps the pending record and its
   *  wallet: the restart at the explainer reuses that wallet, so no handover is needed. */
  it("restarts a locked migration normally when a provisioned wallet is still reusable", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false
    mockReusablePendingAccountId = "sc-account-1"

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("waits for the pending-wallet read before deciding between resume and handover", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false
    mockPendingWalletLoading = true

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it("hands over to support only once per mount", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false

    const { rerender } = render(<MigrationGate />)
    rerender(<MigrationGate />)

    expect(mockNavigate).toHaveBeenCalledTimes(1)
  })

  /** A failed checkpoint read is indistinguishable from a wiped device by its data alone,
   *  and reading it as one would hand a resumable user to terminal support; the gate
   *  blocks with a retry instead, the same treatment its network reads get. */
  it("shows a retry instead of handing over when the checkpoint read fails while locked", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false
    mockCheckpointError = true

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("gate-retry-button")).toBeTruthy()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockReportError).not.toHaveBeenCalled()
  })

  it("shows a retry instead of handing over when the pending-wallet read fails while locked", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false
    mockPendingWalletError = true

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("gate-retry-button")).toBeTruthy()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
  })

  /** A checkpoint that answered with somewhere to resume decides the route alone: the
   *  pending wallet is only the fallback for a checkpoint that is gone, so a failed read of
   *  it must not hold this user on a retry, or hand them to support after three. */
  it("resumes from a good checkpoint when only the pending-wallet read fails", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = true
    mockPendingWalletError = true

    const { queryByTestId } = render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
    expect(queryByTestId("gate-retry-button")).toBeNull()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  /** Until the checkpoint has answered, nobody knows yet whether the pending read matters,
   *  so the gate waits on its spinner rather than flashing the error screen first. */
  it("waits for the checkpoint before letting a failed pending-wallet read block", () => {
    mockIsMigrationLocked = true
    mockCheckpointLoading = true
    mockHasResumableCheckpoint = false
    mockPendingWalletError = true

    const { getByTestId, queryByTestId, rerender } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(queryByTestId("gate-retry-button")).toBeNull()

    mockCheckpointLoading = false
    mockHasResumableCheckpoint = true
    rerender(<MigrationGate />)

    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
    expect(queryByTestId("gate-retry-button")).toBeNull()
  })

  /** The checkpoint's own failure still blocks whatever it last held: a refetch that fails
   *  after an earlier good read leaves the old record in state, and that is no answer. */
  it("still blocks on a failed checkpoint read even with a resumable record in state", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = true
    mockCheckpointError = true

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("gate-retry-button")).toBeTruthy()
    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
  })

  /** The once-per-mount claim must not be spent while the reads are in error: a retry that
   *  then succeeds still owes the user its resume-or-handover decision. */
  it("still decides after a retry recovers from a failed checkpoint read", () => {
    mockIsMigrationLocked = true
    mockHasResumableCheckpoint = false
    mockCheckpointError = true

    const { rerender } = render(<MigrationGate />)
    expect(mockNavigate).not.toHaveBeenCalled()

    mockCheckpointError = false
    rerender(<MigrationGate />)

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
      reason: "locked-without-checkpoint",
      origin: "gate",
    })
  })

  it("refetches the local reads too when the retry button is pressed", async () => {
    mockIsMigrationLocked = true
    mockCheckpointError = true

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(mockRefetchCheckpoint).toHaveBeenCalledTimes(1)
    expect(mockRefetchPendingWallet).toHaveBeenCalledTimes(1)
    /** The anchor that keeps this fixture honest: a retry that threw instead of fetching
     *  would report here and still leave the counts above looking plausible. */
    expect(mockReportError).not.toHaveBeenCalled()
  })

  /** The local reads only feed the locked resume-or-handover decision, so their failure
   *  must not block an unlocked entry the way a failed lock or balance read does. */
  it("ignores a failed checkpoint read when nothing is locked", () => {
    mockCheckpointError = true
    mockPendingWalletError = true

    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalled()
    expect(mockPrimaryButton).not.toHaveBeenCalled()
  })

  it("does not resume an account the server has not locked", () => {
    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockRequiredScreen).toHaveBeenCalled()
  })

  it("leaves the way out open when nothing is locked or gated", () => {
    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ isExitBlocked: false }),
    )
  })

  it("keeps the API-service warning unclosable for a locked migration", () => {
    mockIsMigrationLocked = true
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))

    render(<MigrationGate />)

    expect(mockApiServiceScreen).toHaveBeenCalledWith(
      expect.objectContaining({ onClose: undefined }),
    )
  })

  it("shows the API-service warning when there are active API keys", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))

    render(<MigrationGate />)

    expect(mockApiServiceScreen).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
  })

  it("warns about the API keys before the dollar-balance check", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))

    render(<MigrationGate />)

    expect(mockApiServiceScreen).toHaveBeenCalled()
    expect(mockDollarBalanceModal).not.toHaveBeenCalled()
  })

  it("shows the required screen directly when there are no active API keys", () => {
    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalled()
    expect(mockApiServiceScreen).not.toHaveBeenCalled()
  })

  it("closes the API-service warning through goBack on the voluntary route", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))

    const { getByTestId } = render(<MigrationGate />)

    fireEvent.press(getByTestId("gate-api-close"))

    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  it("keeps the API-service warning unclosable after the gate arms", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockApiServiceScreen.mock.calls[0][0].onClose).toBeUndefined()
  })

  it("moves on to the required screen once the API warning is acknowledged", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))

    const { getByTestId } = render(<MigrationGate />)

    fireEvent.press(getByTestId("gate-api-continue"))

    expect(mockRequiredScreen).toHaveBeenCalled()
  })

  it("uses the voluntary mode for an unaffected account with no wind-down", () => {
    mockWindDown = null

    render(<MigrationGate />)

    expect(mockRequiredScreen.mock.calls[0][0].mode).toBe("voluntary")
  })

  it("uses the gate mode once the account is closed", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockRequiredScreen.mock.calls[0][0].mode).toBe("gate")
  })

  it("uses the forced pre-deadline mode while the account is still before the cutoff", () => {
    mockWindDown = windDownWith(WindDownStatus.PreCutoff)

    render(<MigrationGate />)

    expect(mockRequiredScreen.mock.calls[0][0].mode).toBe("forcedPreDeadline")
  })

  it("keeps the forced pre-deadline mode once receiving is disabled but before closure", () => {
    mockWindDown = windDownWith(WindDownStatus.ReceiveDisabled)

    render(<MigrationGate />)

    expect(mockRequiredScreen.mock.calls[0][0].mode).toBe("forcedPreDeadline")
  })
})

describe("MigrationGate, with a deposit still confirming", () => {
  beforeEach(resetGateMocks)

  it("holds a loading screen while the pending-deposit check loads", () => {
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ loading: true, isReady: false }),
    )

    const { getByTestId } = render(<MigrationGate />)

    expect(getByTestId("migration-gate-loading")).toBeTruthy()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockPendingDepositModal).not.toHaveBeenCalled()
  })

  it("shows a retry instead of the intro when the pending-deposit check fails", () => {
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasError: true, isReady: false }),
    )

    render(<MigrationGate />)

    expect(mockPrimaryButton).toHaveBeenCalled()
    expect(mockRequiredScreen).not.toHaveBeenCalled()
    expect(mockPendingDepositModal).not.toHaveBeenCalled()
  })

  it("asks for the pending deposits again from that retry", async () => {
    const check = jest.fn().mockResolvedValue({ status: PendingDepositCheckStatus.Clear })
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({
        hasError: true,
        isReady: false,
        check,
      }),
    )

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(check).toHaveBeenCalledTimes(1)
  })

  it("blocks entry with the pending-deposit modal over the intro", () => {
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "voluntary", isExitBlocked: false }),
    )
    expect(mockPendingDepositModal).toHaveBeenCalledWith(
      expect.objectContaining({ isVisible: true, showCloseIconButton: true }),
    )
  })

  it("warns about the API keys before the pending deposit", () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasActiveApiKeys: true }))
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockApiServiceScreen).toHaveBeenCalled()
    expect(mockPendingDepositModal).not.toHaveBeenCalled()
  })

  it("asks for the dollar balance to be emptied before the pending deposit", () => {
    mockUseWalletOverviewScreenQuery.mockReturnValue(
      walletOverviewQueryResult({ usdBalance: 20 }),
    )
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockDollarBalanceModal).toHaveBeenCalled()
    expect(mockPendingDepositModal).not.toHaveBeenCalled()
  })

  it("leaves the flow from OK where the user can still leave", () => {
    const check = jest.fn().mockResolvedValue({ status: PendingDepositCheckStatus.Clear })
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, check }),
    )

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-pending-deposit-ok"))

    expect(mockGoBack).toHaveBeenCalledTimes(1)
    expect(check).not.toHaveBeenCalled()
    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ onContactSupport: undefined }),
    )
  })

  it("offers support from the modal where the user cannot leave", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ onContactSupport: mockSendDepositSupportEmail }),
    )
    expect(mockUseMigrationSupportEmail).toHaveBeenCalledWith(
      MigrationSupportReason.DepositPending,
    )
  })

  it("checks again from OK once the gate is armed, and lets the user through once it lands", async () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    const recheck = jest
      .fn()
      .mockResolvedValue({ status: PendingDepositCheckStatus.Clear })
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, recheck }),
    )

    const { getByTestId, rerender } = render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ showCloseIconButton: false }),
    )

    fireEvent.press(getByTestId("gate-pending-deposit-ok"))
    await act(async () => {})

    expect(recheck).toHaveBeenCalledTimes(1)
    expect(mockGoBack).not.toHaveBeenCalled()

    mockPendingDepositModal.mockClear()
    mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState())
    rerender(<MigrationGate />)

    expect(mockPendingDepositModal).not.toHaveBeenCalled()
    expect(mockRequiredScreen).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "gate", isExitBlocked: true }),
    )
  })

  it("stays on the modal when checking again from OK fails", async () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    const recheck = jest.fn().mockResolvedValue({
      status: PendingDepositCheckStatus.Unknown,
      error: new Error("network"),
    })
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, recheck }),
    )

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-pending-deposit-ok"))
    await act(async () => {})

    expect(recheck).toHaveBeenCalledTimes(1)
    expect(getByTestId("gate-pending-deposit-ok")).toBeTruthy()
  })

  it("holds a locked migration on the modal instead of resuming it", () => {
    mockIsMigrationLocked = true
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockNavigateToCheckpoint).not.toHaveBeenCalled()
    expect(mockPendingDepositModal).toHaveBeenCalledWith(
      expect.objectContaining({ showCloseIconButton: false }),
    )
    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ isExitBlocked: true }),
    )
  })

  it("shows the check running on the modal instead of the loading screen", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, isRecheckRunning: true }),
    )

    const { queryByTestId } = render(<MigrationGate />)

    expect(queryByTestId("migration-gate-loading")).toBeNull()
    expect(mockPendingDepositModal).toHaveBeenCalledWith(
      expect.objectContaining({ isChecking: true }),
    )
  })

  it("checks the deposits again when the gate regains focus after the dollar transfer", () => {
    const check = jest.fn().mockResolvedValue({ status: PendingDepositCheckStatus.Clear })
    mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState({ check }))

    const { rerender } = render(<MigrationGate />)
    mockIsFocused = false
    rerender(<MigrationGate />)

    expect(check).not.toHaveBeenCalled()

    mockIsFocused = true
    rerender(<MigrationGate />)

    expect(check).toHaveBeenCalledTimes(1)
  })

  describe("asking for the deposits only where the answer is used", () => {
    /** The lock is read fresh on every mount, so asking alongside it would spend a request
     *  on every resume of a committed migration, which ignores the answer. */
    it("waits for the lock before asking", () => {
      mockLockLoading = true

      render(<MigrationGate />)

      expect(mockUseCustodialPendingDeposits).toHaveBeenLastCalledWith({ skip: true })
    })

    it("never asks for a committed migration", () => {
      mockIsMigrationLocked = true
      mockIsMigrationCommitted = true

      render(<MigrationGate />)

      expect(mockUseCustodialPendingDeposits).toHaveBeenLastCalledWith({ skip: true })
    })

    it("asks once the lock says nothing has been committed", () => {
      render(<MigrationGate />)

      expect(mockUseCustodialPendingDeposits).toHaveBeenLastCalledWith({ skip: false })
    })

    /** A refetch runs even on a skipped query, so the focus check has to hold back too. */
    it("does not ask again on focus for a committed migration", () => {
      mockIsMigrationLocked = true
      mockIsMigrationCommitted = true
      const check = jest
        .fn()
        .mockResolvedValue({ status: PendingDepositCheckStatus.Clear })
      mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState({ check }))

      const { rerender } = render(<MigrationGate />)
      mockIsFocused = false
      rerender(<MigrationGate />)
      mockIsFocused = true
      rerender(<MigrationGate />)

      expect(check).not.toHaveBeenCalled()
    })
  })

  it("resumes a committed migration past a pending deposit, since the balance has left", () => {
    mockIsMigrationLocked = true
    mockIsMigrationCommitted = true
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).not.toHaveBeenCalled()
    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
  })

  it("resumes a committed migration without waiting on, or failing with, the deposit check", () => {
    mockIsMigrationLocked = true
    mockIsMigrationCommitted = true
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasError: true, isReady: false }),
    )

    const { queryByTestId } = render(<MigrationGate />)

    expect(queryByTestId("gate-retry-button")).toBeNull()
    expect(mockNavigateToCheckpoint).toHaveBeenCalledTimes(1)
  })

  /** The check it ignores stays out of its retry too, so that check failing can neither
   *  fail the retry nor send a report for a read that does not apply. */
  it("leaves the deposit check out of a committed migration's retry", async () => {
    mockIsMigrationLocked = true
    mockIsMigrationCommitted = true
    const refetchApiKeys = jest.fn().mockResolvedValue(undefined)
    const check = jest.fn().mockResolvedValue({
      status: PendingDepositCheckStatus.Unknown,
      error: new Error("network"),
    })
    mockUseActiveApiKeys.mockReturnValue(
      apiKeysState({ hasError: true, isReady: false, refetch: refetchApiKeys }),
    )
    mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState({ check }))

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(refetchApiKeys).toHaveBeenCalledTimes(1)
    expect(check).not.toHaveBeenCalled()
  })

  describe("a deposit check run by the retry", () => {
    const retryWithCheck = async (check: jest.Mock) => {
      mockUseActiveApiKeys.mockReturnValue(
        apiKeysState({
          hasError: true,
          isReady: false,
          refetch: jest.fn().mockResolvedValue(undefined),
        }),
      )
      mockUseCustodialPendingDeposits.mockReturnValue(pendingDepositsState({ check }))

      const { getByTestId } = render(<MigrationGate />)
      fireEvent.press(getByTestId("gate-retry-button"))
      await act(async () => {})
    }

    it("reports a request that failed with the error it raised", async () => {
      await retryWithCheck(
        jest.fn().mockResolvedValue({
          status: PendingDepositCheckStatus.Unknown,
          error: new Error("network"),
        }),
      )

      expect(mockReportError).toHaveBeenCalledWith(
        "Migration gate retry",
        expect.objectContaining({ message: "network" }),
      )
    })

    it("reports nothing for one that answered without the list", async () => {
      await retryWithCheck(
        jest
          .fn()
          .mockResolvedValue({ status: PendingDepositCheckStatus.Unknown, error: null }),
      )

      const retryReports = mockReportError.mock.calls.filter(
        ([operation]) => operation === "Migration gate retry",
      )
      expect(retryReports).toHaveLength(0)
    })
  })

  it("keeps the spinner off on the armed gate until the user checks again", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, loading: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ isChecking: false }),
    )
  })

  it("says the deposit is still confirming once the check OK started finds it pending", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, isStillPending: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ isStillPending: true }),
    )
  })

  it("leaves the still confirming line out until the check OK started finds the deposit pending", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ isStillPending: false }),
    )
  })

  it("leaves the still confirming line out where OK only leaves", () => {
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, isStillPending: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ isStillPending: false }),
    )
  })

  it("keeps the OK spinner off where OK only leaves", () => {
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true, isRecheckRunning: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenCalledWith(
      expect.objectContaining({ isChecking: false }),
    )
  })

  it("hides the pending-deposit modal while a pushed screen has focus", () => {
    mockIsFocused = false
    mockUseCustodialPendingDeposits.mockReturnValue(
      pendingDepositsState({ hasPendingDeposit: true }),
    )

    render(<MigrationGate />)

    expect(mockPendingDepositModal).toHaveBeenCalledWith(
      expect.objectContaining({ isVisible: false }),
    )
  })
})

describe("MigrationGate, with an unreadable device store", () => {
  beforeEach(resetGateMocks)

  /** The gate reaches its error screen for a locked account whose local reads failed. */
  const arriveAtStorageError = (): void => {
    mockIsMigrationLocked = true
    mockCheckpointError = true
  }

  /** Each press settles before the next, the way a user spends the budget: the button
   *  disables itself while a retry is in flight, so a burst of taps is one attempt. */
  const pressRetry = async (
    getByTestId: (id: string) => unknown,
    times: number,
  ): Promise<void> => {
    for (let attempt = 0; attempt < times; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- each retry must settle before the next
      await act(async () => {
        fireEvent.press(getByTestId("gate-retry-button") as never)
      })
    }
  }

  it("says the device is full when the failure was about space", () => {
    arriveAtStorageError()
    mockCheckpointStorageFailure = StorageFailure.OutOfSpace

    const { getByText } = render(<MigrationGate />)

    expect(getByText("no space left")).toBeTruthy()
  })

  it("reads the failure off the pending-wallet source too", () => {
    arriveAtStorageError()
    mockPendingWalletError = true
    mockPendingWalletStorageFailure = StorageFailure.OutOfSpace

    const { getByText } = render(<MigrationGate />)

    expect(getByText("no space left")).toBeTruthy()
  })

  it("says the device could not be read when the message could not say why", () => {
    arriveAtStorageError()
    mockCheckpointStorageFailure = StorageFailure.Unknown

    const { getByText, queryByText } = render(<MigrationGate />)

    expect(getByText("could not read your progress")).toBeTruthy()
    expect(queryByText("no space left")).toBeNull()
  })

  it("keeps the generic wording for a failure that was not the device's", () => {
    mockIsMigrationLocked = true
    mockLockError = true

    const { getByText, queryByText } = render(<MigrationGate />)

    expect(getByText("generic error")).toBeTruthy()
    expect(queryByText("could not read your progress")).toBeNull()
  })

  it("offers only the retry while retrying is still worth a try", async () => {
    arriveAtStorageError()

    const { getByTestId, queryByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 2)

    expect(mockRefetchCheckpoint).toHaveBeenCalledTimes(2)
    expect(queryByTestId("migration-gate-storage-support")).toBeNull()
  })

  it("offers support once retrying has failed enough times to stop being a fix", async () => {
    arriveAtStorageError()

    const { getByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 3)

    /** Three real round-trips, not three taps on a retry that threw before fetching. */
    expect(mockRefetchCheckpoint).toHaveBeenCalledTimes(3)
    expect(mockReportError).not.toHaveBeenCalled()
    expect(getByTestId("migration-gate-storage-support")).toBeTruthy()
  })

  it("holds the retry and the handover while a retry is still in flight", async () => {
    arriveAtStorageError()
    let settleRefetch: () => void = () => undefined
    const { getByTestId, queryByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 2)

    mockRefetchCheckpoint.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          settleRefetch = resolve
        }),
    )
    await act(async () => {
      fireEvent.press(getByTestId("gate-retry-button"))
    })
    /** A tap while the third attempt is out must not start a fourth. */
    fireEvent.press(getByTestId("gate-retry-button"))

    expect(getByTestId("gate-retry-button")).toBeDisabled()
    expect(mockRefetchCheckpoint).toHaveBeenCalledTimes(3)
    expect(queryByTestId("migration-gate-storage-support")).toBeNull()

    await act(async () => {
      settleRefetch()
    })

    expect(getByTestId("gate-retry-button")).toBeEnabled()
    expect(getByTestId("migration-gate-storage-support")).toBeTruthy()
  })

  /** Production ordering: Apollo's refetch rejects on a network error, often well before the
   *  local reads answer. The retry must stay in flight until every source has settled, or
   *  the budget advances on an attempt whose storage answer is still outstanding. */
  it("stays in flight until the local reads settle, even when a server refetch fails first", async () => {
    arriveAtStorageError()
    const offline = new Error("Network request failed")
    mockUseActiveApiKeys.mockReturnValue(
      apiKeysState({ refetch: jest.fn().mockRejectedValue(offline) }),
    )
    const { getByTestId, queryByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 2)

    let settleCheckpointRead: () => void = () => undefined
    mockRefetchCheckpoint.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          settleCheckpointRead = resolve
        }),
    )

    await act(async () => {
      fireEvent.press(getByTestId("gate-retry-button"))
    })
    fireEvent.press(getByTestId("gate-retry-button"))

    expect(getByTestId("gate-retry-button")).toBeDisabled()
    expect(mockRefetchCheckpoint).toHaveBeenCalledTimes(3)
    expect(queryByTestId("migration-gate-storage-support")).toBeNull()

    await act(async () => {
      settleCheckpointRead()
    })

    expect(getByTestId("gate-retry-button")).toBeEnabled()
    expect(getByTestId("migration-gate-storage-support")).toBeTruthy()
    expect(mockReportError).toHaveBeenLastCalledWith("Migration gate retry", offline)
  })

  it("hands over saying the store was unreadable, never that the records are gone", async () => {
    arriveAtStorageError()

    const { getByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 3)
    fireEvent.press(getByTestId("migration-gate-storage-support"))

    expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
      reason: MigrationSupportReason.StorageUnreadable,
      /** Not the terminal gate origin: a user who frees up space has to get back here. */
      origin: MigrationSupportOrigin.GateStorage,
    })
  })

  /** The user was just told to free up space; a ticket claiming the store could not be read
   *  would contradict that and drop the one remedy they can apply. */
  it("hands over naming a full device when that is what the screen said", async () => {
    arriveAtStorageError()
    mockCheckpointStorageFailure = StorageFailure.OutOfSpace

    const { getByTestId, getByText } = render(<MigrationGate />)
    expect(getByText("no space left")).toBeTruthy()
    await pressRetry(getByTestId, 3)
    fireEvent.press(getByTestId("migration-gate-storage-support"))

    expect(mockNavigate).toHaveBeenCalledWith("accountMigrationContactSupport", {
      reason: MigrationSupportReason.StorageOutOfSpace,
      origin: MigrationSupportOrigin.GateStorage,
    })
  })

  it("names a full device for the ticket when only the pending-wallet read hit one", async () => {
    arriveAtStorageError()
    mockCheckpointStorageFailure = StorageFailure.Unknown
    mockPendingWalletError = true
    mockPendingWalletStorageFailure = StorageFailure.OutOfSpace

    const { getByTestId } = render(<MigrationGate />)
    await pressRetry(getByTestId, 3)
    fireEvent.press(getByTestId("migration-gate-storage-support"))

    expect(mockNavigate).toHaveBeenCalledWith(
      "accountMigrationContactSupport",
      expect.objectContaining({ reason: MigrationSupportReason.StorageOutOfSpace }),
    )
  })

  /** The rule this screen cannot honestly test lives in the hook's own spec: an unlocked
   *  account never renders this screen at all. */
  it("says the store is unreadable only when the network sources answered", () => {
    arriveAtStorageError()
    mockLockError = true

    const { getByText, queryByText } = render(<MigrationGate />)

    expect(getByText("generic error")).toBeTruthy()
    expect(queryByText("could not read your progress")).toBeNull()
  })

  it("prefers the failure the user can act on when the two sources disagree", () => {
    arriveAtStorageError()
    mockCheckpointStorageFailure = StorageFailure.Unknown
    mockPendingWalletError = true
    mockPendingWalletStorageFailure = StorageFailure.OutOfSpace

    const { getByText } = render(<MigrationGate />)

    expect(getByText("no space left")).toBeTruthy()
  })
})

describe("MigrationGate after a completed migration", () => {
  beforeEach(resetGateMocks)

  /** The blocker reads the phase once per launch on its own instance: a launch whose read
   *  failed would keep it up over a completed migration unless the retry refreshes it. */
  it("refreshes the blocker's read with the retry", async () => {
    mockUseActiveApiKeys.mockReturnValue(apiKeysState({ hasError: true, isReady: false }))
    mockUseWalletOverviewScreenQuery.mockReturnValue({
      ...walletOverviewQueryResult({ usdBalance: 0 }),
      refetch: jest.fn().mockResolvedValue(undefined),
    })

    const { getByTestId } = render(<MigrationGate />)
    fireEvent.press(getByTestId("gate-retry-button"))
    await act(async () => {})

    expect(mockRefetchBlocker).toHaveBeenCalledTimes(1)
  })

  /** Reached anyway after the migration completed (a deeplink, a support reset), the
   *  closed gate has nothing left to hold the user to. */
  it("leaves the way out open on the closed gate once the migration completed", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockIsMigrationCompleted = true

    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "gate", isExitBlocked: false }),
    )
  })

  /** The blocker reads on its own and can fail while this read answers: a completion seen
   *  here asks it to read again, which is what lifts it. */
  it("asks the blocker to read again once it sees the migration completed", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockIsMigrationCompleted = true

    render(<MigrationGate />)

    expect(mockRefetchBlocker).toHaveBeenCalledTimes(1)
  })

  /** Refreshing a blocker the user is already past could fail and bring it back over their
   *  session, so only one that is still up is asked to read again. */
  it("leaves a blocker that is already down alone", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockIsMigrationCompleted = true
    mockIsBlockerVisible = false

    render(<MigrationGate />)

    expect(mockRefetchBlocker).not.toHaveBeenCalled()
  })

  it("leaves the blocker's read alone while the migration has not completed", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockRefetchBlocker).not.toHaveBeenCalled()
  })

  it("swallows a blocker re-read that fails again, leaving the gate in place", async () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)
    mockIsMigrationCompleted = true
    mockRefetchBlocker.mockRejectedValue(new Error("offline"))

    render(<MigrationGate />)
    await act(async () => {})

    expect(mockRequiredScreen).toHaveBeenCalled()
  })

  describe("the way out of a completed migration", () => {
    const closeGate = () => {
      mockWindDown = windDownWith(WindDownStatus.GatedClosed)
      mockIsMigrationCompleted = true
      render(<MigrationGate />)
      const [props] =
        mockRequiredScreen.mock.calls[mockRequiredScreen.mock.calls.length - 1]
      act(() => {
        props.onClose?.()
      })
    }

    it("goes back when the gate was pushed as a route", () => {
      closeGate()

      expect(mockGoBack).toHaveBeenCalledTimes(1)
    })

    /** As the root blocker there is nothing behind it: closing asks the blocker to read
     *  again, which is what lifts it. */
    it("asks the blocker to read again when the gate is the root", () => {
      mockCanGoBack = false
      closeGate()

      expect(mockGoBack).not.toHaveBeenCalled()
      expect(mockRefetchBlocker).toHaveBeenCalledTimes(2)
    })

    /** The dollar modal closes through the same exit, so as the root blocker it lifts the
     *  blocker instead of calling a goBack with nothing behind it. */
    it("closes the dollar modal through the same exit", () => {
      mockWindDown = windDownWith(WindDownStatus.GatedClosed)
      mockIsMigrationCompleted = true
      mockCanGoBack = false
      mockUseWalletOverviewScreenQuery.mockReturnValue(
        walletOverviewQueryResult({ usdBalance: 20 }),
      )
      render(<MigrationGate />)
      const [props] =
        mockDollarBalanceModal.mock.calls[mockDollarBalanceModal.mock.calls.length - 1]
      act(() => {
        props.toggleModal()
      })

      expect(mockGoBack).not.toHaveBeenCalled()
      expect(mockRefetchBlocker).toHaveBeenCalledTimes(2)
    })

    /** A close that does nothing reads as a broken button: a failed re-read says so. */
    it("says so when the blocker's re-read fails on close", async () => {
      mockCanGoBack = false
      mockRefetchBlocker.mockRejectedValue(new Error("offline"))
      closeGate()
      await act(async () => {})

      expect(mockGoBack).not.toHaveBeenCalled()
      expect(mockToastShow).toHaveBeenCalledTimes(1)
    })
  })

  it("keeps the closed gate's way out shut while the migration has not completed", () => {
    mockWindDown = windDownWith(WindDownStatus.GatedClosed)

    render(<MigrationGate />)

    expect(mockRequiredScreen).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "gate", isExitBlocked: true }),
    )
  })
})
