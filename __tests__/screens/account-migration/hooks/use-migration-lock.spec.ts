import { renderHook } from "@testing-library/react-native"

import { MigrationStatus } from "@app/graphql/generated"
import {
  resetReportedUnknownMigrationStatuses,
  useMigrationLock,
} from "@app/screens/account-migration/hooks/use-migration-lock"
import { ServerMigrationFlow } from "@app/types/migration"
import { AccountType } from "@app/types/wallet"

const mockUseMigrationStatus = jest.fn()

let mockActiveAccountType: AccountType | undefined = AccountType.Custodial
let mockRegistryLoading = false
let mockActiveAccountId = "account-1"

jest.mock("@app/screens/account-migration/hooks/use-migration-status", () => ({
  useMigrationStatus: (options: unknown) => mockUseMigrationStatus(options),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  ...jest.requireActual("@app/hooks/use-account-registry"),
  useAccountRegistry: () => ({
    activeAccount: mockActiveAccountType
      ? { id: mockActiveAccountId, type: mockActiveAccountType }
      : undefined,
    loading: mockRegistryLoading,
  }),
}))

const mockReportError = jest.fn()
jest.mock("@app/utils/error-logging", () => ({
  ...jest.requireActual("@app/utils/error-logging"),
  reportError: (operation: string, err: unknown) => mockReportError(operation, err),
}))

/** A phase the server may add after this build shipped. The hook reports a given phase
 *  only once per process, so every test starts from a forgotten set. */
const phaseFromANewerServer = (name: string) => name as unknown as MigrationStatus

const serverReports = (
  status: MigrationStatus | null,
  loading = false,
  error: Error | undefined = undefined,
) => ({ status, loading, error, refetch: jest.fn() })

describe("useMigrationLock", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetReportedUnknownMigrationStatuses()
    mockActiveAccountType = AccountType.Custodial
    mockRegistryLoading = false
    mockActiveAccountId = "account-1"
  })

  it("locks an account the server reports as in progress", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.InProgress))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(true)
    expect(result.current.isCommitted).toBe(false)
  })

  it("locks an account whose transfer is already under way", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.Transferring))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(true)
    expect(result.current.isCommitted).toBe(true)
  })

  it("leaves an account that never started free", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.NotStarted))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(false)
  })

  /** A finished migration swaps the session; keeping the blocker up would trap the user
   *  in a flow with nothing left to do. */
  it("releases a completed migration", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.Completed))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(false)
  })

  /** A failed migration stays locked: the funds may still settle server-side, so the account
   *  is kept in the flow (routed to support) rather than handed back to spend. */
  it("locks a failed migration", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.Failed))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(true)
    expect(result.current.isCommitted).toBe(true)
  })

  /**
   * The decisive case: a status the app could not read must not lock. Locking every
   * offline launch into a migration is a far worse failure than letting an already
   * locked user browse until the next successful read.
   */
  it("leaves the user free while the server has not said", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(null))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(false)
  })

  /**
   * The lock belongs to the custodial account that started migrating, so a session the
   * user has since switched to must not inherit it. Read from the registry rather than
   * the active wallet, whose no-account placeholder defaults to Custodial and would lock
   * a device that has no account at all.
   */
  it("never locks a self-custodial session", () => {
    mockActiveAccountType = AccountType.SelfCustodial
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.InProgress))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(false)
    expect(result.current.isCommitted).toBe(false)
  })

  it("never locks a device with no active account", () => {
    mockActiveAccountType = undefined
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.InProgress))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.isLocked).toBe(false)
  })

  /** Only a custodial account can be mid-migration, so a self-custodial launch must not
   *  pay for a no-cache status query whose result it discards. */
  it("does not query the phase for a non-custodial account", () => {
    mockActiveAccountType = AccountType.SelfCustodial
    mockUseMigrationStatus.mockReturnValue(serverReports(null))

    renderHook(() => useMigrationLock())

    expect(mockUseMigrationStatus).toHaveBeenCalledWith({ skip: true })
  })

  it("queries the phase for a custodial account", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.NotStarted))

    renderHook(() => useMigrationLock())

    expect(mockUseMigrationStatus).toHaveBeenCalledWith({ skip: false })
  })

  /** A caller that only reads the answer in some states does not pay for it in others. */
  it("does not query the phase for a caller that skips it", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(null))

    renderHook(() => useMigrationLock({ skip: true }))

    expect(mockUseMigrationStatus).toHaveBeenCalledWith({ skip: true })
  })

  /**
   * An unknown lock is not an unlocked one. Without this a caller cannot tell the two
   * apart and renders as if the answer had arrived, which is what made the gate flash
   * its intro at a user it was about to resume.
   */
  it("reports that the answer is still on its way", () => {
    mockUseMigrationStatus.mockReturnValue(serverReports(null, true))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.loading).toBe(true)
    expect(result.current.isLocked).toBe(false)
  })

  /** A session that can never be locked has nothing to wait for. */
  it("never waits on a self-custodial session", () => {
    mockActiveAccountType = AccountType.SelfCustodial
    mockUseMigrationStatus.mockReturnValue(serverReports(null, true))

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.loading).toBe(false)
  })

  /**
   * A read the app could not make is not an unlocked account: it reports an error so the
   * gate blocks with a retry, instead of the failed read silently re-pitching the intro to
   * a user the server has already locked into the migration.
   */
  it("reports a read error instead of reading as unlocked", () => {
    mockUseMigrationStatus.mockReturnValue(
      serverReports(null, false, new Error("offline")),
    )

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.hasError).toBe(true)
    expect(result.current.isLocked).toBe(false)
  })

  /** A session that can never be locked has no lock read to fail. */
  it("never reports an error for a self-custodial session", () => {
    mockActiveAccountType = AccountType.SelfCustodial
    mockUseMigrationStatus.mockReturnValue(
      serverReports(null, false, new Error("offline")),
    )

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.hasError).toBe(false)
  })

  /** The gate's retry re-runs the lock read through this passthrough. */
  it("passes the status refetch through for the gate's retry", () => {
    const refetch = jest.fn()
    mockUseMigrationStatus.mockReturnValue({
      status: null,
      loading: false,
      error: new Error("offline"),
      refetch,
    })

    const { result } = renderHook(() => useMigrationLock())

    expect(result.current.refetch).toBe(refetch)
  })

  /** Unlocked is two answers with opposite handling: a migration that never started (or
   *  support cleared) starts over, while a completed one may still be waiting to swap on
   *  this device and must be left alone. Only a current answer counts as either. */
  describe("the flow a commit point acts on", () => {
    const flowByStatus: ReadonlyArray<[MigrationStatus, ServerMigrationFlow]> = [
      [MigrationStatus.InProgress, ServerMigrationFlow.Open],
      [MigrationStatus.Transferring, ServerMigrationFlow.Open],
      [MigrationStatus.Failed, ServerMigrationFlow.Open],
      [MigrationStatus.NotStarted, ServerMigrationFlow.NotStarted],
      [MigrationStatus.Completed, ServerMigrationFlow.Completed],
    ]

    for (const [status, expectedFlow] of flowByStatus) {
      it(`reads ${status} as ${expectedFlow}`, () => {
        mockUseMigrationStatus.mockReturnValue(serverReports(status))

        const { result } = renderHook(() => useMigrationLock())

        expect(result.current.flow).toBe(expectedFlow)
      })
    }

    it("has no answer while the read is on its way", () => {
      mockUseMigrationStatus.mockReturnValue(serverReports(null, true))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })

    /** A settled read with no migration on it is never the server's word for a cleared
     *  flow (that arrives as NOT_STARTED), so it must not route a commit point to the
     *  restart: only a status the server sent is an answer. */
    /** An older build handed a newer phase must neither resume nor restart a commit point
     *  on a guess, nor lock on one. Nor is it "no answer": asking again gets it back, so it
     *  is named for the routing to hand over. */
    it("names a phase this build does not know as unrecognised", () => {
      mockUseMigrationStatus.mockReturnValue(
        serverReports(phaseFromANewerServer("PAUSED_FOR_REVIEW")),
      )

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unrecognised)
      expect(result.current.isLocked).toBe(false)
    })

    /** A failed re-read outranks whatever phase it left behind, an unknown one included. */
    it("has no answer for an unknown phase left behind by a failed read", () => {
      mockUseMigrationStatus.mockReturnValue({
        ...serverReports(phaseFromANewerServer("PAUSED_FOR_REVIEW")),
        error: new Error("Network request failed"),
      })

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })

    it("reports a phase this build does not know, once", () => {
      mockUseMigrationStatus.mockReturnValue(
        serverReports(phaseFromANewerServer("PAUSED_FOR_REVIEW")),
      )

      const { rerender } = renderHook(() => useMigrationLock())
      rerender({})
      renderHook(() => useMigrationLock())

      expect(mockReportError).toHaveBeenCalledTimes(1)
      expect(mockReportError).toHaveBeenCalledWith(
        "Migration status unknown to this build",
        expect.objectContaining({
          message: expect.stringContaining("PAUSED_FOR_REVIEW"),
        }),
      )
    })

    it("reports nothing for the phases it knows", () => {
      for (const status of Object.values(MigrationStatus)) {
        mockUseMigrationStatus.mockReturnValue(serverReports(status))
        renderHook(() => useMigrationLock())
      }

      expect(mockReportError).not.toHaveBeenCalled()
    })

    it("has no answer when a settled read carried no status", () => {
      mockUseMigrationStatus.mockReturnValue(serverReports(null))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })

    /** A failed re-read can leave the previous answer behind; it is no longer current. */
    it("has no answer when the read failed, whatever it said before", () => {
      mockUseMigrationStatus.mockReturnValue(
        serverReports(MigrationStatus.NotStarted, false, new Error("offline")),
      )

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })

    /** No active account yet is not a self-custodial session: the answer is still on
     *  its way, so a commit point waits instead of treating it as a failed read. */
    it("reports loading while the account registry hydrates", () => {
      mockActiveAccountType = undefined
      mockRegistryLoading = true
      mockUseMigrationStatus.mockReturnValue(serverReports(null))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.loading).toBe(true)
      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })

    it("never answers for a self-custodial session, which was never asked", () => {
      mockActiveAccountType = AccountType.SelfCustodial
      mockUseMigrationStatus.mockReturnValue(serverReports(null))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.flow).toBe(ServerMigrationFlow.Unanswered)
    })
  })

  /** Completed is unlocked too, but it is its own answer: everything that would still push
   *  the user into the flow reads it to stand down. Only a current answer counts. */
  describe("a completed migration", () => {
    it("reports a migration the server completed", () => {
      mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.Completed))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.isCompleted).toBe(true)
    })

    const otherStatuses = [
      MigrationStatus.NotStarted,
      MigrationStatus.InProgress,
      MigrationStatus.Transferring,
      MigrationStatus.Failed,
    ]

    for (const status of otherStatuses) {
      it(`does not report ${status} as completed`, () => {
        mockUseMigrationStatus.mockReturnValue(serverReports(status))

        const { result } = renderHook(() => useMigrationLock())

        expect(result.current.isCompleted).toBe(false)
      })
    }

    it("confirms nothing while the answer is on its way", () => {
      mockUseMigrationStatus.mockReturnValue(serverReports(null, true))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.isCompleted).toBe(false)
    })

    /** A failed re-read can leave the previous answer behind; it is no longer current. */
    it("does not confirm a completion a failed re-read left behind", () => {
      mockUseMigrationStatus.mockReturnValue(
        serverReports(MigrationStatus.Completed, false, new Error("offline")),
      )

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.isCompleted).toBe(false)
    })

    /** A read still in flight may carry a previous answer; only a settled one counts. */
    it("does not confirm a completion while the read is still in flight", () => {
      mockUseMigrationStatus.mockReturnValue(
        serverReports(MigrationStatus.Completed, true),
      )

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.isCompleted).toBe(false)
    })

    /** Even with a completed status in hand: the answer belongs to a custodial account the
     *  user is not on, so it never counts for this session. */
    it("never reports it for a self-custodial session", () => {
      mockActiveAccountType = AccountType.SelfCustodial
      mockUseMigrationStatus.mockReturnValue(serverReports(MigrationStatus.Completed))

      const { result } = renderHook(() => useMigrationLock())

      expect(result.current.isCompleted).toBe(false)
    })
  })
})
