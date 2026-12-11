import AsyncStorage from "@react-native-async-storage/async-storage"

import { StorageReadStatus } from "@app/self-custodial/storage/account-index"
import { CommitPointRoute, ServerMigrationFlow } from "@app/types/migration"
import { loadJsonOrThrow, removeOrThrow, saveJson } from "@app/utils/storage"

import { clearReceiveDelayedSince } from "./migration-receive-delay-storage"

/**
 * One turn at a time per storage key.
 *
 * Every writer below is a read, a change and a write back, and the record holds one entry
 * per owner. Two of them interleaving means the second reads the snapshot the first took
 * before its write landed, so whichever finishes last writes the other's entry away: a
 * wallet cleared while another is being saved comes back, or the saved one vanishes. Both
 * are silent, and one of them resurrects a mark that gates deletion.
 *
 * Per key rather than globally, because records under different keys share nothing. The
 * chain swallows the previous turn's failure so one rejected write cannot wedge the queue
 * for the rest of the session; each caller still sees its own.
 */
const writeQueuesByKey = new Map<string, Promise<unknown>>()

const queueOnKey = <T>(storageKey: string, run: () => Promise<T>): Promise<T> => {
  const previous = writeQueuesByKey.get(storageKey) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(run)
  writeQueuesByKey.set(
    storageKey,
    next.catch(() => undefined),
  )
  return next
}

/** Values are persisted to AsyncStorage: do not rename them. */
export enum MigrationCheckpoint {
  TermsAndConditions = "termsAndConditions",
  BackupMethod = "backupMethod",
  CloudBackup = "cloudBackup",
  BackupAlerts = "backupAlerts",
  ChooseExperience = "chooseExperience",
  BalancesOverview = "balancesOverview",
}

export type StoredCheckpoint = {
  step: MigrationCheckpoint
  /** Diagnostic only: no decision reads it since the record stopped expiring, the server's
   *  lock deciding instead. Still required by validation, which is what every record this
   *  app writes satisfies, so a record without it is malformed rather than half-trusted. */
  savedAt: number
  accountId?: string
  custodialAccountId?: string
  /** What the server's preview said the new wallet will receive, captured at the commit
   *  point — the only moment it is knowable (after the drain the preview reads an already
   *  emptied balance). Absent on records saved by app versions before the field existed. */
  expectedReceiveSats?: number
  /** Set once the server accepted this run's start, which the commit screen can reach
   *  after it records its step (the start waits on an emptied dollar balance, and can fail
   *  or be cut off). It is what tells a flow support cleared from one that never started:
   *  the server reads not started for both. Absent means not confirmed, never false. */
  isStartConfirmed?: true
}

/**
 * Where a checkpoint resumes. Every destination is a param-less route.
 */
type CheckpointDestination = {
  name: "accountMigrationExplainer" | "accountMigrationBalancesOverview"
}

const STORAGE_KEY_PREFIX = "migrationCheckpoint"

/** Where a flow with nothing to resume starts, and so where a restart lands. Narrowed to
 *  this one route so a restart can never be pointed at the commit screen by a change to
 *  the table below. */
export const RESTART_ROUTE = "accountMigrationExplainer" as const

const DEFAULT_DESTINATION: CheckpointDestination = { name: RESTART_ROUTE }

/** Exhaustive on purpose: a step added to the enum has no entry here and fails to compile,
 *  so a checkpoint past the commit point can never inherit the restart by omission. */
const IS_COMMIT_POINT_BY_CHECKPOINT: Record<MigrationCheckpoint, boolean> = {
  [MigrationCheckpoint.TermsAndConditions]: false,
  [MigrationCheckpoint.BackupMethod]: false,
  [MigrationCheckpoint.CloudBackup]: false,
  [MigrationCheckpoint.BackupAlerts]: false,
  [MigrationCheckpoint.ChooseExperience]: false,
  [MigrationCheckpoint.BalancesOverview]: true,
}

/** The commit point is the only step a reopened flow jumps forward to: the balances screen
 *  already claimed the account server-side, so re-walking backup ahead of it would offer a
 *  transfer the user cannot decline. The route resolver and the entry screen both read this
 *  one predicate, so the destination and the decision to resume can never disagree. */
export const isCommitPointCheckpoint = (
  checkpoint: MigrationCheckpoint | null,
): boolean => checkpoint !== null && IS_COMMIT_POINT_BY_CHECKPOINT[checkpoint]

export const getStorageKey = (environment: string): string =>
  `${STORAGE_KEY_PREFIX}_${environment.toLowerCase()}`

export const validateStoredCheckpoint = (raw: unknown): StoredCheckpoint | null => {
  if (!raw || typeof raw !== "object") return null

  const {
    step,
    savedAt,
    accountId,
    custodialAccountId,
    expectedReceiveSats,
    isStartConfirmed,
  } = raw as StoredCheckpoint

  if (!Object.values(MigrationCheckpoint).includes(step)) return null
  if (typeof savedAt !== "number") return null
  if (accountId !== undefined && typeof accountId !== "string") return null
  if (custodialAccountId !== undefined && typeof custodialAccountId !== "string") {
    return null
  }
  /** Advisory, unlike the fields above: dropping a malformed one on its own keeps the step
   *  and ids a locked account resumes from, which discarding the record would strip. */
  const hasUsableExpectedReceiveSats =
    typeof expectedReceiveSats === "number" && Number.isFinite(expectedReceiveSats)

  return {
    step,
    savedAt,
    accountId,
    custodialAccountId,
    expectedReceiveSats: hasUsableExpectedReceiveSats ? expectedReceiveSats : undefined,
    /** Advisory too, and only a literal true counts: anything else reads as unconfirmed,
     *  which resumes, the behaviour a record written before the field existed gets. */
    isStartConfirmed: isStartConfirmed === true ? true : undefined,
  }
}

/** Only the commit point resumes mid-flow; every earlier step restarts at the explainer,
 *  so the user re-walks terms and backup before the funds transfer is offered again. The
 *  restart may not target the migration gate: the gate walks into the rest of the flow
 *  through this same resolver, so pointing a pre-commit checkpoint back at it closes a
 *  cycle the user cannot leave. */
export const resolveCheckpointRoute = (
  checkpoint: MigrationCheckpoint | null,
): CheckpointDestination =>
  isCommitPointCheckpoint(checkpoint)
    ? { name: "accountMigrationBalancesOverview" }
    : DEFAULT_DESTINATION

/** Exhaustive on purpose: a server answer added later has no entry here and fails to
 *  compile, so it is routed deliberately instead of falling into a resume by default. */
const COMMIT_POINT_ROUTE_BY_FLOW: Record<
  Exclude<ServerMigrationFlow, typeof ServerMigrationFlow.NotStarted>,
  CommitPointRoute
> = {
  [ServerMigrationFlow.Open]: CommitPointRoute.Resume,
  [ServerMigrationFlow.Completed]: CommitPointRoute.AwaitSwap,
  [ServerMigrationFlow.Unanswered]: CommitPointRoute.AskAgain,
  [ServerMigrationFlow.Unrecognised]: CommitPointRoute.HandOver,
}

/**
 * What a commit-point checkpoint does given the server's answer, the one rule the entry
 * screen and the flow's step routing both follow. Not started is the only answer that
 * needs the device's side too: the server says it for a flow support cleared and for one
 * that never started, and only the first may start over. The second resumes, as it always
 * did, and the commit screen starts it.
 */
export const resolveCommitPointRoute = (
  flow: ServerMigrationFlow,
  isStartConfirmed: boolean,
): CommitPointRoute => {
  if (flow !== ServerMigrationFlow.NotStarted) return COMMIT_POINT_ROUTE_BY_FLOW[flow]
  return isStartConfirmed ? CommitPointRoute.Restart : CommitPointRoute.Resume
}

/**
 * Throws when the store cannot be read, so the caller can tell that apart from an empty
 * one: they are opposite situations (a record still on the device versus none at all) and
 * only one of them may end the migration at support (blink-wip#1211).
 *
 * A failed read leaves the record alone. Removing it here would turn a store that is
 * merely unreadable right now into the wiped device the gate cannot recover from, which
 * is the one outcome this flow can never take back.
 */
export const loadCheckpoint = async (
  storageKey: string,
): Promise<StoredCheckpoint | null> => {
  return validateStoredCheckpoint(await loadJsonOrThrow(storageKey))
}

export type CheckpointUpdate = {
  step: MigrationCheckpoint
  accountId?: string
  custodialAccountId?: string
  expectedReceiveSats?: number
  isStartConfirmed?: true
  /** The server's answer as the caller read it, never stored: the account's migration has
   *  not started, so this save's receive figure may replace the one the record holds. */
  isServerFlowUnstarted?: true
  /** Never stored either: the commit screen read this figure again after a deposit
   *  cleared, while the server still waited for a destination, so nothing has drained and
   *  it may replace the figure the accepted start bound. */
  isReceiveFigureRefreshed?: true
}

/** A run ends when its step falls back behind the commit point, which only a restart the
 *  server confirmed does (see mergeCheckpoint). One rule for everything the run owns. */
const hasRunRestarted = (
  existing: StoredCheckpoint | null,
  update: CheckpointUpdate,
): boolean =>
  isCommitPointCheckpoint(existing?.step ?? null) && !isCommitPointCheckpoint(update.step)

/**
 * Builds the record for a step update: the provisioned accountId survives step-to-step
 * for resume, but never across a different custodial owner, so another profile's fresh
 * flow cannot inherit it. A record saved before owners existed is claimed by the first
 * account that saves onto it.
 */
export const mergeCheckpoint = (
  existing: StoredCheckpoint | null,
  update: CheckpointUpdate,
): StoredCheckpoint => {
  const hasSameOwner =
    existing?.custodialAccountId === undefined ||
    existing.custodialAccountId === update.custodialAccountId

  /**
   * The expected receive is write-once for one owner's RUN of the flow: it is only knowable
   * before the drain, so a re-entered commit screen would carry the post-drain zero the
   * gate reads as "nothing will ever arrive" and swap while the funds are still in transit
   * (#4102).
   *
   * A run ends when the step falls back behind the commit point. The routing only does
   * that on a restart the server confirmed: the account reads not started after a start
   * this device saw accepted, which is support clearing the flow. An unanswered
   * server holds the user instead, and the backup screens that save a pre-commit step only
   * save while focused, so a screen left mounted beneath the commit point cannot regress it
   * either. On a restart the figure is dropped from both sides, the record and the update,
   * because callers re-send what they hold to heal a write that never landed and the
   * previous run's amount would otherwise ride back in. The next commit point supplies the
   * new run's own.
   *
   * The confirmed start belongs to the run the same way: kept across its steps, gone once
   * it restarts, since the new run has not started anything yet.
   *
   * Write-once only binds once there is a run to bind it to. While the server reports the
   * migration not started and this record holds no accepted start, nothing has been
   * drained and the live preview is the truth: a dollar balance converted from the commit
   * screen itself moves the bitcoin it will send, and the zero it first saw would read as
   * "nothing will ever arrive" and swap before the funds land. A record without the
   * confirmation on a flow the server holds open is the opposite case (one written before
   * the field existed, maybe already drained), so it keeps what it has.
   *
   * A deposit that confirms on the commit screen is the other case where the bound figure
   * is out of date before anything drains: the balance the server will send grew after the
   * start bound it. The screen reads the figures again before it lets Approve through and
   * says so on the save, and only while the server still waits for a destination.
   */
  const hasRestarted = hasRunRestarted(existing, update)
  const inheritedExpectedReceiveSats = hasSameOwner
    ? existing?.expectedReceiveSats
    : undefined
  const inheritedStartConfirmation = hasSameOwner ? existing?.isStartConfirmed : undefined
  const isUnstartedFigure =
    update.isServerFlowUnstarted === true && inheritedStartConfirmation !== true
  const isReceiveFigureUnbound =
    isUnstartedFigure || update.isReceiveFigureRefreshed === true
  const keptExpectedReceiveSats = isReceiveFigureUnbound
    ? update.expectedReceiveSats ?? inheritedExpectedReceiveSats
    : inheritedExpectedReceiveSats ?? update.expectedReceiveSats
  const expectedReceiveSats = hasRestarted ? undefined : keptExpectedReceiveSats
  const isStartConfirmed = hasRestarted
    ? undefined
    : inheritedStartConfirmation ?? update.isStartConfirmed

  return {
    step: update.step,
    savedAt: Date.now(),
    accountId: update.accountId ?? (hasSameOwner ? existing?.accountId : undefined),
    custodialAccountId: update.custodialAccountId,
    expectedReceiveSats,
    isStartConfirmed,
  }
}

/**
 * The writes to one checkpoint take turns. A save reads the record and writes back a merge
 * of it, so two saves left to overlap both merge against the record from before either
 * landed, and whichever writes second drops what the first added: the commit screen saves
 * on every focus, figure change and retry, and the one it can least afford to lose is the
 * accepted start. A clear queues behind them for the same reason, or a save still in
 * flight lands after it and brings back the checkpoint a finished migration removed.
 *
 * Only the order is kept here. A task that fails passes the turn on without poisoning the
 * queue, and its caller still sees the failure.
 *
 * The wait a caller is given is bounded; the order is not. A turn that never settles (the
 * native store runs its calls one after another, so one that hangs holds every later call
 * too) answers its caller, and each caller queued behind it, with a failure once
 * CHECKPOINT_WRITE_TIMEOUT_MS passes, so a screen holding on the write can offer its retry
 * instead of a button that never wakes. The turn itself is not given up: the next write
 * still waits for it, because one that landed late, after a newer write, would overwrite
 * it, which is the overlap the queue exists to prevent.
 */
export const CHECKPOINT_WRITE_TIMEOUT_MS = 15_000

const pendingWriteByKey = new Map<string, Promise<unknown>>()

const answerWithin = <T>(work: Promise<T>, timeoutMs: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Checkpoint write did not settle within ${timeoutMs}ms`)),
      timeoutMs,
    )
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })

const onCheckpointKey = <T>(storageKey: string, task: () => Promise<T>): Promise<T> => {
  const previous = pendingWriteByKey.get(storageKey) ?? Promise.resolve()
  const result = previous.then(task)
  const turnPassed = result.catch(() => undefined)
  pendingWriteByKey.set(storageKey, turnPassed)
  turnPassed.then(() => {
    if (pendingWriteByKey.get(storageKey) === turnPassed) {
      pendingWriteByKey.delete(storageKey)
    }
  })
  return answerWithin(result, CHECKPOINT_WRITE_TIMEOUT_MS)
}

/**
 * Refuses rather than overwrites when the prior record cannot be read: merging against an
 * unreadable store would drop the accountId and expected receive it holds, and that save
 * is what turns a store the device could not read this once into progress genuinely lost.
 * The caller reports the throw and keeps the step unsaved, which is the recoverable half.
 *
 * Answers with the record it wrote, so a caller mirroring the checkpoint in memory holds
 * what the disk holds rather than a merge of its own, possibly older, copy.
 */
export const saveCheckpointToStorage = (
  storageKey: string,
  update: CheckpointUpdate,
): Promise<StoredCheckpoint> =>
  onCheckpointKey(storageKey, async () => {
    const existing = validateStoredCheckpoint(await loadJsonOrThrow(storageKey))
    const merged = mergeCheckpoint(existing, update)
    await saveJson(storageKey, merged)
    /** The late-receive record belongs to the run as well, and goes where the run's figure
     *  and confirmed start go. A restarted run reuses the same wallet, so a record left
     *  behind would make the new run's receive late from its first second: with the
     *  delayed-redirect flag on, that releases the swap the moment the server completes,
     *  on a receive nobody has seen land. Only once the restart is on the disk, so a save
     *  the store refused leaves the run, and its record, as they were. */
    const endedRunWalletId = hasRunRestarted(existing, update)
      ? existing?.accountId
      : null
    if (endedRunWalletId) await clearReceiveDelayedSince(endedRunWalletId)
    return merged
  })

/** Propagates a removal that failed, so the caller's report fires: a checkpoint a finished
 *  migration could not remove would otherwise linger with nothing said about it. */
export const clearCheckpointFromStorage = (storageKey: string): Promise<void> =>
  onCheckpointKey(storageKey, () => removeOrThrow(storageKey))

/**
 * Wallets provisioned for a migration but not yet activated, keyed by the custodial
 * account that started the flow. It never expires, and neither does the checkpoint: the
 * wallet exists (its phrase may already be written down), so a restarted flow must
 * reuse it instead of provisioning a zombie, and the account switcher must not offer it.
 */
type PendingProvisionedAccounts = Record<string, string>

const PENDING_ACCOUNTS_KEY_PREFIX = "migrationPendingAccounts"

export const getPendingAccountsStorageKey = (environment: string): string =>
  `${PENDING_ACCOUNTS_KEY_PREFIX}_${environment.toLowerCase()}`

const toPendingAccounts = (raw: unknown): PendingProvisionedAccounts => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  )
  return Object.fromEntries(entries)
}

export type PendingProvisionedAccountsRead =
  | { status: typeof StorageReadStatus.Ok; pendingByOwner: PendingProvisionedAccounts }
  /** Storage could not answer. What it holds is unknown, so it must not be overwritten. */
  | { status: typeof StorageReadStatus.ReadFailed; error: Error }
  /** Storage answered with something that is not a record. Nothing is recoverable from it,
   *  so a writer may repair it, while a reader deciding to destroy still may not act on it. */
  | { status: typeof PendingRecordStatus.Corrupt; error: Error }

export const PendingRecordStatus = { Corrupt: "corrupt" } as const

/**
 * The record, read strictly: a key that is absent is an empty record, while a read that
 * failed or a value that will not parse is reported as such rather than flattened into
 * "there is nothing pending".
 *
 * The only read of it, deliberately. This record gates a destructive action, and the shared
 * `loadJson` turns every failure into `null` by design, which is right for a reader deciding
 * what to show and wrong for one deciding whether to delete the only key to funds in flight.
 * Having the screens read it tolerantly while the deletion read strictly was worse than
 * either: the control would be offered and then refuse. AsyncStorage is reached directly
 * here because no tolerant helper can tell the two cases apart after the fact.
 *
 * The writers below read through it too: a write-back built on a failed read would persist
 * the caller's entry over a map it never actually saw, dropping other owners' marks.
 */
export const readPendingProvisionedAccounts = async (
  storageKey: string,
): Promise<PendingProvisionedAccountsRead> => {
  let raw: string | null
  try {
    raw = await AsyncStorage.getItem(storageKey)
  } catch (err) {
    return {
      status: StorageReadStatus.ReadFailed,
      error: err instanceof Error ? err : new Error(String(err)),
    }
  }

  /** Falsy rather than strictly null, matching what the tolerant loader treated as absent:
   *  an empty string is a key with nothing in it, not a record that will not parse. */
  if (!raw) return { status: StorageReadStatus.Ok, pendingByOwner: {} }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    return {
      status: PendingRecordStatus.Corrupt,
      error: err instanceof Error ? err : new Error(String(err)),
    }
  }

  /** A value that parses but is not a record is corrupt just the same. Flattening it to an
   *  empty map would answer "nothing is pending" on a storage fault, which is the one
   *  answer that grants permission to delete. */
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      status: PendingRecordStatus.Corrupt,
      error: new Error("Pending migration accounts value is not a record"),
    }
  }

  return { status: StorageReadStatus.Ok, pendingByOwner: toPendingAccounts(parsed) }
}

/**
 * Overwrites a record nothing can be recovered from, so the device is not left with a value
 * that blocks provisioning and deletion alike with no way back.
 *
 * The decision is made again inside the queue, not carried into it: a mark written between
 * the caller's read and this turn would otherwise be wiped by a repair aimed at the value
 * it replaced, leaving a wallet mid-migration unmarked. A store that merely could not
 * answer is never repaired either, since it may still hold live marks.
 */
export const repairPendingProvisionedAccounts = async (
  storageKey: string,
): Promise<void> =>
  queueOnKey(storageKey, async () => {
    const current = await readPendingProvisionedAccounts(storageKey)
    if (current.status !== PendingRecordStatus.Corrupt) return

    await saveJson(storageKey, {})
  })

/**
 * What a writer may safely build its write-back on.
 *
 * A store that could not answer stops the write: overwriting it would persist this caller's
 * entry over a map it never saw, dropping other owners' marks. A value that is not a record
 * is different in kind, since nothing is recoverable from it and refusing would leave it
 * unrepairable for good, blocking provisioning and deletion alike with no way back. Writing
 * over that one is the repair.
 */
const readRecordForWrite = async (
  storageKey: string,
): Promise<PendingProvisionedAccounts> => {
  const read = await readPendingProvisionedAccounts(storageKey)
  /** Refused with the store's own error rather than a new one, so the caller's failure
   *  classifier still sees what the store said (a full disk reads differently). */
  if (read.status === StorageReadStatus.ReadFailed) throw read.error
  if (read.status === PendingRecordStatus.Corrupt) return {}

  return read.pendingByOwner
}

export const savePendingProvisionedAccount = async (
  storageKey: string,
  update: { custodialAccountId: string; accountId: string },
): Promise<void> =>
  queueOnKey(storageKey, async () => {
    const existing = await readRecordForWrite(storageKey)

    await saveJson(storageKey, {
      ...existing,
      [update.custodialAccountId]: update.accountId,
    })
  })

/**
 * Clears by provisioned wallet rather than by owner, for the one caller that holds the
 * wallet id without the owner it was filed under: once the session is self-custodial the
 * custodial `me` query is skipped, so the owner id is unreachable. Every owner pointing at
 * the wallet is dropped, so a record duplicated across owners cannot leave half of it
 * behind.
 */
export const clearPendingProvisionedWallet = async (
  storageKey: string,
  accountId: string,
): Promise<void> =>
  queueOnKey(storageKey, async () => {
    const existing = await readRecordForWrite(storageKey)

    const remaining = Object.fromEntries(
      Object.entries(existing).filter(([, walletId]) => walletId !== accountId),
    )
    await saveJson(storageKey, remaining)
  })
