import jsSha256 from "js-sha256"
import {
  ApolloLink,
  execute,
  FetchResult,
  gql,
  HttpLink,
  Observable,
  toPromise,
} from "@apollo/client"
import { createPersistedQueryLink } from "@apollo/client/link/persisted-queries"

import { requestSignalContext, requestSignalLink } from "@app/graphql/request-signal-link"

const MUTATION = gql`
  mutation cardCollateralWithdraw {
    __typename
  }
`

const answer = (body: object) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  )

/** The app's last links, in its order: persisted queries, the signal, then HTTP. */
const chainWith = (fetch: jest.Mock) =>
  ApolloLink.from([
    createPersistedQueryLink({ sha256: jsSha256 as unknown as (q: string) => string }),
    requestSignalLink,
    new HttpLink({ uri: "https://api.test/graphql", fetch }),
  ])

const toObservable = (result: FetchResult) =>
  new Observable<FetchResult>((observer) => {
    observer.next(result)
    observer.complete()
  })

const signalsSent = (fetch: jest.Mock) =>
  fetch.mock.calls.map(([, init]: [string, RequestInit]) => init.signal)

describe("requestSignalLink", () => {
  it("fetches with the request's own signal, also when the full query is sent again", async () => {
    const fetch = jest
      .fn()
      .mockImplementationOnce(() =>
        answer({ errors: [{ message: "PersistedQueryNotFound" }] }),
      )
      .mockImplementationOnce(() => answer({ data: { __typename: "Mutation" } }))
    const { signal } = new AbortController()

    const result: FetchResult = await toPromise(
      execute(chainWith(fetch), {
        query: MUTATION,
        context: requestSignalContext(signal),
      }),
    )

    expect(result.data).toEqual({ __typename: "Mutation" })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(signalsSent(fetch)).toEqual([signal, signal])
  })

  it("keeps what else the request fetches with", async () => {
    const terminal = jest.fn(() => toObservable({ data: {} }))
    const { signal } = new AbortController()

    await toPromise(
      execute(ApolloLink.from([requestSignalLink, new ApolloLink(terminal)]), {
        query: MUTATION,
        context: { ...requestSignalContext(signal), fetchOptions: { method: "POST" } },
      }),
    )

    const [[operation]] = terminal.mock.calls as unknown as [
      [{ getContext: () => object }],
    ]
    expect(operation.getContext()).toMatchObject({
      fetchOptions: { method: "POST", signal },
    })
  })

  it("leaves a request without a signal of its own as it was", async () => {
    const terminal = jest.fn(() => toObservable({ data: {} }))

    await toPromise(
      execute(ApolloLink.from([requestSignalLink, new ApolloLink(terminal)]), {
        query: MUTATION,
      }),
    )

    const [[operation]] = terminal.mock.calls as unknown as [
      [{ getContext: () => { fetchOptions?: object } }],
    ]
    expect(operation.getContext().fetchOptions).toBeUndefined()
  })
})
