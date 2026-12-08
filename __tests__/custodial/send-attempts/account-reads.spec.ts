import { it } from "@jest/globals"
import { ApolloClient } from "@apollo/client"
import {
  readAccountId,
  readKnownTransactions,
  readNetwork,
} from "@app/custodial/send-attempts/account-reads"
import {
  SendAttemptAccountDocument,
  SendAttemptKnownTransactionsDocument,
  SendAttemptNetworkDocument,
} from "@app/graphql/generated"

const clientWith = (client: { query?: jest.Mock; readQuery?: jest.Mock }) =>
  client as unknown as ApolloClient<object>

describe("readAccountId", () => {
  it("reads the account the app already holds, asking only when it doesn't", async () => {
    const query = jest
      .fn()
      .mockResolvedValue({ data: { me: { defaultAccount: { id: "account-1" } } } })

    expect(await readAccountId(clientWith({ query }))).toBe("account-1")
    expect(query).toHaveBeenCalledWith({
      query: SendAttemptAccountDocument,
      fetchPolicy: "cache-first",
    })
  })

  it("answers nothing when the account can't be read", async () => {
    const query = jest.fn().mockRejectedValue(new Error("Network request failed"))

    expect(await readAccountId(clientWith({ query }))).toBeUndefined()
  })
})

describe("readNetwork", () => {
  it("reads the backend's network", async () => {
    const query = jest
      .fn()
      .mockResolvedValue({ data: { globals: { network: "signet" } } })

    expect(await readNetwork(clientWith({ query }))).toBe("signet")
    expect(query).toHaveBeenCalledWith({
      query: SendAttemptNetworkDocument,
      fetchPolicy: "cache-first",
    })
  })

  it("answers nothing when the network can't be read", async () => {
    const query = jest.fn().mockRejectedValue(new Error("Network request failed"))

    expect(await readNetwork(clientWith({ query }))).toBeUndefined()
  })
})

describe("readKnownTransactions", () => {
  const holding = (nodes: { id: string; createdAt: number }[] | null) =>
    jest.fn().mockReturnValue({
      me: {
        defaultAccount: {
          transactions: nodes && { edges: nodes.map((node) => ({ node })) },
        },
      },
    })

  it("reads the account's latest transactions and the newest one's time, without asking", () => {
    const readQuery = holding([
      { id: "tx-1", createdAt: 1_800_000_100 },
      { id: "tx-2", createdAt: 1_800_000_000 },
    ])

    expect(readKnownTransactions(clientWith({ readQuery }))).toEqual({
      ids: ["tx-1", "tx-2"],
      newestCreatedAtSec: 1_800_000_100,
    })
    expect(readQuery).toHaveBeenCalledWith({
      query: SendAttemptKnownTransactionsDocument,
    })
  })

  it.each([
    ["none held", holding([])],
    ["no list held", holding(null)],
    ["nothing cached", jest.fn().mockReturnValue(null)],
  ])("knows none with %s", (_, readQuery) => {
    expect(readKnownTransactions(clientWith({ readQuery }))).toEqual({ ids: [] })
  })

  it("knows none when the cache can't be read", () => {
    const readQuery = jest.fn(() => {
      throw new Error("Missing field")
    })

    expect(readKnownTransactions(clientWith({ readQuery }))).toEqual({ ids: [] })
  })
})
