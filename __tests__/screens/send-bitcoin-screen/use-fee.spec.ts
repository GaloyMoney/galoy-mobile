import { act, renderHook, waitFor } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import useFee from "@app/screens/send-bitcoin-screen/use-fee"
import { SelfCustodialErrorCode } from "@app/self-custodial/sdk-error"
import { toBtcMoneyAmount } from "@app/types/amounts"

// use-fee only calls these to hand them to getFee; the self-custodial quotes ignore them.
// The tuple is built once and shared: it lands in the fee effect's dependency array, so a
// fresh identity per render would re-fire the effect forever (Apollo's is stable for real).
const mockOnchainQueryOptions: Record<string, unknown> = {}
const mockWalletBalancesQuery = jest.fn()

jest.mock("@app/graphql/generated", () => {
  const probe = [jest.fn(), {}]
  const walletBalances = [(...args: unknown[]) => mockWalletBalancesQuery(...args), {}]
  /** Records the options each onchain query is armed with, for the fetch-policy assertion. */
  const recordOptions = (name: string) => (options: unknown) => {
    mockOnchainQueryOptions[name] = options
    return probe
  }
  return {
    WalletCurrency: { Btc: "BTC", Usd: "USD" },
    useLnInvoiceFeeProbeMutation: () => probe,
    useLnNoAmountInvoiceFeeProbeMutation: () => probe,
    useLnInvoiceSendAllFeeProbeMutation: () => probe,
    useLnUsdInvoiceFeeProbeMutation: () => probe,
    useLnNoAmountUsdInvoiceFeeProbeMutation: () => probe,
    useSendBitcoinConfirmationScreenLazyQuery: (options: unknown) => {
      mockOnchainQueryOptions.walletBalances = options
      return walletBalances
    },
    useOnChainTxFeeLazyQuery: recordOptions("onChainTxFee"),
    useOnChainUsdTxFeeLazyQuery: recordOptions("onChainUsdTxFee"),
    useOnChainUsdTxFeeAsBtcDenominatedLazyQuery: recordOptions(
      "onChainUsdTxFeeAsBtcDenominated",
    ),
  }
})

const mockRecordError = jest.fn()
jest.mock("@react-native-firebase/crashlytics", () => () => ({
  recordError: (...args: unknown[]) => mockRecordError(...args),
  log: jest.fn(),
}))

const classifiedError = (message: string) => ({
  __typename: "GraphQLApplicationError" as const,
  message,
})

/** `errors` only exists on the non-"set" arms of FeeType, so narrow before reading it. */
const asErrored = (fee: ReturnType<typeof useFee>) => {
  if (fee.status !== "error")
    throw new Error(`expected an errored fee, got ${fee.status}`)
  return fee
}

describe("useFee", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("arms every onchain fee query to skip the cache", () => {
    renderHook(() => useFee(undefined))

    /**
     * On-chain fees move with the mempool, so a cached quote goes stale within minutes and
     * would contradict the live estimate the details screen shows for the same amount.
     */
    expect(mockOnchainQueryOptions.onChainTxFee).toEqual({ fetchPolicy: "no-cache" })
    expect(mockOnchainQueryOptions.onChainUsdTxFee).toEqual({ fetchPolicy: "no-cache" })
    expect(mockOnchainQueryOptions.onChainUsdTxFeeAsBtcDenominated).toEqual({
      fetchPolicy: "no-cache",
    })
  })

  it("stays unset when there is no getFee function", () => {
    const { result } = renderHook(() => useFee(undefined))

    expect(result.current.status).toBe("unset")
  })

  it("sets the quoted amount on success", async () => {
    const getFee = jest.fn().mockResolvedValue({ amount: toBtcMoneyAmount(42) })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("set")
    })
    expect(result.current.amount?.amount).toBe(42)
  })

  /** blink-wip#2048 SA8: a custodial send-all's quote names what the recipient gets. */
  it("keeps what the quote says the recipient gets", async () => {
    const getFee = jest.fn().mockResolvedValue({
      amount: toBtcMoneyAmount(80),
      quotedAmount: toBtcMoneyAmount(9_920),
    })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("set")
    })
    expect(result.current).toMatchObject({ quotedAmount: toBtcMoneyAmount(9_920) })
  })

  /** blink-wip#2048 SA8: an older quote that answers after a newer one was never on
   *  screen, and must not replace the one review shows (and the send carries). */
  it("keeps the newest quote when an older one answers last", async () => {
    let answerOlder: (value: unknown) => void = () => {}
    const getFee = jest
      .fn()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answerOlder = resolve
        }),
      )
      .mockResolvedValueOnce({ amount: toBtcMoneyAmount(100) })

    const { result, rerender } = renderHook(
      ({ round }: { round: number }) => useFee(getFee, round),
      { initialProps: { round: 0 } },
    )
    rerender({ round: 1 })
    await waitFor(() => {
      expect(result.current.amount?.amount).toBe(100)
    })

    await act(async () => {
      answerOlder({ amount: toBtcMoneyAmount(80) })
    })

    expect(result.current).toMatchObject({ status: "set", amount: toBtcMoneyAmount(100) })
  })

  /** An LNURL send-all quotes on the balance core holds now, so it is read past the cache. */
  it("reads a wallet's balance from the network for the quote", async () => {
    mockWalletBalancesQuery.mockResolvedValue({
      data: {
        me: {
          defaultAccount: {
            wallets: [
              { id: "usd-wallet", balance: 500, walletCurrency: "USD" },
              { id: "btc-wallet", balance: 12_345, walletCurrency: "BTC" },
            ],
          },
        },
      },
    })
    let balances: Array<number | undefined> = []
    const getFee = jest.fn(async ({ walletBalanceSats }) => {
      balances = [await walletBalanceSats("btc-wallet"), await walletBalanceSats("gone")]
      return { amount: toBtcMoneyAmount(1) }
    })

    const { result } = renderHook(() => useFee(getFee))
    await waitFor(() => {
      expect(result.current.status).toBe("set")
    })

    expect(mockOnchainQueryOptions.walletBalances).toEqual({
      fetchPolicy: "network-only",
    })
    expect(balances).toEqual([12_345, undefined])
  })

  it("asks for a fresh quote each time the quote round changes", async () => {
    const getFee = jest.fn().mockResolvedValue({ amount: toBtcMoneyAmount(42) })

    const { result, rerender } = renderHook(
      ({ round }: { round: number }) => useFee(getFee, round),
      { initialProps: { round: 0 } },
    )
    await waitFor(() => {
      expect(result.current.status).toBe("set")
    })

    getFee.mockResolvedValue({ amount: toBtcMoneyAmount(60) })
    rerender({ round: 1 })

    await waitFor(() => {
      expect(result.current.amount?.amount).toBe(60)
    })
    expect(getFee).toHaveBeenCalledTimes(2)
  })

  // The classified code is the whole point of the plumbing: the confirmation screen reads
  // it off this state to name the cause instead of showing its generic dead-end string.
  it("threads the errors from a failed quote into the error state", async () => {
    const getFee = jest.fn().mockResolvedValue({
      amount: undefined,
      errors: [classifiedError(SelfCustodialErrorCode.InsufficientFunds)],
    })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("error")
    })
    expect(asErrored(result.current).errors?.[0]?.message).toBe(
      SelfCustodialErrorCode.InsufficientFunds,
    )
  })

  it("threads errors through even when the quote still carries an amount", async () => {
    const getFee = jest.fn().mockResolvedValue({
      amount: toBtcMoneyAmount(7),
      errors: [classifiedError("max fee only")],
    })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("error")
    })
    expect(result.current.amount?.amount).toBe(7)
    expect(asErrored(result.current).errors?.[0]?.message).toBe("max fee only")
  })

  it("leaves errors undefined when the quote fails without a classified code", async () => {
    const getFee = jest.fn().mockResolvedValue({ amount: undefined })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("error")
    })
    expect(asErrored(result.current).errors).toBeUndefined()
  })

  it("reports and errors without a code when getFee itself throws", async () => {
    const getFee = jest.fn().mockRejectedValue(new Error("quote exploded"))

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("error")
    })
    expect(asErrored(result.current).errors).toBeUndefined()
    expect(mockRecordError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "quote exploded" }),
    )
  })

  it("passes the settlement currency generic through untouched", async () => {
    const usdFee = { amount: 5, currency: WalletCurrency.Usd, currencyCode: "USD" }
    const getFee = jest.fn().mockResolvedValue({ amount: usdFee })

    const { result } = renderHook(() => useFee(getFee))

    await waitFor(() => {
      expect(result.current.status).toBe("set")
    })
    expect(result.current.amount?.currency).toBe(WalletCurrency.Usd)
  })
})
