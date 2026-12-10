/* eslint-disable camelcase */
import { isBlockedCountry } from "@app/hooks/use-device-location"

/**
 * The region check as Enhanced telemetry reports it (`sc_region_checked`, KB-27,
 * blink-wip#2147): closed values and booleans only, and never a country. GA4 derives
 * geography at collection, and the app never sends a country of its own.
 */
export const ScRegionOutcome = {
  Allowed: "allowed",
  Restricted: "restricted",
  /** A country this session needed did not resolve, and nothing that did resolve
   *  restricts. */
  Unknown: "unknown",
} as const

export type ScRegionOutcome = (typeof ScRegionOutcome)[keyof typeof ScRegionOutcome]

export type RegionCheckParams = {
  region_outcome: ScRegionOutcome
  dollar_balance_restricted: boolean
  transfer_restricted: boolean
}

/** The self-custodial lists each check reads, from remote config. */
export type RegionBlockLists = {
  sanctions: string[]
  dollarBalance: string[]
  transfer: string[]
}

/**
 * What one session resolved, each from a read made for that session. Undefined means the
 * read came back with no country, which is never filled in from a fallback: a fallback
 * country (the last session's, or the app's default) says nothing about where this
 * session runs.
 */
export type RegionCheckInputs = {
  /** The server's `regionCheck` country, which the sanctions check reads. */
  regionCountry: string | undefined
  /** The session's IP lookup, which the self-custodial feature gates read. */
  ipCountry: string | undefined
  lists: RegionBlockLists
}

/**
 * One session's region verdict.
 *
 * - `restricted` when a country that did resolve restricts: the sanctions check, or a
 *   feature gate. A restriction stands even when the other read came back empty.
 * - `unknown` when either read came back with no country and nothing restricts.
 * - `allowed` when both resolved and neither restricts.
 *
 * The two booleans are the feature gates on this session's IP country. An unresolved one
 * restricts nothing, as the self-custodial policy reads it.
 */
export const regionCheckOutcome = ({
  regionCountry,
  ipCountry,
  lists,
}: RegionCheckInputs): RegionCheckParams => {
  const isSanctioned = isBlockedCountry(regionCountry, lists.sanctions)
  const dollarBalance = isBlockedCountry(ipCountry, lists.dollarBalance)
  const transfer = isBlockedCountry(ipCountry, lists.transfer)

  const regionOutcome = (() => {
    if (isSanctioned || dollarBalance || transfer) return ScRegionOutcome.Restricted
    if (!regionCountry || !ipCountry) return ScRegionOutcome.Unknown
    return ScRegionOutcome.Allowed
  })()

  return {
    region_outcome: regionOutcome,
    dollar_balance_restricted: dollarBalance,
    transfer_restricted: transfer,
  }
}
