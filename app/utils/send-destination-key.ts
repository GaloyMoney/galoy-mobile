/**
 * Bech32 and bech32m, the encoding of invoices, Spark addresses, segwit bitcoin addresses
 * and bech32 LNURLs: a human-readable part, the separator 1, then data drawn from a
 * 32-character alphabet, all in one case. The case carries no meaning, and a QR code
 * often carries them upper case.
 */
const BECH32 = /^[a-z0-9]+1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]+$/

/** A Lightning address: a user, then @, then the domain that serves it, a host name and
 *  nothing more, so a URL's path is never taken for one. */
const LIGHTNING_ADDRESS = /^([^@\s/]+)@([a-zA-Z0-9.-]+)$/

/**
 * A send's destination as the stores of lost sends know it. A bech32 destination pasted
 * lower case and scanned upper case is one, so it is lowercased, and so is a Lightning
 * address's domain, which names its server in any case. Nothing else is: a base58
 * address, a URL path or a Lightning address user can name another recipient in another
 * case, and two recipients merged into one would let a payment to the first be reported
 * as a send to the second.
 */
export const destinationKeyOf = (destination: string): string => {
  const trimmed = destination.trim()
  const lower = trimmed.toLowerCase()
  const isOneCase = trimmed === lower || trimmed === trimmed.toUpperCase()
  const isBech32 = isOneCase && BECH32.test(lower)
  if (isBech32) return lower
  const lightningAddress = LIGHTNING_ADDRESS.exec(trimmed)
  if (!lightningAddress) return trimmed
  const [, user, domain] = lightningAddress
  return `${user}@${domain.toLowerCase()}`
}
