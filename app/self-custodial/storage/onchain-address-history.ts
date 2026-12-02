import AsyncStorage from "@react-native-async-storage/async-storage"
import { address as bitcoinAddress } from "bitcoinjs-lib"

import { recordAppError } from "@app/utils/error-reporting"

/**
 * Every on-chain address the receive screen handed out, per account, newest last. Kept
 * under its own key, so a failed read or a malformed record of the current address never
 * takes it along. Only `saveIssuedOnchainAddress` adds to it, in step with the record.
 */
const historyKeyFor = (accountId: string) =>
  `selfCustodialOnchainAddressHistory:${accountId}`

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

/** Whether `address` is one of `addresses`, written in any case a bech32 address allows. */
export const includesAddress = (
  addresses: readonly string[],
  address: string,
): boolean => {
  const target = normalizeAddress(address)
  return addresses.some((known) => normalizeAddress(known) === target)
}

/** Unparseable contents read as an empty history, which the next address replaces. */
const parseAddressHistory = (raw: string | null): string[] => {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === "string")
  } catch {
    return []
  }
}

/** `ok: false` is a failed read, where the history may still be there. Never throws. */
type AddressHistoryRead = { ok: true; addresses: string[] } | { ok: false }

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

/** The account's history, empty when it cannot be read. Never throws. */
export const loadAddressHistory = async (accountId: string): Promise<string[]> => {
  const read = await readAddressHistory(accountId)
  return read.ok ? read.addresses : []
}

/**
 * Adds `addresses` to the history in order, the last one newest, in one read and one
 * write. A failed read writes nothing, so the history is never replaced by a shorter one.
 * Never throws.
 */
export const appendToAddressHistory = async (
  accountId: string,
  addresses: readonly string[],
): Promise<void> => {
  const read = await readAddressHistory(accountId)
  if (!read.ok) return
  // Kept in one form, so the same address can never sit in the history twice.
  const merged = addresses
    .map(normalizeAddress)
    .reduce(mergeAddressHistory, read.addresses)
  const isUnchanged =
    merged.length === read.addresses.length &&
    merged.every((known, index) => known === read.addresses[index])
  if (isUnchanged) return
  try {
    await AsyncStorage.setItem(historyKeyFor(accountId), JSON.stringify(merged))
  } catch (err) {
    // Only costs these addresses being recognised as the wallet's own on the send screen.
    recordAppError(
      err instanceof Error
        ? err
        : new Error(`Onchain address history write failed: ${err}`),
    )
  }
}
