import { withTimeout } from "@app/utils/with-timeout"

import { CustodialSendAttempt, loadSendAttempts, saveSendAttempts } from "./storage"

/** Where an account's attempts are kept between app launches. */
export type SendAttemptStorage = {
  load: (accountId: string) => Promise<Map<string, CustodialSendAttempt>>
  save: (
    accountId: string,
    attempts: ReadonlyMap<string, CustodialSendAttempt>,
  ) => Promise<void>
}

const deviceStorage: SendAttemptStorage = {
  load: loadSendAttempts,
  save: saveSendAttempts,
}

/** How long a send waits for what an earlier launch kept; past it, it does not go out. */
export const SEND_ATTEMPTS_READ_TIMEOUT_MS = 5000

/** How long a send waits for its own attempt to be stored; past it, it does not go out,
 *  as it would not had the write failed. */
export const SEND_ATTEMPTS_WRITE_AHEAD_TIMEOUT_MS = 2000

/** How long an outcome waits for its attempt's taking back to be stored; past it, the
 *  outcome is told anyway and the write keeps being tried. */
export const SEND_ATTEMPTS_SETTLE_TIMEOUT_MS = 2000

/** How long the first retry of a write that failed waits, and the longest any waits; each
 *  waits twice as long as the one before. */
export const SEND_ATTEMPTS_RETRY_DELAY_MS = 500
export const SEND_ATTEMPTS_RETRY_MAX_DELAY_MS = 30_000

/**
 * One account's attempts, by destination.
 * - `isRead`: whether what an earlier launch kept has been read back, waiting for it as
 *   long as a send may; a read that failed is read again.
 * - `get`: the attempt to a destination still waiting for its outcome.
 * - `destinations`: every destination an attempt is held for.
 * - `writeAhead`: stores the attempt a send is about to make, before it goes out. False
 *   when it could not be stored in time: the send must not go out, as an app closed with
 *   it in flight would leave the next launch nothing to look for.
 * - `settle`: takes an attempt back once its outcome is known, if it is still the one
 *   held for its destination, and resolves once that is stored or could not be in time.
 *   Waited for before the outcome is told, so an app closed on that outcome does not
 *   leave the attempt standing for the next launch.
 */
export type SendAttemptStore = {
  isRead: () => Promise<boolean>
  get: (destination: string) => CustodialSendAttempt | undefined
  destinations: () => ReadonlyArray<string>
  writeAhead: (destination: string, attempt: CustodialSendAttempt) => Promise<boolean>
  settle: (destination: string, idempotencyKey: string) => Promise<void>
}

type StoredRead = "pending" | "read" | "failed"

const noop = () => undefined

/**
 * Kept across app launches, not in memory alone: closing the app is the usual answer to
 * a send that hung or threw, and the send made after it would otherwise start from
 * nothing. Kept apart by account: an attempt another account made is not this one's to
 * look for, nor to be refused over.
 *
 * Nothing is written before what an earlier launch kept has been read back, since a write
 * would replace it with this launch's attempts alone; and no send goes out before then,
 * so there is nothing to write either. Writes queue behind each other and each stores the
 * attempts as they are when its turn comes. One that fails is tried again for as long as
 * the app runs, each time a little later.
 */
const createSendAttemptStore = (
  accountId: string,
  storage: SendAttemptStorage,
): SendAttemptStore => {
  const held = new Map<string, CustodialSendAttempt>()
  let storedRead: StoredRead = "pending"

  /** Nothing is held before the read answers, since nothing is written before it does. */
  const restore = (stored: Map<string, CustodialSendAttempt>) => {
    stored.forEach((attempt, destination) => held.set(destination, attempt))
    storedRead = "read"
  }
  const readBack = (): Promise<void> =>
    storage
      .load(accountId)
      .catch(() => storage.load(accountId))
      .then(restore, () => {
        storedRead = "failed"
      })
  let reading = readBack()

  const isRead = async (): Promise<boolean> => {
    if (storedRead === "failed") {
      storedRead = "pending"
      reading = readBack()
    }
    await withTimeout(reading, SEND_ATTEMPTS_READ_TIMEOUT_MS, "Send attempts read").then(
      noop,
      noop,
    )
    return storedRead === "read"
  }

  let writing: Promise<boolean> = Promise.resolve(true)
  const persist = (): Promise<boolean> => {
    const write = writing.then(() =>
      storage.save(accountId, new Map(held)).then(
        () => true,
        () => false,
      ),
    )
    writing = write
    return write
  }

  let retryDelayMs = SEND_ATTEMPTS_RETRY_DELAY_MS
  let isRetryPending = false
  /** Stores what is held, trying again until it is; resolves with how the first try went. */
  const keep = (): Promise<boolean> => {
    const write = persist()
    write.then((isStored) => {
      if (isStored) {
        retryDelayMs = SEND_ATTEMPTS_RETRY_DELAY_MS
        return
      }
      if (isRetryPending) return
      isRetryPending = true
      setTimeout(() => {
        isRetryPending = false
        keep()
      }, retryDelayMs)
      retryDelayMs = Math.min(retryDelayMs * 2, SEND_ATTEMPTS_RETRY_MAX_DELAY_MS)
    })
    return write
  }

  const writeAhead = async (
    destination: string,
    attempt: CustodialSendAttempt,
  ): Promise<boolean> => {
    if (storedRead !== "read") return false
    const previous = held.get(destination)
    held.set(destination, attempt)
    const isStored = await withTimeout(
      persist(),
      SEND_ATTEMPTS_WRITE_AHEAD_TIMEOUT_MS,
      "Send attempt write",
    ).catch(() => false)
    if (isStored) return true

    /** Not stored, so the send does not go out: what was held before stands again. */
    if (held.get(destination) === attempt) {
      if (previous) held.set(destination, previous)
      if (!previous) held.delete(destination)
    }
    keep()
    return false
  }

  const settle = async (destination: string, idempotencyKey: string): Promise<void> => {
    const isStillHeld = held.get(destination)?.idempotencyKey === idempotencyKey
    if (!isStillHeld) return
    held.delete(destination)
    await withTimeout(
      keep(),
      SEND_ATTEMPTS_SETTLE_TIMEOUT_MS,
      "Send attempt settle",
    ).then(noop, noop)
  }

  return {
    isRead,
    get: (destination) => held.get(destination),
    destinations: () => [...held.keys()],
    writeAhead,
    settle,
  }
}

const stores = new Map<string, SendAttemptStore>()

/** The store of an account's attempts, the same one for every send of this app launch;
 *  the first send of an account reads back what an earlier launch kept. */
export const sendAttemptStoreFor = (
  accountId: string,
  storage: SendAttemptStorage = deviceStorage,
): SendAttemptStore => {
  const known = stores.get(accountId)
  if (known) return known
  const store = createSendAttemptStore(accountId, storage)
  stores.set(accountId, store)
  return store
}
