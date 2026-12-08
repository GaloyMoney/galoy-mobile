import AsyncStorage from "@react-native-async-storage/async-storage"
import { ACCESSIBLE } from "react-native-keychain"

import { decryptAesGcm, encryptAesGcm, generateRandomHexKey } from "@app/utils/crypto"
import { recordAppError } from "@app/utils/error-reporting"
import { secureRead, secureRemove, secureWrite } from "@app/utils/storage/secure-store"

/**
 * A self-custodial account's payment labels: one AES-GCM encrypted map per account in
 * app storage, its key in the keychain on this device only. The keychain holds one small
 * key, not a list that grows with every payment, and the label text is never on disk in
 * the clear.
 *
 * The key is never synced or restored elsewhere, so the labels survive app updates but not
 * a reinstall, and never show on another device. They are deliberately left out of the
 * recovery bundle and cloud backups.
 */

const fileKeyFor = (accountId: string) => `selfCustodialTransactionLabels:${accountId}`
const keySlotFor = (accountId: string) => `selfCustodialTransactionLabelsKey:${accountId}`

export type TransactionLabels = Record<string, string>

type EncryptedLabels = { iv: string; data: string }

const isEncryptedLabels = (value: unknown): value is EncryptedLabels =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>).iv === "string" &&
  typeof (value as Record<string, unknown>).data === "string"

const isTransactionLabels = (value: unknown): value is TransactionLabels =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((label) => typeof label === "string")

const toError = (err: unknown, what: string) =>
  err instanceof Error ? err : new Error(`${what}: ${err}`)

/**
 * `unavailable` covers both a keychain that can't be read yet (before the first unlock)
 * and a file that won't decrypt. Neither may be written over: the key or the labels could
 * still be there and readable later.
 */
type LabelsRead =
  | { status: "ok"; labels: TransactionLabels; key: string | undefined }
  | { status: "unavailable" }

const readWithKey = async (accountId: string): Promise<LabelsRead> => {
  const key = await secureRead(keySlotFor(accountId))
  if (key.status === "failed") return { status: "unavailable" }

  let raw: string | null
  try {
    raw = await AsyncStorage.getItem(fileKeyFor(accountId))
  } catch (err) {
    recordAppError(toError(err, "Transaction labels read failed"))
    return { status: "unavailable" }
  }

  if (key.status === "absent") {
    // A file without its key is unreadable for good (a reinstall on iOS keeps app
    // storage only through a restore): drop it, and the next label starts a fresh key.
    if (raw !== null) await AsyncStorage.removeItem(fileKeyFor(accountId)).catch(() => {})
    return { status: "ok", labels: {}, key: undefined }
  }

  if (raw === null) return { status: "ok", labels: {}, key: key.value }

  try {
    const stored: unknown = JSON.parse(raw)
    if (!isEncryptedLabels(stored)) throw new Error("Transaction labels file malformed")
    const labels: unknown = JSON.parse(decryptAesGcm({ ...stored, key: key.value }))
    if (!isTransactionLabels(labels)) throw new Error("Transaction labels malformed")
    return { status: "ok", labels, key: key.value }
  } catch (err) {
    recordAppError(toError(err, "Transaction labels decrypt failed"))
    return { status: "unavailable" }
  }
}

/**
 * What this session has read, by account. The keychain read behind every first read
 * takes a noticeable moment on Android, so a details screen draws its label from here
 * instead of waiting. Every write keeps it in step, and the wallet's removal drops it.
 * Only a readable result is kept, so an unavailable one is tried again next time. The
 * key is never kept: a write reads it from the keychain again.
 */
const cache = new Map<string, TransactionLabels>()
const pendingReads = new Map<string, Promise<LabelsRead>>()

const readCached = (accountId: string): Promise<LabelsRead> => {
  const cached = cache.get(accountId)
  if (cached) return Promise.resolve({ status: "ok", labels: cached, key: undefined })

  const pending = pendingReads.get(accountId)
  if (pending) return pending

  const read: Promise<LabelsRead> = readWithKey(accountId).then((result) => {
    // A write or a removal while this was reading has made it stale: keep nothing.
    if (pendingReads.get(accountId) !== read) return result
    pendingReads.delete(accountId)
    if (result.status === "ok") cache.set(accountId, result.labels)
    return result
  })
  pendingReads.set(accountId, read)
  return read
}

/** The account's labels, or undefined when they can't be read right now. Never throws. */
export const readTransactionLabels = async (
  accountId: string,
): Promise<TransactionLabels | undefined> => {
  const read = await readCached(accountId)
  return read.status === "ok" ? read.labels : undefined
}

/** The account's labels if this session has read them already, without waiting. */
export const peekTransactionLabels = (accountId: string): TransactionLabels | undefined =>
  cache.get(accountId)

/** Reads the account's labels ahead of time, so the first details screen has them. */
export const preloadTransactionLabels = (accountId: string): Promise<void> =>
  readCached(accountId).then(() => {})

export const resetTransactionLabelsCacheForTests = (): void => {
  cache.clear()
  pendingReads.clear()
}

/** One write at a time per account, so two quick edits can't land over each other. */
const writeQueues = new Map<string, Promise<unknown>>()

const enqueue = <T>(accountId: string, task: () => Promise<T>): Promise<T> => {
  const previous = writeQueues.get(accountId) ?? Promise.resolve()
  const next = previous.then(task, task)
  writeQueues.set(
    accountId,
    next.catch(() => {}),
  )
  return next
}

/**
 * Stores `label` for `txId`, or removes it when empty. Whether it was stored; never
 * throws. Expects a sanitised label.
 */
export const writeTransactionLabel = (
  accountId: string,
  txId: string,
  label: string,
): Promise<boolean> =>
  enqueue(accountId, async () => {
    const read = await readWithKey(accountId)
    if (read.status === "unavailable") return false

    const labels = { ...read.labels }
    if (label) labels[txId] = label
    else delete labels[txId]

    try {
      let key = read.key
      if (!key) {
        if (!label) return true
        key = generateRandomHexKey()
        const written = await secureWrite(
          keySlotFor(accountId),
          key,
          ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        )
        if (!written) return false
      }
      const encrypted = encryptAesGcm(JSON.stringify(labels), key)
      await AsyncStorage.setItem(fileKeyFor(accountId), JSON.stringify(encrypted))
      pendingReads.delete(accountId)
      cache.set(accountId, labels)
      return true
    } catch (err) {
      recordAppError(toError(err, "Transaction labels write failed"))
      return false
    }
  })

const forget = (accountId: string) => {
  cache.delete(accountId)
  pendingReads.delete(accountId)
}

/**
 * Erases the account's labels and their key, when the wallet leaves the device. Queued
 * behind any write still landing, so a save in flight can't bring them back after it.
 */
export const removeTransactionLabels = (accountId: string): Promise<void> => {
  forget(accountId)
  return enqueue(accountId, async () => {
    forget(accountId)
    await AsyncStorage.removeItem(fileKeyFor(accountId))
    await secureRemove(keySlotFor(accountId))
  })
}
