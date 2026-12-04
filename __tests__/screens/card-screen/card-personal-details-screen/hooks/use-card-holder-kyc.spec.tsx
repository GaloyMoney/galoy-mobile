/**
 * The KYC details against Apollo and the app's real cache, where what matters is what
 * the cache keeps: AsyncStorage holds it in plaintext.
 */
import React from "react"
import { MockedProvider, MockedResponse } from "@apollo/client/testing"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { createCache } from "@app/graphql/cache"
import { stripUnpersistableEntries } from "@app/graphql/cache-persistence"
import { CardHolderKycDocument } from "@app/graphql/generated"
import { useCardHolderKyc } from "@app/screens/card-screen/card-personal-details-screen/hooks/use-card-holder-kyc"

const DATE_OF_BIRTH = "1990-01-15"
const ADDRESS = {
  __typename: "CardholderAddress",
  line1: "123 Canary Street",
  line2: null,
  city: "Miami",
  region: "FL",
  postalCode: "33101",
  countryCode: "US",
}

const request = { query: CardHolderKycDocument, variables: { cardId: "card-1" } }

const answer = (
  dateOfBirth: string | null,
  address: typeof ADDRESS | null,
): MockedResponse => ({
  request,
  result: { data: { cardHolder: { __typename: "CardHolder", dateOfBirth, address } } },
})

/** A failed request; a delay longer than waitFor's poll keeps a retry's loading in view. */
const failure = (delay = 0): MockedResponse => ({
  request,
  error: new Error("Network request failed"),
  delay,
})

const renderKyc = (mocks: MockedResponse[], cardId?: string) => {
  const cache = createCache()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MockedProvider mocks={mocks} cache={cache}>
      {children}
    </MockedProvider>
  )
  return { cache, ...renderHook(() => useCardHolderKyc(cardId), { wrapper }) }
}

const renderKycForCard = (mocks: MockedResponse[]) => renderKyc(mocks, "card-1")

describe("useCardHolderKyc", () => {
  it("is loading, with nothing to show, until the issuer answers", () => {
    const { result } = renderKycForCard([answer(DATE_OF_BIRTH, ADDRESS)])

    expect(result.current.loading).toBe(true)
    expect(result.current.hasFailed).toBe(false)
    expect(result.current.dateOfBirth).toBeNull()
    expect(result.current.address).toBeNull()
  })

  it("returns the date of birth and address the issuer keeps", async () => {
    const { result } = renderKycForCard([answer(DATE_OF_BIRTH, ADDRESS)])

    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.dateOfBirth).toBe(DATE_OF_BIRTH)
    expect(result.current.address).toEqual(ADDRESS)
    expect(result.current.hasFailed).toBe(false)
  })

  it("has neither when the issuer keeps none", async () => {
    const { result } = renderKycForCard([answer(null, null)])

    await waitFor(() => expect(result.current.loading).toBe(false))

    expect(result.current.dateOfBirth).toBeNull()
    expect(result.current.address).toBeNull()
    expect(result.current.hasFailed).toBe(false)
  })

  it("reports a failed request, and a retry that answers clears it", async () => {
    const { result } = renderKycForCard([failure(), answer(DATE_OF_BIRTH, ADDRESS)])

    await waitFor(() => expect(result.current.hasFailed).toBe(true))
    expect(result.current.dateOfBirth).toBeNull()

    act(() => result.current.retry())

    await waitFor(() => expect(result.current.dateOfBirth).toBe(DATE_OF_BIRTH))
    expect(result.current.hasFailed).toBe(false)
  })

  it("reports a retry that fails again", async () => {
    const { result } = renderKycForCard([failure(), failure(200)])

    await waitFor(() => expect(result.current.hasFailed).toBe(true))
    act(() => result.current.retry())

    await waitFor(() => expect(result.current.loading).toBe(true))
    expect(result.current.hasFailed).toBe(false)
    await waitFor(() => expect(result.current.hasFailed).toBe(true))
    expect(result.current.loading).toBe(false)
  })

  it("asks for nothing without a card", () => {
    const { result } = renderKyc([])

    expect(result.current.loading).toBe(false)
    expect(result.current.hasFailed).toBe(false)
  })

  it("keeps the date of birth and address out of what is persisted to disk", async () => {
    const { result, cache } = renderKycForCard([answer(DATE_OF_BIRTH, ADDRESS)])

    await waitFor(() => expect(result.current.dateOfBirth).toBe(DATE_OF_BIRTH))

    const persisted = stripUnpersistableEntries(JSON.stringify(cache.extract()))
    expect(persisted).not.toContain(DATE_OF_BIRTH)
    expect(persisted).not.toContain(ADDRESS.line1)
  })
})
