/* eslint-disable camelcase */
import React from "react"
import axios from "axios"
import { act, render } from "@testing-library/react-native"
import { it } from "@jest/globals"
import {
  ApolloClient,
  ApolloLink,
  ApolloProvider,
  InMemoryCache,
  Observable,
} from "@apollo/client"

// React 19 react-test-renderer calls window.dispatchEvent for error
// reporting which doesn't exist in React Native jest environment.
if (typeof window !== "undefined" && !window.dispatchEvent) {
  window.dispatchEvent = jest.fn()
}

import { RegionCheckTelemetryMount } from "@app/self-custodial/components/region-check-telemetry-mount"
import { AccountMode } from "@app/types/account"
import {
  getIpCountryLookupGeneration,
  resetIpCountryLookup,
} from "@app/utils/ip-country-lookup"

/**
 * The IP lookup and the `regionCheck` query run for real here: the session lookup module
 * over a mocked HTTP layer, and an Apollo client over a link the test answers by hand. A
 * foreground is the real `resetIpCountryLookup`, so nothing here stands in for the pending
 * state the restriction hooks fail to show.
 */
jest.mock("axios")
jest.mock("@app/utils/error-logging", () => ({ reportError: jest.fn() }))
const mockedAxios = axios as jest.Mocked<typeof axios>

const mockMeasureOnce = jest.fn()
let mockGeneration = 1
jest.mock("@app/self-custodial/measurement", () => ({
  ...jest.requireActual("@app/self-custodial/measurement"),
  measureOnce: (...args: unknown[]) => mockMeasureOnce(...args),
  measurementGeneration: () => mockGeneration,
}))

const mockLists = {
  selfCustodialCreationBlockedCountries: ["CU"],
  selfCustodialDollarBalanceBlockedCountries: ["AR"],
  selfCustodialTransferBlockedCountries: ["VE"],
}
const mockFlags = { remoteConfigReady: true }
jest.mock("@app/config/feature-flags-context", () => ({
  useRemoteConfig: () => mockLists,
  useFeatureFlags: () => mockFlags,
}))

const mockAccount = {
  activeAccountId: "sc-1" as string | null,
  accountMode: AccountMode.Enhanced as AccountMode | null,
}
jest.mock("@app/self-custodial/hooks/use-self-custodial-account-mode", () => ({
  useSelfCustodialAccountMode: () => mockAccount,
}))

jest.mock("@app/self-custodial/hooks/use-spark-network", () => ({
  useSparkNetwork: () => 0,
}))

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
const deferred = <T,>(): Deferred<T> => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** Every IP lookup request waits on the current answer; undefined fails it. */
let ipAnswer = deferred<string | undefined>()
/** Every `regionCheck` request waits on the current answer; null resolves no country,
 *  and an Error fails the request. */
let regionAnswer = deferred<string | null | Error>()

const answerIp = (country: string | undefined) => ipAnswer.resolve(country)
const answerRegion = (country: string | null | Error) => regionAnswer.resolve(country)

let regionRequests = 0
const link = new ApolloLink(
  () =>
    new Observable((observer) => {
      regionRequests += 1
      regionAnswer.promise.then((countryCode) => {
        if (countryCode instanceof Error) {
          observer.error(countryCode)
          return
        }
        observer.next({
          data: {
            regionCheck: {
              __typename: "RegionCheck",
              countryCode,
              custodialCreationAllowed: true,
              restricted: false,
            },
          },
        })
        observer.complete()
      })
    }),
)
const client = new ApolloClient({ link, cache: new InMemoryCache() })

const Mount: React.FC = () => (
  <ApolloProvider client={client}>
    <RegionCheckTelemetryMount />
  </ApolloProvider>
)

/** Lets every pending promise and the renders they cause land. */
const flush = () =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
  })

const reported = () =>
  mockMeasureOnce.mock.calls.map(([key, event, params]) => ({ key, event, params }))

const keyFor = (generation: number) =>
  `region:${generation}:${getIpCountryLookupGeneration()}`

/** A foreground: the app drops the session lookup, and the reads start over. */
const newSession = (): void => {
  ipAnswer = deferred()
  regionAnswer = deferred()
  act(() => resetIpCountryLookup())
}

describe("RegionCheckTelemetryMount", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGeneration = 1
    mockFlags.remoteConfigReady = true
    Object.assign(mockAccount, {
      activeAccountId: "sc-1",
      accountMode: AccountMode.Enhanced,
    })
    regionRequests = 0
    ipAnswer = deferred()
    regionAnswer = deferred()
    mockedAxios.get.mockImplementation(() =>
      ipAnswer.promise.then((country) => {
        if (!country) throw new Error("offline")
        return { data: { country } }
      }),
    )
    /** Each test starts a session of its own, so no lookup carries over between them. */
    resetIpCountryLookup()
  })

  it.each([
    {
      $label: "allowed",
      region: "SV",
      ip: "SV",
      params: {
        region_outcome: "allowed",
        dollar_balance_restricted: false,
        transfer_restricted: false,
      },
    },
    {
      $label: "sanctioned",
      region: "CU",
      ip: "SV",
      params: {
        region_outcome: "restricted",
        dollar_balance_restricted: false,
        transfer_restricted: false,
      },
    },
    {
      $label: "gated",
      region: "SV",
      ip: "VE",
      params: {
        region_outcome: "restricted",
        dollar_balance_restricted: false,
        transfer_restricted: true,
      },
    },
  ])("reports a $label session once, from both reads", async ({ region, ip, params }) => {
    render(<Mount />)
    answerRegion(region)
    answerIp(ip)
    await flush()

    expect(reported()).toEqual([{ key: keyFor(1), event: "sc_region_checked", params }])
  })

  it("reports unknown, not allowed, when the IP lookup resolves no country", async () => {
    /** The restriction hooks would show the app's fallback country here and read it as
     *  determined. */
    render(<Mount />)
    answerRegion("SV")
    answerIp(undefined)
    await flush()

    expect(mockedAxios.get).toHaveBeenCalled()
    expect(reported()).toEqual([
      {
        key: keyFor(1),
        event: "sc_region_checked",
        params: {
          region_outcome: "unknown",
          dollar_balance_restricted: false,
          transfer_restricted: false,
        },
      },
    ])
  })

  it("reports unknown when the server resolves no country", async () => {
    render(<Mount />)
    answerRegion(null)
    answerIp("SV")
    await flush()

    expect(reported()[0].params.region_outcome).toBe("unknown")
  })

  it("reports unknown when the server cannot be reached", async () => {
    render(<Mount />)
    answerRegion(new Error("Network request failed"))
    answerIp("SV")
    await flush()

    expect(reported()).toEqual([
      expect.objectContaining({
        key: keyFor(1),
        params: expect.objectContaining({ region_outcome: "unknown" }),
      }),
    ])
  })

  it("waits for both reads, however long they take", async () => {
    render(<Mount />)
    answerIp("SV")
    await flush()
    await flush()
    expect(regionRequests).toBe(1)
    expect(mockMeasureOnce).not.toHaveBeenCalled()

    answerRegion("SV")
    await flush()

    expect(mockMeasureOnce).toHaveBeenCalledTimes(1)
  })

  it("reports a foreground session from its own reads, never the last session's verdict", async () => {
    render(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()
    const firstKey = keyFor(1)
    expect(reported().map(({ key }) => key)).toEqual([firstKey])

    newSession()
    await flush()
    /** Both reads went out again for the new session and are still in flight. */
    expect(regionRequests).toBe(2)
    expect(mockMeasureOnce).toHaveBeenCalledTimes(1)

    answerIp("AR")
    answerRegion("SV")
    await flush()

    expect(reported()).toEqual([
      expect.objectContaining({ key: firstKey }),
      {
        key: keyFor(1),
        event: "sc_region_checked",
        params: {
          region_outcome: "restricted",
          dollar_balance_restricted: true,
          transfer_restricted: false,
        },
      },
    ])
    expect(keyFor(1)).not.toBe(firstKey)
  })

  it("drops reads that land after their session has ended", async () => {
    render(<Mount />)
    const staleIp = ipAnswer
    const staleRegion = regionAnswer
    await flush()

    newSession()
    await flush()
    staleIp.resolve("AR")
    staleRegion.resolve("CU")
    await flush()
    expect(mockMeasureOnce).not.toHaveBeenCalled()

    answerIp("SV")
    answerRegion("SV")
    await flush()

    expect(reported()).toEqual([
      expect.objectContaining({
        key: keyFor(1),
        params: expect.objectContaining({ region_outcome: "allowed" }),
      }),
    ])
  })

  it("reports again for a new session with the same verdict", async () => {
    render(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()

    newSession()
    answerRegion("SV")
    answerIp("SV")
    await flush()

    expect(mockMeasureOnce).toHaveBeenCalledTimes(2)
    expect(new Set(reported().map(({ key }) => key)).size).toBe(2)
  })

  it("reads again for another Enhanced account in the same session", async () => {
    const view = render(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()

    mockAccount.activeAccountId = "sc-2"
    mockGeneration = 2
    view.rerender(<Mount />)
    await flush()

    expect(regionRequests).toBe(2)
    expect(reported().map(({ key }) => key)).toEqual([keyFor(1), keyFor(2)])
  })

  it("does not read or report again on a re-render with nothing changed", async () => {
    const view = render(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()

    view.rerender(<Mount />)
    await flush()

    expect(regionRequests).toBe(1)
    expect(mockMeasureOnce).toHaveBeenCalledTimes(1)
  })

  it("holds the report until the block lists have loaded", async () => {
    mockFlags.remoteConfigReady = false
    const view = render(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()
    expect(regionRequests).toBe(1)
    expect(mockMeasureOnce).not.toHaveBeenCalled()

    mockFlags.remoteConfigReady = true
    view.rerender(<Mount />)
    await flush()

    expect(mockMeasureOnce).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["Incognito", AccountMode.Anon],
    ["an unset mode", null],
  ])("makes no lookup at all in %s", async (_label, accountMode) => {
    mockAccount.accountMode = accountMode

    const view = render(<Mount />)
    await flush()

    expect(view.toJSON()).toBeNull()
    expect(regionRequests).toBe(0)
    expect(mockedAxios.get).not.toHaveBeenCalled()
    expect(mockMeasureOnce).not.toHaveBeenCalled()
  })

  it("drops reads in flight when the account leaves Enhanced", async () => {
    const view = render(<Mount />)
    await flush()
    expect(regionRequests).toBe(1)

    mockAccount.accountMode = AccountMode.Anon
    view.rerender(<Mount />)
    answerRegion("SV")
    answerIp("SV")
    await flush()

    expect(mockMeasureOnce).not.toHaveBeenCalled()
  })
})
