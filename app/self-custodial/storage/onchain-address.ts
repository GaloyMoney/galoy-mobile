import AsyncStorage from "@react-native-async-storage/async-storage"
import { address as bitcoinAddress } from "bitcoinjs-lib"

import {
  NormalizedTransaction,
  PaymentType,
  TransactionDirection,
} from "@app/types/transaction"
import { recordAppError } from "@app/utils/error-reporting"

const keyFor = (accountId: string) => `selfCustodialOnchainAddress:${accountId}`
const historyKeyFor = (accountId: string) =>
  `selfCustodialOnchainAddressHistory:${accountId}`

/**
 * The on-chain address we last handed out, plus a snapshot of the wallet's on-chain
 * receive history at that moment.
 *
 * The Spark SDK never reports which address a deposit landed on, so we infer reuse:
 * if the newest on-chain receipt is no longer the one recorded here, money came in
 * since we issued the address and it must be rotated.
 */
export type IssuedOnchainAddress = {
  address: string
  depositMarker: string | null
  /**
   * Ids (`txid:vout`) of unclaimed deposits we have already rotated for. A deposit
   * that is still waiting to be claimed never reaches `listPayments`, so the marker
   * above cannot see it — this list is how the fee-gated case moves us off an address.
   *
   * It only ever grows (capped below): `listPendingDeposits` resolves to an empty
   * array both when there is nothing pending and when the listing failed or has not
   * run yet, so dropping ids to match it would rotate again for deposits we already
   * handled.
   */
  seenPendingDepositIds?: string[]
}

/**
 * Enough ids that a wallet would need 50+ unclaimed deposits between two visits to
 * the receive screen before the oldest falls off — and falling off costs one needless
 * rotation, never a missed one.
 */
const SEEN_PENDING_DEPOSIT_LIMIT = 50

/**
 * Newest-last union of what we knew and what we can see now, capped from the front.
 */
export const mergeSeenPendingDepositIds = (
  stored: string[] | undefined,
  current: string[],
): string[] => {
  const merged = [...(stored ?? [])]
  for (const id of current) {
    if (!merged.includes(id)) merged.push(id)
  }
  return merged.slice(-SEEN_PENDING_DEPOSIT_LIMIT)
}

/**
 * Enough addresses to cover a long run of deposits. One that falls off is only no
 * longer recognised as the wallet's own, which costs a self-send its fees.
 */
const ADDRESS_HISTORY_LIMIT = 50

/**
 * The history after handing out `address`: newest last, capped from the front. An
 * address handed out again moves to the end instead of appearing twice.
 */
export const mergeAddressHistory = (
  history: readonly string[],
  address: string,
): string[] =>
  [...history.filter((known) => known !== address), address].slice(-ADDRESS_HISTORY_LIMIT)

const isIssuedOnchainAddress = (value: unknown): value is IssuedOnchainAddress => {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  if (typeof candidate.address !== "string") return false
  return candidate.depositMarker === null || typeof candidate.depositMarker === "string"
}

/**
 * A malformed `seenPendingDepositIds` degrades to "none seen" rather than rejecting the
 * whole record: an unreadable record reads as "no address issued yet", which would turn
 * the reuse detection off entirely.
 */
const readStringList = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === "string")
  return items.length > 0 ? items : undefined
}

/**
 * The id of the newest incoming on-chain transaction, or null when there are none.
 * `allTransactions` arrives newest-first from the wallet provider.
 */
export const latestOnchainReceiptId = (
  transactions: readonly NormalizedTransaction[],
): string | null =>
  transactions.find(
    (tx) =>
      tx.paymentType === PaymentType.Onchain &&
      tx.direction === TransactionDirection.Receive,
  )?.id ?? null

/**
 * The stored record, or null when there is none (or it is malformed, which the next save
 * replaces). `ok: false` is a failed read: the record may exist, so nothing can be said
 * about whether an address is new. Never throws.
 */
export type IssuedOnchainAddressRead =
  | { ok: true; issued: IssuedOnchainAddress | null }
  | { ok: false }

export const readIssuedOnchainAddress = async (
  accountId: string,
): Promise<IssuedOnchainAddressRead> => {
  try {
    const raw = await AsyncStorage.getItem(keyFor(accountId))
    if (!raw) return { ok: true, issued: null }
    const parsed: unknown = JSON.parse(raw)
    if (!isIssuedOnchainAddress(parsed)) return { ok: true, issued: null }
    return {
      ok: true,
      issued: {
        address: parsed.address,
        depositMarker: parsed.depositMarker,
        seenPendingDepositIds: readStringList(parsed.seenPendingDepositIds),
      },
    }
  } catch (err) {
    recordAppError(
      err instanceof Error
        ? err
        : new Error(`Issued onchain address read failed: ${err}`),
    )
    return { ok: false }
  }
}

/** A missing or unreadable record means "no address issued yet" — never throws. */
export const loadIssuedOnchainAddress = async (
  accountId: string,
): Promise<IssuedOnchainAddress | null> => {
  const read = await readIssuedOnchainAddress(accountId)
  return read.ok ? read.issued : null
}

/**
 * Whether `address` decodes as bech32 or bech32m, on any network. Decoded with
 * bitcoinjs-lib, the library the destination parser validates addresses with.
 */
const isBech32Address = (address: string): boolean => {
  try {
    bitcoinAddress.fromBech32(address)
    return true
  } catch {
    return false
  }
}

/**
 * Bech32 addresses are case-insensitive (a QR may carry one in upper case); base58
 * addresses are not, and are compared as they are.
 */
const normalizeAddress = (address: string): string =>
  isBech32Address(address) ? address.toLowerCase() : address

/**
 * Every address handed out, kept under its own key so that a failed read or a malformed
 * record of the current address never takes it along. Unparseable contents read as an
 * empty history, which the next address replaces; `ok: false` is a failed read, where
 * the history may still be there. Never throws.
 */
type AddressHistoryRead = { ok: true; addresses: string[] } | { ok: false }

const parseAddressHistory = (raw: string | null): string[] => {
  if (!raw) return []
  try {
    return readStringList(JSON.parse(raw)) ?? []
  } catch {
    return []
  }
}

const readAddressHistory = async (accountId: string): Promise<AddressHistoryRead> => {
  try {
    const raw = await AsyncStorage.getItem(historyKeyFor(accountId))
    return { ok: true, addresses: parseAddressHistory(raw) }
  } catch (err) {
    recordAppError(
      err instanceof Error
        ? err
        : new Error(`Onchain address history read failed: ${err}`),
    )
    return { ok: false }
  }
}

/**
 * Adds `address` to the account's history of handed-out addresses. A failed read
 * writes nothing, so the history is never replaced by a shorter one. Never throws.
 */
export const recordIssuedOnchainAddress = async (
  accountId: string,
  address: string,
): Promise<void> => {
  const read = await readAddressHistory(accountId)
  if (!read.ok) return
  // Kept in one form, so the same address can never sit in the history twice.
  const normalized = normalizeAddress(address)
  const isAlreadyNewest = read.addresses[read.addresses.length - 1] === normalized
  if (isAlreadyNewest) return
  try {
    await AsyncStorage.setItem(
      historyKeyFor(accountId),
      JSON.stringify(mergeAddressHistory(read.addresses, normalized)),
    )
  } catch (err) {
    // Only costs this address being recognised as the wallet's own on the send screen.
    recordAppError(
      err instanceof Error
        ? err
        : new Error(`Onchain address history write failed: ${err}`),
    )
  }
}

/**
 * Whether `address` is one this app handed out for the account: the history, plus the
 * record's current address, which also covers one handed out before the history was
 * kept. What cannot be read answers false, and the send goes ahead as it would have
 * without the check. Never throws.
 */
export const isIssuedOnchainAddressOf = async (
  accountId: string,
  address: string,
): Promise<boolean> => {
  const [issued, history] = await Promise.all([
    loadIssuedOnchainAddress(accountId),
    readAddressHistory(accountId),
  ])
  const historyAddresses = history.ok ? history.addresses : []
  const ownAddresses = issued ? [issued.address, ...historyAddresses] : historyAddresses
  const target = normalizeAddress(address)
  return ownAddresses.some((own) => normalizeAddress(own) === target)
}

/** Whether the record was written. Never throws. */
export const saveIssuedOnchainAddress = async (
  accountId: string,
  value: IssuedOnchainAddress,
): Promise<boolean> => {
  try {
    await AsyncStorage.setItem(keyFor(accountId), JSON.stringify(value))
    return true
  } catch (err) {
    // A failed write only costs us a rotation on the next visit; the address on
    // screen is still valid, so this must not surface to the user.
    recordAppError(
      err instanceof Error
        ? err
        : new Error(`Issued onchain address write failed: ${err}`),
    )
    return false
  }
}
