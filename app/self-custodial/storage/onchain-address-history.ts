import AsyncStorage from "@react-native-async-storage/async-storage"
import { address as bitcoinAddress } from "bitcoinjs-lib"

import { recordAppError } from "@app/utils/error-reporting"

import { loadIssuedOnchainAddress, readStringList } from "./onchain-address"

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
