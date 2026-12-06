import { it } from "@jest/globals"
import { ApolloClient } from "@apollo/client"
import {
  LOOKUP_MAX_PAGES,
  LOOKUP_PAGE_SIZE,
  lookUpSendAttempt,
} from "@app/custodial/send-attempts/ledger-lookup"
import type { CustodialSendAttempt } from "@app/custodial/send-attempts/storage"
import {
  SendAttemptByPaymentHashDocument,
  SendAttemptsFromWalletDocument,
  SendAttemptsToAddressDocument,
  TxDirection,
  TxStatus,
} from "@app/graphql/generated"

const LOOK_BACK_FROM = 1_800_000_000

type Tx = {
  __typename: "Transaction"
  id: string
  status: TxStatus
  direction: TxDirection
  createdAt: number
  initiationVia:
    | {
        __typename: "InitiationViaIntraLedger"
        counterPartyWalletId?: string | null
        counterPartyUsername?: string | null
      }
    | { __typename: "InitiationViaLn" }
    | { __typename: "InitiationViaOnChain" }
}

const tx = (overrides: Partial<Tx> = {}): Tx => ({
  __typename: "Transaction",
  id: "tx-1",
  status: TxStatus.Success,
  direction: TxDirection.Send,
  createdAt: LOOK_BACK_FROM + 60,
  initiationVia: { __typename: "InitiationViaOnChain" },
  ...overrides,
})

const toAlice = (overrides: Partial<Tx> = {}): Tx =>
  tx({
    initiationVia: {
      __typename: "InitiationViaIntraLedger",
      counterPartyWalletId: "wallet-alice",
      counterPartyUsername: "alice",
    },
    ...overrides,
  })

const attemptFinding = (
  finder: CustodialSendAttempt["finder"],
  overrides: Partial<CustodialSendAttempt> = {},
): CustodialSendAttempt => ({
  idempotencyKey: "key-1",
  finder,
  sendingWalletId: "wallet-btc",
  request: { entered: "SAT:1000", settlement: "BTC:1000" },
  firstSentAtMs: 1_800_000_000_000,
  lastSentAtMs: 1_800_000_000_000,
  lookBackFromSec: LOOK_BACK_FROM,
  knownTransactionIds: ["tx-known"],
  ...overrides,
})

const BY_HASH = attemptFinding({ kind: "paymentHash", paymentHash: "hash-1" })
const TO_ADDRESS = attemptFinding({ kind: "address", address: "bc1qaddress" })
const TO_ALICE = attemptFinding({
  kind: "user",
  recipientWalletId: "wallet-alice",
  username: "Alice",
})

const clientAnswering = (query: jest.Mock) =>
  ({ query }) as unknown as ApolloClient<object>

const hashAnswer = (transactions: Tx[] | null) => ({
  data: {
    me: { defaultAccount: { walletById: { transactionsByPaymentHash: transactions } } },
  },
})

const connection = (
  transactions: Tx[],
  { hasNextPage = false, endCursor = "cursor-1" } = {},
) => ({
  pageInfo: { hasNextPage, endCursor },
  edges: transactions.map((node) => ({ node })),
})

const addressAnswer = (transactions: Tx[], pageInfo = {}) => ({
  data: {
    me: {
      defaultAccount: {
        walletById: { transactionsByAddress: connection(transactions, pageInfo) },
      },
    },
  },
})

const walletAnswer = (transactions: Tx[], pageInfo = {}) => ({
  data: { me: { defaultAccount: { transactions: connection(transactions, pageInfo) } } },
})

describe("lookUpSendAttempt, an invoice by its payment hash", () => {
  it("asks the attempt's wallet for the hash, never a cached copy", async () => {
    const query = jest.fn().mockResolvedValue(hashAnswer([]))

    await lookUpSendAttempt(clientAnswering(query), BY_HASH)

    expect(query).toHaveBeenCalledWith({
      query: SendAttemptByPaymentHashDocument,
      variables: { walletId: "wallet-btc", paymentHash: "hash-1" },
      fetchPolicy: "no-cache",
    })
  })

  it("finds the payment that went out over one still on its way", async () => {
    const query = jest
      .fn()
      .mockResolvedValue(
        hashAnswer([
          tx({ id: "tx-pending", status: TxStatus.Pending }),
          tx({ id: "tx-paid", status: TxStatus.Success }),
        ]),
      )

    expect(await lookUpSendAttempt(clientAnswering(query), BY_HASH)).toEqual({
      status: "found",
      payment: {
        transactionId: "tx-paid",
        status: "SUCCESS",
        createdAt: LOOK_BACK_FROM + 60,
      },
    })
  })

  it("finds a payment still on its way", async () => {
    const query = jest
      .fn()
      .mockResolvedValue(hashAnswer([tx({ id: "tx-pending", status: TxStatus.Pending })]))

    const lookup = await lookUpSendAttempt(clientAnswering(query), BY_HASH)

    expect(lookup).toEqual(
      expect.objectContaining({
        payment: expect.objectContaining({
          transactionId: "tx-pending",
          status: "PENDING",
        }),
      }),
    )
  })

  it.each([
    ["a payment that failed and was given back", tx({ status: TxStatus.Failure })],
    ["a payment received", tx({ direction: TxDirection.Receive })],
  ])("finds nothing in %s", async (_, given) => {
    const query = jest.fn().mockResolvedValue(hashAnswer([given]))

    expect(await lookUpSendAttempt(clientAnswering(query), BY_HASH)).toEqual({
      status: "notFound",
    })
  })

  it("can't read a history that answers nothing", async () => {
    const query = jest.fn().mockResolvedValue(hashAnswer(null))

    expect(await lookUpSendAttempt(clientAnswering(query), BY_HASH)).toEqual({
      status: "unreadable",
    })
  })

  it("can't read a history whose request fails", async () => {
    const query = jest.fn().mockRejectedValue(new Error("Network request failed"))

    expect(await lookUpSendAttempt(clientAnswering(query), BY_HASH)).toEqual({
      status: "unreadable",
    })
  })
})

describe("lookUpSendAttempt, a bitcoin address among the sends to it", () => {
  it("asks for the wallet's sends to the address, newest first", async () => {
    const query = jest.fn().mockResolvedValue(addressAnswer([]))

    await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)

    expect(query).toHaveBeenCalledWith({
      query: SendAttemptsToAddressDocument,
      variables: {
        walletId: "wallet-btc",
        address: "bc1qaddress",
        first: LOOKUP_PAGE_SIZE,
        after: undefined,
      },
      fetchPolicy: "no-cache",
    })
  })

  it("finds a send to it made since the attempt", async () => {
    const query = jest.fn().mockResolvedValue(addressAnswer([tx({ id: "tx-new" })]))

    const lookup = await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)

    expect(lookup).toEqual(
      expect.objectContaining({
        payment: expect.objectContaining({ transactionId: "tx-new" }),
      }),
    )
  })

  it.each([
    ["one the account already held", tx({ id: "tx-known" })],
    ["one made before the attempt", tx({ createdAt: LOOK_BACK_FROM - 1 })],
  ])("passes over %s", async (_, given) => {
    const query = jest.fn().mockResolvedValue(addressAnswer([given]))

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "notFound",
    })
  })

  it("reads on while a page still reaches no further back than the attempt", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce(
        addressAnswer([tx({ id: "tx-recent", direction: TxDirection.Receive })], {
          hasNextPage: true,
          endCursor: "page-1",
        }),
      )
      .mockResolvedValueOnce(addressAnswer([tx({ id: "tx-paid" })]))

    const lookup = await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)

    expect(query).toHaveBeenLastCalledWith(
      expect.objectContaining({
        variables: expect.objectContaining({ after: "page-1" }),
      }),
    )
    expect(lookup).toEqual(
      expect.objectContaining({
        payment: expect.objectContaining({ transactionId: "tx-paid" }),
      }),
    )
  })

  it("stops once a page reaches back before the attempt", async () => {
    const query = jest.fn().mockResolvedValue(
      addressAnswer([tx({ createdAt: LOOK_BACK_FROM - 10, id: "tx-old" })], {
        hasNextPage: true,
      }),
    )

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "notFound",
    })
    expect(query).toHaveBeenCalledTimes(1)
  })

  it("stops at the end of a history with no cursor to read on from", async () => {
    const query = jest
      .fn()
      .mockResolvedValue(addressAnswer([], { hasNextPage: true, endCursor: null }))

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "notFound",
    })
  })

  it("can't read a history with more sends since the attempt than a look reads", async () => {
    const query = jest
      .fn()
      .mockResolvedValue(
        addressAnswer([tx({ direction: TxDirection.Receive })], { hasNextPage: true }),
      )

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "unreadable",
    })
    expect(query).toHaveBeenCalledTimes(LOOKUP_MAX_PAGES)
  })

  it("can't read a page that answers nothing", async () => {
    const query = jest.fn().mockResolvedValue({ data: { me: null } })

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "unreadable",
    })
  })

  it("reads a page with no edges as empty", async () => {
    const query = jest.fn().mockResolvedValue({
      data: {
        me: {
          defaultAccount: {
            walletById: {
              transactionsByAddress: { pageInfo: { hasNextPage: false }, edges: null },
            },
          },
        },
      },
    })

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ADDRESS)).toEqual({
      status: "notFound",
    })
  })
})

describe("lookUpSendAttempt, a Blink user among the wallet's sends", () => {
  it("asks for the sending wallet's transactions, newest first", async () => {
    const query = jest.fn().mockResolvedValue(walletAnswer([]))

    await lookUpSendAttempt(clientAnswering(query), TO_ALICE)

    expect(query).toHaveBeenCalledWith({
      query: SendAttemptsFromWalletDocument,
      variables: { walletIds: ["wallet-btc"], first: LOOKUP_PAGE_SIZE, after: undefined },
      fetchPolicy: "no-cache",
    })
  })

  it.each([
    [
      "their wallet",
      toAlice({
        initiationVia: {
          __typename: "InitiationViaIntraLedger",
          counterPartyWalletId: "wallet-alice",
          counterPartyUsername: null,
        },
      }),
    ],
    [
      "their username, in any case",
      toAlice({
        initiationVia: {
          __typename: "InitiationViaIntraLedger",
          counterPartyWalletId: "wallet-alice-usd",
          counterPartyUsername: "ALICE",
        },
      }),
    ],
  ])("finds a send to %s made since the attempt", async (_, given) => {
    const query = jest.fn().mockResolvedValue(walletAnswer([given]))

    expect((await lookUpSendAttempt(clientAnswering(query), TO_ALICE)).status).toBe(
      "found",
    )
  })

  it.each([
    [
      "a send to someone else",
      toAlice({
        initiationVia: {
          __typename: "InitiationViaIntraLedger",
          counterPartyWalletId: "wallet-bob",
          counterPartyUsername: "bob",
        },
      }),
    ],
    [
      "a send that went out over Lightning",
      tx({ initiationVia: { __typename: "InitiationViaLn" } }),
    ],
    ["a send to them the account already held", toAlice({ id: "tx-known" })],
    [
      "a send to them made before the attempt",
      toAlice({ createdAt: LOOK_BACK_FROM - 1 }),
    ],
  ])("passes over %s", async (_, given) => {
    const query = jest.fn().mockResolvedValue(walletAnswer([given]))

    expect(await lookUpSendAttempt(clientAnswering(query), TO_ALICE)).toEqual({
      status: "notFound",
    })
  })
})
