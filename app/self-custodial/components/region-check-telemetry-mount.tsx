import React, { useEffect, useState, useSyncExternalStore } from "react"

import { ApolloClient, useApolloClient } from "@apollo/client"
import { useFeatureFlags, useRemoteConfig } from "@app/config/feature-flags-context"
import { RegionCheckDocument, RegionCheckQuery } from "@app/graphql/generated"
import { AccountMode } from "@app/types/account"
import {
  getIpCountryLookupGeneration,
  resolveIpCountryCodeCached,
  subscribeToIpCountryLookup,
} from "@app/utils/ip-country-lookup"

import { useSelfCustodialAccountMode } from "../hooks/use-self-custodial-account-mode"
import { useSparkNetwork } from "../hooks/use-spark-network"
import { measurementGeneration, measureOnce, ScEvent } from "../measurement"
import { regionCheckOutcome } from "../region-check-outcome"

/** The server's country for this session, or undefined when it resolved none or could
 *  not be reached. Never served from a cache: the answer follows the connection. Never
 *  merged into a request already in flight either: Apollo joins identical queries by
 *  default, and the one in flight may be the previous session's. */
const fetchRegionCountry = (client: ApolloClient<object>): Promise<string | undefined> =>
  client
    .query<RegionCheckQuery>({
      query: RegionCheckDocument,
      fetchPolicy: "no-cache",
      context: { queryDeduplication: false },
    })
    .then(({ data }) => data?.regionCheck?.countryCode ?? undefined)
    .catch(() => undefined)

type SessionCountries = {
  /** The session, account and network the reads were made for. */
  sessionKey: string
  regionCountry: string | undefined
  ipCountry: string | undefined
}

/**
 * Reports the region check once per session per account (`sc_region_checked`, KB-27,
 * blink-wip#2147).
 *
 * The verdict is worked out from reads made for this session, not taken from the
 * restriction hooks. Those keep showing the previous session's verdict while a new
 * session's reads are in flight, and they fill an unresolved country with a fallback.
 * Both are right for the UI but would make this event report a verdict this session never
 * resolved. Each session start (the IP lookup generation) or account switch starts its
 * own reads, and only reads made for the current session are reported.
 *
 * The IP read is the session's shared lookup, so it adds no request. The `regionCheck`
 * read is a second, uncached request beside the sanctions provider's: that provider
 * shows no refetch as pending, so its answer cannot be told apart from the previous
 * session's.
 *
 * `measureOnce` keeps Incognito, an unset mode and custodial silent, and drops an event
 * whose context ends before it is delivered.
 */
const RegionCheckReporter: React.FC = () => {
  const client = useApolloClient()
  const {
    selfCustodialCreationBlockedCountries,
    selfCustodialDollarBalanceBlockedCountries,
    selfCustodialTransferBlockedCountries,
  } = useRemoteConfig()
  const { remoteConfigReady } = useFeatureFlags()
  const { activeAccountId } = useSelfCustodialAccountMode()
  const network = useSparkNetwork()
  const ipGeneration = useSyncExternalStore(
    subscribeToIpCountryLookup,
    getIpCountryLookupGeneration,
  )
  const sessionKey = `${ipGeneration}:${activeAccountId}:${network}`
  const [countries, setCountries] = useState<SessionCountries | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([resolveIpCountryCodeCached(), fetchRegionCountry(client)]).then(
      ([ipCountry, regionCountry]) => {
        if (active) setCountries({ sessionKey, regionCountry, ipCountry })
      },
    )
    return () => {
      active = false
    }
  }, [client, sessionKey])

  useEffect(() => {
    /** An empty list mid-fetch would read as a country nothing restricts. */
    if (!remoteConfigReady || countries?.sessionKey !== sessionKey) return
    measureOnce(
      `region:${measurementGeneration()}:${ipGeneration}`,
      ScEvent.RegionChecked,
      regionCheckOutcome({
        regionCountry: countries.regionCountry,
        ipCountry: countries.ipCountry,
        lists: {
          sanctions: selfCustodialCreationBlockedCountries,
          dollarBalance: selfCustodialDollarBalanceBlockedCountries,
          transfer: selfCustodialTransferBlockedCountries,
        },
      }),
    )
  }, [
    countries,
    sessionKey,
    ipGeneration,
    remoteConfigReady,
    selfCustodialCreationBlockedCountries,
    selfCustodialDollarBalanceBlockedCountries,
    selfCustodialTransferBlockedCountries,
  ])

  return null
}

/** Mounted only for an Enhanced account, so this adds no location lookup to a custodial,
 *  Incognito or unset session: in Incognito no lookup may run at all. */
export const RegionCheckTelemetryMount: React.FC = () => {
  const { accountMode } = useSelfCustodialAccountMode()
  return accountMode === AccountMode.Enhanced ? <RegionCheckReporter /> : null
}
