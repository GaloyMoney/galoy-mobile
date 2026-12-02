import { renderHook, act, waitFor } from "@testing-library/react-native"

import { flushEffects } from "../../helpers/flush-effects"
import {
  applyPaymentRequestDefaults,
  mockSdk,
  onchainReceipt,
  pendingDeposit,
} from "../../helpers/self-custodial-payment-request"
import {
  ONCHAIN_REQUEST_TIMEOUT_MS,
  usePaymentRequest,
} from "@app/self-custodial/hooks/use-payment-request"
import {
  NewOnchainAddressResult,
  type NewOnchainAddressResultType,
} from "@app/screens/receive-bitcoin-screen/payment/request-state.types"

/**
 * The on-chain deposit address must not be reused once it has been paid.
 * The Spark SDK never reports which address a deposit landed on, so the hook infers
 * reuse from the wallet's on-chain receive history — that inference is what these
 * specs pin down. Regression coverage for #4113.
 */

const mockReceiveLightning = jest.fn()
const mockReceiveOnchain = jest.fn()
const mockCreateReceiveOnchain = jest.fn()
const mockSelfCustodialWallet = jest.fn()
const mockActiveWallet = jest.fn()
const mockConvertMoneyAmount = jest.fn()
const mockAddPendingAutoConvert = jest.fn()
const mockFetchAutoConvertMinSats = jest.fn()
const mockUseReceiveAssetMode = jest.fn()
const mockLightningAddressGated = jest.fn()
const mockPendingDeposits = jest.fn()
const mockFormatMoneyAmount = jest.fn()
const mockAccountRegistry = jest.fn()
const mockRecordAppError = jest.fn()
const mockLoadIssuedOnchainAddress = jest.fn()
const mockSaveIssuedOnchainAddress = jest.fn()
const mockRecordIssuedOnchainAddress = jest.fn()
const mockFindLatestOnchainReceiptId = jest.fn()

jest.mock("@app/self-custodial/bridge", () => ({
  createReceiveLightning: () => mockReceiveLightning,
  createReceiveOnchain: (...args: unknown[]) => {
    mockCreateReceiveOnchain(...args)
    return mockReceiveOnchain
  },
}))

jest.mock("@react-native-firebase/crashlytics", () => ({
  __esModule: true,
  default: () => ({ recordError: jest.fn(), log: jest.fn() }),
}))

jest.mock("@app/self-custodial/auto-convert", () => ({
  addPendingAutoConvert: (...args: unknown[]) => mockAddPendingAutoConvert(...args),
  fetchAutoConvertMinSats: (...args: unknown[]) => mockFetchAutoConvertMinSats(...args),
  ReceiveAssetMode: { Bitcoin: "bitcoin", Dollar: "dollar" },
}))

jest.mock("@app/self-custodial/hooks/use-receive-asset-mode", () => ({
  useReceiveAssetMode: () => mockUseReceiveAssetMode(),
}))

jest.mock("@app/self-custodial/hooks/use-lightning-address-gate", () => ({
  useLightningAddressGated: () => mockLightningAddressGated(),
}))

// The real hook subscribes to navigation focus, which a bare renderHook has no
// container for; the receive screen it feeds is always inside one.
jest.mock("@app/self-custodial/hooks/use-pending-deposits", () => ({
  usePendingDeposits: () => mockPendingDeposits(),
}))

jest.mock("@app/self-custodial/providers/wallet", () => ({
  // Connected as whichever account is active, unless a spec says otherwise.
  useSelfCustodialWallet: () => ({
    connectedAccountId: mockAccountRegistry().activeAccount?.id ?? null,
    ...mockSelfCustodialWallet(),
  }),
}))

// The lookback the hook falls through to when the loaded history holds no on-chain
// receipt; its own paging is covered in the wallet-snapshot spec.
jest.mock("@app/self-custodial/providers/wallet-snapshot", () => ({
  findLatestOnchainReceiptId: (...args: unknown[]) =>
    mockFindLatestOnchainReceiptId(...args),
}))

jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => mockActiveWallet(),
}))

jest.mock("@app/hooks/use-price-conversion", () => ({
  usePriceConversion: () => ({ convertMoneyAmount: mockConvertMoneyAmount }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({ formatMoneyAmount: mockFormatMoneyAmount }),
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => mockAccountRegistry(),
}))

jest.mock("@app/utils/error-reporting", () => ({
  logBreadcrumb: jest.fn(),
  recordAppError: (...args: unknown[]) => mockRecordAppError(...args),
}))

const mockMeasure = jest.fn()
jest.mock("@app/self-custodial/measurement", () => ({
  ...jest.requireActual("@app/self-custodial/measurement"),
  measure: (...args: unknown[]) => mockMeasure(...args),
}))

jest.mock("@app/self-custodial/storage/onchain-address", () => ({
  ...jest.requireActual("@app/self-custodial/storage/onchain-address"),
  /** The hook reads through `readIssuedOnchainAddress`; a spec sets the record (or a
   *  read failure, by rejecting) on the load mock. */
  readIssuedOnchainAddress: async (...args: unknown[]) => {
    try {
      return { ok: true, issued: await mockLoadIssuedOnchainAddress(...args) }
    } catch {
      return { ok: false }
    }
  },
  saveIssuedOnchainAddress: (...args: unknown[]) => mockSaveIssuedOnchainAddress(...args),
}))

jest.mock("@app/self-custodial/storage/onchain-address-history", () => ({
  recordIssuedOnchainAddress: (...args: unknown[]) =>
    mockRecordIssuedOnchainAddress(...args),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockAccountRegistry.mockReturnValue({
    activeAccount: { id: "sc-account-1", type: "self-custodial" },
  })
  mockLoadIssuedOnchainAddress.mockResolvedValue(null)
  mockSaveIssuedOnchainAddress.mockResolvedValue(true)
  mockRecordIssuedOnchainAddress.mockResolvedValue(undefined)
  mockFindLatestOnchainReceiptId.mockResolvedValue(null)
  applyPaymentRequestDefaults({
    receiveLightning: mockReceiveLightning,
    receiveOnchain: mockReceiveOnchain,
    selfCustodialWallet: mockSelfCustodialWallet,
    activeWallet: mockActiveWallet,
    convertMoneyAmount: mockConvertMoneyAmount,
    addPendingAutoConvert: mockAddPendingAutoConvert,
    fetchAutoConvertMinSats: mockFetchAutoConvertMinSats,
    useReceiveAssetMode: mockUseReceiveAssetMode,
    lightningAddressGated: mockLightningAddressGated,
    pendingDeposits: mockPendingDeposits,
    formatMoneyAmount: mockFormatMoneyAmount,
  })
})

describe("onchain address rotation", () => {
  const walletWith = (transactions: unknown[]) => ({
    sdk: mockSdk,
    lastReceivedPaymentId: null,
    allTransactions: transactions,
  })

  it("reuses the stored address while no on-chain deposit has arrived", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qtest...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
  })

  it("rotates once an on-chain deposit lands while the screen is open", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockResolvedValueOnce({ address: "bc1qrotated..." })

    const { result, rerender } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })

    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    rerender({})

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
    expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
      address: "bc1qrotated...",
      depositMarker: "deposit-1",
      seenPendingDepositIds: [],
    }) /** The address already issued is shown, not counted; the rotated one is new. */
    expect(mockMeasure).toHaveBeenCalledTimes(1)
  })

  it("waits for the wallet snapshot instead of reading an empty history as no deposits", async () => {
    // Mounting during a cold start, a reconnect or a failed refresh: the snapshot has
    // not landed, so `allTransactions` is empty. Rotating here would burn an address on
    // every offline visit, and writing the empty marker back would make the deposit
    // look new all over again once the snapshot arrives.
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qstored...",
      depositMarker: "deposit-1",
    })

    const { result, rerender } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qtest...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
    expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
      address: "bc1qtest...",
      depositMarker: "deposit-1",
      seenPendingDepositIds: [],
    })

    // The snapshot lands and confirms the marker we already held: still nothing new.
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    rerender({})
    await flushEffects()

    expect(mockReceiveOnchain).not.toHaveBeenCalledWith({ newAddress: true })
  })

  it("rotates on mount when the deposit landed while the app was closed", async () => {
    // The reported scenario: money arrived, the app was reopened, and the stored
    // record still points at the marker from before that deposit.
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qused...",
      depositMarker: null,
    })
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: true })
  })

  it("adds the address it hands out to the wallet's own history", async () => {
    // The send screen reads this history to stop an on-chain send to the wallet itself.
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qused...",
      depositMarker: null,
    })
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })
    expect(mockRecordIssuedOnchainAddress).toHaveBeenCalledWith(
      "sc-account-1",
      "bc1qrotated...",
    )
  })

  it("still adds to the history when the last record could not be read", async () => {
    // The history lives under its own key: a failed read of the record rotates and
    // rewrites the record, but must not cost the addresses handed out before.
    mockLoadIssuedOnchainAddress.mockRejectedValue(new Error("disk unavailable"))
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: true })
    expect(mockRecordIssuedOnchainAddress).toHaveBeenCalledWith(
      "sc-account-1",
      "bc1qrotated...",
    )
  })

  it("does not rotate for a lightning receipt", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qtest...")
    })

    mockSelfCustodialWallet.mockReturnValue(
      walletWith([{ ...onchainReceipt("ln-1"), paymentType: "lightning" }]),
    )
    rerender({})
    await flushEffects()

    expect(mockReceiveOnchain).not.toHaveBeenCalledWith({ newAddress: true })
  })

  it("rotates once for a wallet with receipts but no stored record", async () => {
    // The first run after upgrading: nothing was ever recorded, yet the wallet has
    // already been paid on-chain — so the address the SDK is holding may well be the
    // one that was used. Rotating once costs an address; adopting it costs privacy.
    mockLoadIssuedOnchainAddress.mockResolvedValue(null)
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: true })
    expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith("sc-account-1", {
      address: "bc1qrotated...",
      depositMarker: "deposit-1",
      seenPendingDepositIds: [],
    })
  })

  it("adopts the SDK's existing address for a wallet that has never been paid", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue(null)

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qtest...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
    expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith("sc-account-1", {
      address: "bc1qtest...",
      depositMarker: null,
      seenPendingDepositIds: [],
    })
  })

  it("keeps the address and reports the failure when a rotation returns nothing", async () => {
    // The adapter reports failures as an error-only result rather than throwing, so
    // without an explicit report the rotation would fail in complete silence — and
    // the address already on screen has to survive it.
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockResolvedValueOnce({ errors: [{ message: "sdk offline" }] })

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })

    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    rerender({})
    await flushEffects()

    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("sdk offline"),
      }),
    )
  })

  it("keeps the address and reports the failure when a rotation rejects", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockRejectedValueOnce(new Error("rotation boom"))

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })

    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    rerender({})
    await flushEffects()

    expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    expect(mockRecordAppError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "rotation boom" }),
    )
  })

  it("reports the failure when the automatic fetch rejects", async () => {
    mockReceiveOnchain.mockRejectedValue(new Error("fetch boom"))

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(mockRecordAppError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "fetch boom" }),
      )
    })
    expect(result.current?.onchainAddress).toBeUndefined()
  })

  it("describes a non-Error rejection from the automatic fetch", async () => {
    mockReceiveOnchain.mockRejectedValue("string blowup")

    renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(mockRecordAppError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Self-custodial receive onchain adapter failed: string blowup",
        }),
      )
    })
  })

  it("rotates again when a second deposit lands", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: "deposit-1",
    })
    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qfirst..." })

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })
    // Marker still matches the stored record, so nothing rotated yet.
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: false })

    mockReceiveOnchain.mockResolvedValue({ address: "bc1qsecond..." })
    mockSelfCustodialWallet.mockReturnValue(
      walletWith([onchainReceipt("deposit-2"), onchainReceipt("deposit-1")]),
    )
    rerender({})

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qsecond...")
    })
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
    expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
      address: "bc1qsecond...",
      depositMarker: "deposit-2",
      seenPendingDepositIds: [],
    })
  })

  it("rotates after a slow initial fetch without ever showing its address", async () => {
    // A deposit landing while the first request is still in flight queues a second
    // one. The first must neither publish nor record the address the deposit just
    // used, or the used address would sit on screen until the rotation lands.
    let resolveInitial: (value: { address: string }) => void = () => {}
    mockReceiveOnchain
      .mockReturnValueOnce(
        new Promise<{ address: string }>((resolve) => {
          resolveInitial = resolve
        }),
      )
      .mockResolvedValueOnce({ address: "bc1qrotated..." })

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(result.current?.onchainAddress).toBeUndefined()

    mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
    rerender({})
    await flushEffects()
    // The rotation waits its turn instead of racing the request ahead of it.
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveInitial({ address: "bc1qstale..." })
      await flushEffects()
    })

    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
    expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    expect(mockSaveIssuedOnchainAddress).not.toHaveBeenCalledWith(
      "sc-account-1",
      expect.objectContaining({ address: "bc1qstale..." }),
    )
  })

  describe("unclaimed deposits", () => {
    /**
     * A deposit too small to clear the claim fee waits in `listPendingDeposits` and
     * never reaches the payment history, so the receipt marker alone would keep the
     * address it paid in circulation.
     */
    it("rotates when an unclaimed deposit appears", async () => {
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qfirst...",
        depositMarker: null,
      })
      mockReceiveOnchain
        .mockResolvedValueOnce({ address: "bc1qfirst..." })
        .mockResolvedValueOnce({ address: "bc1qrotated..." })

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qfirst...")
      })

      mockPendingDeposits.mockReturnValue({
        deposits: [pendingDeposit("txid-1")],
        refetch: jest.fn(),
      })
      rerender({})

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qrotated...")
      })
      expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qrotated...",
        depositMarker: null,
        seenPendingDepositIds: ["txid-1:0"],
      })
    })

    it("leaves the address alone for a deposit it has already rotated for", async () => {
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qfirst...",
        depositMarker: null,
        seenPendingDepositIds: ["txid-1:0"],
      })
      mockPendingDeposits.mockReturnValue({
        deposits: [pendingDeposit("txid-1")],
        refetch: jest.fn(),
      })

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
    })

    it("keeps recorded ids when the listing comes back empty", async () => {
      // `usePendingDeposits` resolves to an empty array both when nothing is pending
      // and when the listing failed or has not run yet — forgetting the ids on that
      // would rotate again the moment the same deposits reappear.
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qfirst...",
        depositMarker: null,
        seenPendingDepositIds: ["txid-1:0"],
      })

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qtest...",
        depositMarker: null,
        seenPendingDepositIds: ["txid-1:0"],
      })
    })
  })

  describe("until the SDK is connected as the active self-custodial account", () => {
    // Regression: with no account to key on, the hook still showed the SDK's current
    // address, unchecked for reuse, and on an account switch that was the previous
    // account's. Nothing is asked for until the connection and the account agree.
    it("asks for nothing without an active self-custodial account", async () => {
      mockAccountRegistry.mockReturnValue({ activeAccount: undefined })

      const { result } = renderHook(() => usePaymentRequest())
      await flushEffects()

      expect(result.current?.onchainAddress).toBeUndefined()
      expect(mockReceiveOnchain).not.toHaveBeenCalled()
      expect(mockLoadIssuedOnchainAddress).not.toHaveBeenCalled()
      expect(mockSaveIssuedOnchainAddress).not.toHaveBeenCalled()
    })

    it("treats a custodial active account the same way", async () => {
      mockAccountRegistry.mockReturnValue({
        activeAccount: { id: "custodial-1", type: "custodial" },
      })

      const { result } = renderHook(() => usePaymentRequest())
      await flushEffects()

      expect(result.current?.onchainAddress).toBeUndefined()
      expect(mockReceiveOnchain).not.toHaveBeenCalled()
      expect(mockSaveIssuedOnchainAddress).not.toHaveBeenCalled()
    })

    it("waits out the commit where the connection is still the previous account's", async () => {
      mockAccountRegistry.mockReturnValue({
        activeAccount: { id: "sc-account-2", type: "self-custodial" },
      })
      mockSelfCustodialWallet.mockReturnValue({
        ...walletWith([]),
        connectedAccountId: "sc-account-1",
      })

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await flushEffects()
      expect(result.current?.onchainAddress).toBeUndefined()
      expect(mockReceiveOnchain).not.toHaveBeenCalled()

      mockSelfCustodialWallet.mockReturnValue(walletWith([]))
      rerender({})

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledTimes(1)
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith(
        "sc-account-2",
        expect.objectContaining({ address: "bc1qtest..." }),
      )
    })

    it("rotates as soon as the account is back", async () => {
      // The state above is transient, an account switch mid-render, so the pause must
      // not outlive it.
      mockAccountRegistry.mockReturnValue({ activeAccount: undefined })
      mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await flushEffects()
      expect(mockReceiveOnchain).not.toHaveBeenCalled()

      mockAccountRegistry.mockReturnValue({
        activeAccount: { id: "sc-account-1", type: "self-custodial" },
      })
      mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })
      rerender({})

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qrotated...")
      })
      expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qrotated...",
        depositMarker: "deposit-1",
        seenPendingDepositIds: [],
      })
    })

    it("neither shows nor reports a tap that finishes after the account changed", async () => {
      // Regression: a tap is never superseded by a newer request, so one started on the
      // previous account's SDK published its address over the new account's.
      let finishTap: (value: { address: string }) => void = () => {}
      mockReceiveOnchain
        .mockResolvedValueOnce({ address: "bc1qfirst..." })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishTap = resolve
          }),
        )
        .mockResolvedValue({ address: "bc1qother-account..." })
      const { result, rerender } = renderHook(() => usePaymentRequest())
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qfirst...")
      })
      let tap: Promise<NewOnchainAddressResultType | undefined> | undefined
      await act(async () => {
        tap = result.current?.generateNewOnchainAddress?.()
      })
      await flushEffects()

      mockAccountRegistry.mockReturnValue({
        activeAccount: { id: "sc-account-2", type: "self-custodial" },
      })
      mockSelfCustodialWallet.mockReturnValue({
        ...walletWith([]),
        sdk: { id: "other-sdk" },
      })
      rerender({})
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qother-account...")
      })

      let outcome: NewOnchainAddressResultType | undefined
      await act(async () => {
        finishTap({ address: "bc1qfresh..." })
        outcome = await tap
      })
      await flushEffects()

      expect(outcome).toBe(NewOnchainAddressResult.Failed)
      expect(result.current?.onchainAddress).toBe("bc1qother-account...")
      // The rotation happened all the same, so it is recorded, under its own account.
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith(
        "sc-account-1",
        expect.objectContaining({ address: "bc1qfresh..." }),
      )
      expect(mockSaveIssuedOnchainAddress).not.toHaveBeenCalledWith(
        "sc-account-2",
        expect.objectContaining({ address: "bc1qfresh..." }),
      )
    })
  })

  describe("when the deposit has scrolled off the loaded history", () => {
    /**
     * `allTransactions` only holds the newest page. A wallet that keeps paying over
     * Lightning pushes its on-chain receipt off that page, and the marker read from it
     * goes null — the same value a wallet that has never been paid produces. Falling
     * through to the SDK is what keeps those two apart. Reported as M1 on #4119.
     */
    it("rotates on a receipt only the SDK lookback can still see", async () => {
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qused...",
        depositMarker: "deposit-0",
      })
      mockSelfCustodialWallet.mockReturnValue(
        walletWith([{ ...onchainReceipt("ln-1"), paymentType: "lightning" }]),
      )
      mockFindLatestOnchainReceiptId.mockResolvedValue("deposit-1")
      mockReceiveOnchain.mockResolvedValue({ address: "bc1qrotated..." })

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qrotated...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: true })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qrotated...",
        depositMarker: "deposit-1",
        seenPendingDepositIds: [],
      })
    })

    it("rotates only once for that receipt", async () => {
      // The recorded marker is what stops the lookback from reading the same deposit as
      // new on every visit for as long as it stays off the loaded page.
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qrotated...",
        depositMarker: "deposit-1",
      })
      mockFindLatestOnchainReceiptId.mockResolvedValue("deposit-1")

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
    })

    it("skips the lookback when the loaded history already shows a receipt", async () => {
      // Anything newer would be on the page too, so the loaded marker is the answer.
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qfirst...",
        depositMarker: "deposit-1",
      })
      mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockFindLatestOnchainReceiptId).not.toHaveBeenCalled()
    })

    it("holds the address when the lookback finds nothing", async () => {
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qstored...",
        depositMarker: "deposit-1",
      })
      mockFindLatestOnchainReceiptId.mockResolvedValue(null)

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qtest...",
        depositMarker: "deposit-1",
        seenPendingDepositIds: [],
      })
    })

    it("still shows an address, keeps the marker and reports it when the lookback fails", async () => {
      // Offline is the common case: a failed lookback is "we do not know", so it must
      // neither rotate, nor erase the marker, nor leave the QR blank.
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qstored...",
        depositMarker: "deposit-1",
      })
      mockFindLatestOnchainReceiptId.mockRejectedValue(new Error("sdk offline"))

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockReceiveOnchain).toHaveBeenCalledWith({ newAddress: false })
      expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith("sc-account-1", {
        address: "bc1qtest...",
        depositMarker: "deposit-1",
        seenPendingDepositIds: [],
      })
      expect(mockRecordAppError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "sdk offline" }),
      )
    })

    it("describes a non-Error lookback rejection", async () => {
      mockFindLatestOnchainReceiptId.mockRejectedValue("string blowup")

      const { result } = renderHook(() => usePaymentRequest())

      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qtest...")
      })
      expect(mockRecordAppError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Self-custodial onchain deposit marker lookup failed: string blowup",
        }),
      )
    })
  })
})

describe("generateNewOnchainAddress", () => {
  it("rotates on request even with no evidence the address was used", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qfirst...",
      depositMarker: null,
    })
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockResolvedValueOnce({ address: "bc1qfresh..." })

    const { result } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: false })

    let outcome: NewOnchainAddressResultType | undefined
    await act(async () => {
      outcome = await result.current?.generateNewOnchainAddress?.()
    })

    expect(outcome).toBe(NewOnchainAddressResult.Created)
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })
    expect(result.current?.onchainAddress).toBe("bc1qfresh...")
    expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith(
      "sc-account-1",
      expect.objectContaining({ address: "bc1qfresh..." }),
    )
  })

  it("keeps the current address and reports a failure when the SDK returns none", async () => {
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockResolvedValueOnce({ errors: [{ message: "sdk down" }] })

    const { result } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })

    let outcome: NewOnchainAddressResultType | undefined
    await act(async () => {
      outcome = await result.current?.generateNewOnchainAddress?.()
    })

    expect(outcome).toBe(NewOnchainAddressResult.Failed)
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    expect(mockRecordAppError).toHaveBeenCalled()
  })

  it("reports a failure instead of throwing when the request rejects", async () => {
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockRejectedValueOnce(new Error("bridge exploded"))

    const { result } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    })

    let outcome: NewOnchainAddressResultType | undefined
    await act(async () => {
      outcome = await result.current?.generateNewOnchainAddress?.()
    })

    expect(outcome).toBe(NewOnchainAddressResult.Failed)
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("bridge exploded"))
  })

  it("stops waiting after a failed first request and recovers on request", async () => {
    // The screen reads "no address yet" as loading; without a settled-failure signal
    // it would wait, with New disabled, for a request that is never coming.
    mockReceiveOnchain
      .mockResolvedValueOnce({ errors: [{ message: "offline" }] })
      .mockResolvedValueOnce({ address: "bc1qfresh..." })

    const { result } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(result.current?.onchainAddressFailed).toBe(true)
    })
    expect(result.current?.onchainAddress).toBeUndefined()

    let outcome: NewOnchainAddressResultType | undefined
    await act(async () => {
      outcome = await result.current?.generateNewOnchainAddress?.()
    })

    expect(outcome).toBe(NewOnchainAddressResult.Created)
    expect(result.current?.onchainAddress).toBe("bc1qfresh...")
    expect(result.current?.onchainAddressFailed).toBe(false)
  })

  it("does not flag a failure while a newer request is still on the way", async () => {
    // Only the newest request may say "nothing is coming": an older one failing while
    // a newer one runs would put the error over a load that is about to succeed.
    let failFirst: (value: { errors: { message: string }[] }) => void = () => {}
    mockReceiveOnchain
      .mockReturnValueOnce(
        new Promise((resolve) => {
          failFirst = resolve
        }),
      )
      .mockReturnValueOnce(new Promise(() => {}))
    const { result, rerender } = renderHook(() => usePaymentRequest())
    await flushEffects()

    mockPendingDeposits.mockReturnValue({ deposits: [pendingDeposit("txid-1")] })
    rerender({})
    await flushEffects()

    await act(async () => {
      failFirst({ errors: [{ message: "offline" }] })
    })
    await flushEffects()

    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)
    expect(result.current?.onchainAddressFailed).toBe(false)
  })

  it("flags a first request that rejects as settled too", async () => {
    mockReceiveOnchain.mockRejectedValueOnce(new Error("bridge exploded"))

    const { result } = renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(result.current?.onchainAddressFailed).toBe(true)
    })
  })

  describe("when a background request lands during the tap", () => {
    const walletWith = (transactions: unknown[]) => ({
      sdk: mockSdk,
      lastReceivedPaymentId: null,
      allTransactions: transactions,
    })

    const deferredTap = () => {
      let resolve: (value: { address: string }) => void = () => {}
      const promise = new Promise<{ address: string }>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }

    // Starts a tap whose SDK call stays open until the returned resolver is called.
    const tapAndHold = async (result: {
      current: ReturnType<typeof usePaymentRequest>
    }) => {
      let tap: Promise<NewOnchainAddressResultType | undefined> | undefined
      await act(async () => {
        tap = result.current?.generateNewOnchainAddress?.()
        await flushEffects()
      })
      return () => tap
    }

    it("shows the tapped address, then the deposit rotation queued behind it", async () => {
      const tapCall = deferredTap()
      mockReceiveOnchain
        .mockResolvedValueOnce({ address: "bc1qfirst..." })
        .mockReturnValueOnce(tapCall.promise)
        .mockResolvedValueOnce({ address: "bc1qrotated..." })

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qfirst...")
      })
      const tap = await tapAndHold(result)

      mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
      rerender({})
      await flushEffects()
      expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)

      let outcome: NewOnchainAddressResultType | undefined
      await act(async () => {
        tapCall.resolve({ address: "bc1qtapped..." })
        outcome = await tap()
      })
      expect(outcome).toBe(NewOnchainAddressResult.Created)

      await flushEffects()
      expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    })

    it("keeps the tapped address when the rotation queued behind it fails", async () => {
      // Regression: the tap used to defer to the newer request and report success
      // without publishing, so a failing rotation left the old address on screen
      // under a "New address ready" toast.
      const tapCall = deferredTap()
      mockReceiveOnchain
        .mockResolvedValueOnce({ address: "bc1qfirst..." })
        .mockReturnValueOnce(tapCall.promise)
        .mockResolvedValueOnce({ errors: [{ message: "sdk down" }] })

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qfirst...")
      })
      const tap = await tapAndHold(result)

      mockPendingDeposits.mockReturnValue({ deposits: [pendingDeposit("txid-1")] })
      rerender({})
      await flushEffects()

      let outcome: NewOnchainAddressResultType | undefined
      await act(async () => {
        tapCall.resolve({ address: "bc1qtapped..." })
        outcome = await tap()
      })
      await flushEffects()

      expect(outcome).toBe(NewOnchainAddressResult.Created)
      expect(result.current?.onchainAddress).toBe("bc1qtapped...")
    })

    it("does not let a request that reads the current address undo the tap", async () => {
      // Regression: the wallet snapshot landing mid-tap re-runs the address request
      // without rotating. Overlapping the tap, the SDK answered it with the address
      // the tap was replacing, and that answer won.
      mockLoadIssuedOnchainAddress.mockResolvedValue({
        address: "bc1qfirst...",
        depositMarker: "deposit-1",
      })
      let sdkCurrentAddress = "bc1qfirst..."
      const tapCall = deferredTap()
      mockReceiveOnchain
        .mockResolvedValueOnce({ address: "bc1qfirst..." })
        .mockReturnValueOnce(tapCall.promise)
        .mockImplementation(() => Promise.resolve({ address: sdkCurrentAddress }))

      const { result, rerender } = renderHook(() => usePaymentRequest())
      await waitFor(() => {
        expect(result.current?.onchainAddress).toBe("bc1qfirst...")
      })
      const tap = await tapAndHold(result)

      mockSelfCustodialWallet.mockReturnValue(walletWith([onchainReceipt("deposit-1")]))
      rerender({})
      await flushEffects()
      expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)

      let outcome: NewOnchainAddressResultType | undefined
      await act(async () => {
        sdkCurrentAddress = "bc1qtapped..."
        tapCall.resolve({ address: "bc1qtapped..." })
        outcome = await tap()
      })
      await flushEffects()

      expect(outcome).toBe(NewOnchainAddressResult.Created)
      expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: false })
      expect(result.current?.onchainAddress).toBe("bc1qtapped...")
    })
  })
})

describe("a request that never settles", () => {
  // Fake timers, but not setImmediate: flushEffects needs it to settle promises.
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  const signalOf = (call: number): AbortSignal =>
    mockCreateReceiveOnchain.mock.calls[call][1].signal
  // What the SDK does with an aborted call: it stops and settles as an error.
  const hungUntilAborted = () => {
    const signal = signalOf(mockCreateReceiveOnchain.mock.calls.length - 1)
    return new Promise<{ errors: { message: string }[] }>((resolve) => {
      signal.addEventListener("abort", () =>
        resolve({ errors: [{ message: "aborted" }] }),
      )
    })
  }
  const runOutTheClock = async () => {
    await act(async () => {
      jest.advanceTimersByTime(ONCHAIN_REQUEST_TIMEOUT_MS)
    })
    await flushEffects()
  }
  const startTap = async (result: { current: ReturnType<typeof usePaymentRequest> }) => {
    let tap: Promise<NewOnchainAddressResultType | undefined> | undefined
    await act(async () => {
      tap = result.current?.generateNewOnchainAddress?.()
    })
    await flushEffects()
    // A thunk, not the promise itself: returned from here, awaiting the helper would
    // wait for the tap to settle.
    return () => tap
  }

  it("cancels it at the deadline, then runs the tap queued behind it", async () => {
    // Regression: requests run one at a time and the SDK call has no timeout, so one
    // hung background request kept every tap behind it waiting until the user left.
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockImplementationOnce(hungUntilAborted)
      .mockResolvedValueOnce({ address: "bc1qfresh..." })
    const { result, rerender } = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")

    mockPendingDeposits.mockReturnValue({ deposits: [pendingDeposit("txid-1")] })
    rerender({})
    await flushEffects()
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)

    const tap = await startTap(result)
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)

    await runOutTheClock()

    expect(signalOf(1).aborted).toBe(true)
    await expect(tap()).resolves.toBe(NewOnchainAddressResult.Created)
    expect(result.current?.onchainAddress).toBe("bc1qfresh...")
    expect(mockRecordAppError).toHaveBeenCalledWith(
      new Error(
        `Self-custodial onchain address request timed out after ${ONCHAIN_REQUEST_TIMEOUT_MS}ms`,
      ),
    )
  })

  it("holds the next request until a late answer is in, so it cannot replace the address behind it", async () => {
    // Regression: the queue moved on at the deadline while the SDK call ran on. The
    // tap behind it published its address, the late call then rotated the SDK to a
    // hidden one, and the next visit showed that instead of the tapped address.
    let stored: unknown = { address: "bc1qfirst...", depositMarker: null }
    mockLoadIssuedOnchainAddress.mockImplementation(() => Promise.resolve(stored))
    mockSaveIssuedOnchainAddress.mockImplementation((_id: string, record: unknown) => {
      stored = record
      return Promise.resolve()
    })
    let sdkCurrentAddress = "bc1qfirst..."
    let rotations = 0
    let answerLate: () => void = () => {}
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: sdkCurrentAddress })
      // An SDK call that does not stop when aborted, and rotates when it does answer.
      .mockImplementationOnce(
        () =>
          new Promise<{ address: string }>((resolve) => {
            answerLate = () => {
              sdkCurrentAddress = "bc1qlate..."
              resolve({ address: sdkCurrentAddress })
            }
          }),
      )
      .mockImplementation(({ newAddress }: { newAddress: boolean }) => {
        if (newAddress) {
          rotations += 1
          sdkCurrentAddress = `bc1qtapped-${rotations}...`
        }
        return Promise.resolve({ address: sdkCurrentAddress })
      })
    const { result, unmount } = renderHook(() => usePaymentRequest())
    await flushEffects()

    const hungTap = await startTap(result)
    await runOutTheClock()
    await expect(hungTap()).resolves.toBe(NewOnchainAddressResult.Failed)

    const tap = await startTap(result)
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)

    await act(async () => {
      answerLate()
    })
    await flushEffects()

    await expect(tap()).resolves.toBe(NewOnchainAddressResult.Created)
    expect(result.current?.onchainAddress).toBe("bc1qtapped-1...")
    unmount()

    // The next visit asks for the SDK's current address without rotating.
    const revisit = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: false })
    expect(revisit.result.current?.onchainAddress).toBe("bc1qtapped-1...")
    expect(stored).toEqual(expect.objectContaining({ address: "bc1qtapped-1..." }))
  })

  it("fails a hung tap, keeps the address on screen and records its late rotation unseen", async () => {
    let lateAnswer: (value: { address: string }) => void = () => {}
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockReturnValueOnce(
        new Promise<{ address: string }>((resolve) => {
          lateAnswer = resolve
        }),
      )
    const { result } = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")

    const tap = await startTap(result)
    await runOutTheClock()

    await expect(tap()).resolves.toBe(NewOnchainAddressResult.Failed)
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")

    mockSaveIssuedOnchainAddress.mockClear()
    await act(async () => {
      lateAnswer({ address: "bc1qlate..." })
    })
    await flushEffects()
    // The SDK has moved on, so the record follows it; the screen keeps what the
    // failure toast promised.
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")
    expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith(
      "sc-account-1",
      expect.objectContaining({ address: "bc1qlate..." }),
    )
  })

  it("reports success when the SDK answered in time but the save crosses the deadline", async () => {
    // Regression: the deadline covered the save too, so an address already on screen
    // came with a failure toast, and the queue moved on before it was recorded.
    let finishSave: () => void = () => {}
    mockSaveIssuedOnchainAddress.mockResolvedValueOnce(undefined).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishSave = resolve
      }),
    )
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockResolvedValueOnce({ address: "bc1qfresh..." })
      .mockResolvedValue({ address: "bc1qfresh..." })
    const { result, rerender } = renderHook(() => usePaymentRequest())
    await flushEffects()

    let settled = false
    const tap = await startTap(result)
    tap()?.then(() => {
      settled = true
    })
    expect(result.current?.onchainAddress).toBe("bc1qfresh...")

    await runOutTheClock()
    mockPendingDeposits.mockReturnValue({ deposits: [pendingDeposit("txid-1")] })
    rerender({})
    await flushEffects()

    expect(settled).toBe(false)
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)
    expect(mockRecordAppError).not.toHaveBeenCalled()
    expect(result.current?.onchainAddressFailed).toBe(false)

    await act(async () => {
      finishSave()
    })
    await flushEffects()

    await expect(tap()).resolves.toBe(NewOnchainAddressResult.Created)
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(3)
  })

  it("fails a tap queued behind a call that never stops, at the tap's own deadline", async () => {
    // Regression: a request's deadline started only once the one ahead had stopped, so a
    // call that ignored its cancellation left every tap behind it spinning for good.
    let answerLate: (value: { address: string }) => void = () => {}
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockReturnValueOnce(
        new Promise<{ address: string }>((resolve) => {
          answerLate = resolve
        }),
      )
      .mockResolvedValue({ address: "bc1qfresh..." })
    const { result } = renderHook(() => usePaymentRequest())
    await flushEffects()

    const hungTap = await startTap(result)
    const queuedTap = await startTap(result)
    await runOutTheClock()
    await expect(hungTap()).resolves.toBe(NewOnchainAddressResult.Failed)

    let queuedOutcome: NewOnchainAddressResultType | undefined
    queuedTap()?.then((outcome) => {
      queuedOutcome = outcome
    })
    await flushEffects()
    // Its own clock started when the call ahead of it gave up.
    expect(queuedOutcome).toBeUndefined()

    await runOutTheClock()
    expect(queuedOutcome).toBe(NewOnchainAddressResult.Failed)
    expect(result.current?.onchainAddress).toBe("bc1qfirst...")

    // When the call ahead finally answers, the expired tap does not reach the SDK.
    await act(async () => {
      answerLate({ address: "bc1qlate..." })
    })
    await flushEffects()
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)
  })

  it("never calls the SDK for a request that ran out of time before reaching it", async () => {
    // The deposit lookup ahead of the SDK call can hang too. Waited on, it would hold
    // the queue for good; and a call sent after the deadline could still rotate.
    mockFindLatestOnchainReceiptId.mockReturnValueOnce(new Promise(() => {}))
    mockReceiveOnchain.mockResolvedValue({ address: "bc1qfresh..." })
    const { result } = renderHook(() => usePaymentRequest())
    await flushEffects()

    const tap = await startTap(result)
    expect(mockReceiveOnchain).not.toHaveBeenCalled()

    await runOutTheClock()

    await expect(tap()).resolves.toBe(NewOnchainAddressResult.Created)
    expect(mockReceiveOnchain.mock.calls).toEqual([[{ newAddress: true }]])
    expect(result.current?.onchainAddress).toBe("bc1qfresh...")
  })
})

describe("a background request overtaken after rotating", () => {
  it("records its rotation so the request behind it does not rotate again", async () => {
    // The overtaken request does not publish, but the SDK has already moved to the
    // new address. Unrecorded, the next request read the old record and rotated a
    // second time: one wasted address per overlap.
    let stored: unknown = { address: "bc1qfirst...", depositMarker: null }
    mockLoadIssuedOnchainAddress.mockImplementation(() => Promise.resolve(stored))
    mockSaveIssuedOnchainAddress.mockImplementation((_id: string, record: unknown) => {
      stored = record
      return Promise.resolve()
    })
    // Only the SDK lookback sees the deposit at first, so the first request rotates.
    mockFindLatestOnchainReceiptId.mockResolvedValue("deposit-1")
    let sdkCurrentAddress = "bc1qfirst..."
    let finishRotation: () => void = () => {}
    mockReceiveOnchain
      .mockImplementationOnce(
        () =>
          new Promise<{ address: string }>((resolve) => {
            finishRotation = () => {
              sdkCurrentAddress = "bc1qrotated..."
              resolve({ address: sdkCurrentAddress })
            }
          }),
      )
      .mockImplementation(() => Promise.resolve({ address: sdkCurrentAddress }))

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(mockReceiveOnchain).toHaveBeenLastCalledWith({ newAddress: true })

    // The loaded history catches up and queues a second request behind the first.
    mockSelfCustodialWallet.mockReturnValue({
      sdk: mockSdk,
      lastReceivedPaymentId: null,
      allTransactions: [onchainReceipt("deposit-1")],
    })
    rerender({})
    await flushEffects()

    await act(async () => {
      finishRotation()
    })
    await flushEffects()

    expect(mockReceiveOnchain.mock.calls).toEqual([
      [{ newAddress: true }],
      [{ newAddress: false }],
    ])
    expect(result.current?.onchainAddress).toBe("bc1qrotated...")
    // The overtaken rotation still lands in the wallet's own history.
    expect(mockRecordIssuedOnchainAddress).toHaveBeenCalledWith(
      "sc-account-1",
      "bc1qrotated...",
    )
  })
})

describe("a tap still running when Receive is left and reopened", () => {
  // Regression: the queue belonged to the screen, so a reopened Receive started with an
  // empty one. It read back the address the tap was replacing and showed it, then the
  // tap's late rotation overwrote the record behind it.
  const holdTapThenReopen = async () => {
    let stored: unknown = { address: "bc1qfirst...", depositMarker: null }
    mockLoadIssuedOnchainAddress.mockImplementation(() => Promise.resolve(stored))
    mockSaveIssuedOnchainAddress.mockImplementation((_id: string, record: unknown) => {
      stored = record
      return Promise.resolve()
    })
    let sdkCurrentAddress = "bc1qfirst..."
    let finishRotation: () => void = () => {}
    mockReceiveOnchain
      .mockResolvedValueOnce({ address: "bc1qfirst..." })
      .mockImplementationOnce(
        () =>
          new Promise<{ address: string }>((resolve) => {
            finishRotation = () => {
              sdkCurrentAddress = "bc1qtapped..."
              resolve({ address: sdkCurrentAddress })
            }
          }),
      )
      .mockImplementation(() => Promise.resolve({ address: sdkCurrentAddress }))

    const first = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(first.result.current?.onchainAddress).toBe("bc1qfirst...")
    })
    let tap: Promise<NewOnchainAddressResultType | undefined> | undefined
    await act(async () => {
      tap = first.result.current?.generateNewOnchainAddress?.()
      await flushEffects()
    })
    first.unmount()

    const reopened = renderHook(() => usePaymentRequest())
    await flushEffects()
    return { reopened, finishRotation, tap: () => tap, stored: () => stored }
  }

  it("holds the reopened screen's request until the tap has rotated", async () => {
    const { reopened, finishRotation } = await holdTapThenReopen()

    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)
    expect(reopened.result.current?.onchainAddress).toBeUndefined()

    await act(async () => {
      finishRotation()
    })
    await flushEffects()

    expect(mockReceiveOnchain.mock.calls).toEqual([
      [{ newAddress: false }],
      [{ newAddress: true }],
      [{ newAddress: false }],
    ])
    expect(reopened.result.current?.onchainAddress).toBe("bc1qtapped...")
  })

  it("leaves the record on the address the reopened screen shows", async () => {
    const { reopened, finishRotation, tap, stored } = await holdTapThenReopen()

    let outcome: NewOnchainAddressResultType | undefined
    await act(async () => {
      finishRotation()
      outcome = await tap()
    })
    await flushEffects()

    expect(outcome).toBe(NewOnchainAddressResult.Created)
    expect(reopened.result.current?.onchainAddress).toBe("bc1qtapped...")
    expect(stored()).toEqual(expect.objectContaining({ address: "bc1qtapped..." }))
    expect(mockSaveIssuedOnchainAddress).toHaveBeenLastCalledWith(
      "sc-account-1",
      expect.objectContaining({ address: "bc1qtapped..." }),
    )
  })

  it("does not hold a different account's request behind it", async () => {
    // Another account has its own wallet, which this rotation cannot move.
    const { finishRotation } = await holdTapThenReopen()
    mockAccountRegistry.mockReturnValue({
      activeAccount: { id: "sc-account-2", type: "self-custodial" },
    })
    mockSelfCustodialWallet.mockReturnValue({
      sdk: { id: "other-sdk" },
      lastReceivedPaymentId: null,
      allTransactions: [],
    })

    const other = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(other.result.current?.onchainAddress).toBe("bc1qfirst...")
    })
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(3)

    await act(async () => {
      finishRotation()
    })
  })

  it("holds a reconnected SDK for the same account behind it", async () => {
    // Regression: the queue was the SDK's, so a reconnect started an empty one. It read
    // back the address the tap was replacing, and the tap's late save then overwrote
    // the record the new connection had written.
    const { finishRotation, stored } = await holdTapThenReopen()
    mockSelfCustodialWallet.mockReturnValue({
      sdk: { id: "reconnected-sdk" },
      lastReceivedPaymentId: null,
      allTransactions: [],
    })

    const reconnected = renderHook(() => usePaymentRequest())
    await flushEffects()
    expect(mockReceiveOnchain).toHaveBeenCalledTimes(2)
    expect(reconnected.result.current?.onchainAddress).toBeUndefined()

    await act(async () => {
      finishRotation()
    })
    await flushEffects()

    expect(reconnected.result.current?.onchainAddress).toBe("bc1qtapped...")
    expect(stored()).toEqual(expect.objectContaining({ address: "bc1qtapped..." }))
  })
})

describe("onchain request telemetry", () => {
  const onchainRequest = [
    "sc_payment_request_created",
    // eslint-disable-next-line camelcase
    { rail: "onchain", has_amount: false },
  ] as const

  it("counts the first address an account is given", async () => {
    renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalled()
    })
    expect(mockMeasure).toHaveBeenCalledTimes(1)
    expect(mockMeasure).toHaveBeenCalledWith(...onchainRequest)
  })

  it("does not count a visit that shows the address already issued", async () => {
    mockLoadIssuedOnchainAddress.mockResolvedValue({
      address: "bc1qtest...",
      depositMarker: null,
    })

    renderHook(() => usePaymentRequest())

    await waitFor(() => {
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalled()
    })
    await flushEffects()
    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)
  })

  /** Each case below waits for the save, then settles: the count is the last thing a
   *  request does, so an address that would count has counted by then. */
  const settledAfterSave = async () => {
    await waitFor(() => {
      expect(mockSaveIssuedOnchainAddress).toHaveBeenCalled()
    })
    await flushEffects()
  }

  it("counts only once the record of the new address is saved", async () => {
    let finishSave: (saved: boolean) => void = () => undefined
    mockSaveIssuedOnchainAddress.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finishSave = resolve
      }),
    )

    renderHook(() => usePaymentRequest())
    await settledAfterSave()
    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)

    await act(async () => finishSave(true))
    expect(mockMeasure).toHaveBeenCalledWith(...onchainRequest)
  })

  it("does not count an address whose record could not be saved", async () => {
    mockSaveIssuedOnchainAddress.mockResolvedValue(false)

    renderHook(() => usePaymentRequest())
    await settledAfterSave()

    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)
  })

  it("does not count an address while the last record could not be read", async () => {
    /** The record it could not read may hold this very address. */
    mockLoadIssuedOnchainAddress.mockRejectedValue(new Error("storage read exploded"))

    renderHook(() => usePaymentRequest())
    await settledAfterSave()

    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)
  })

  it("neither shows nor counts an address that arrives after the screen is gone", async () => {
    let handOut: (value: { address: string }) => void = () => undefined
    mockReceiveOnchain.mockReturnValue(
      new Promise((resolve) => {
        handOut = resolve
      }),
    )

    const { unmount } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(mockReceiveOnchain).toHaveBeenCalled()
    })
    unmount()
    await act(async () => handOut({ address: "bc1qlate..." }))
    await flushEffects()

    expect(mockSaveIssuedOnchainAddress).not.toHaveBeenCalled()
    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)
  })

  it("does not count an address whose screen went while its record was being saved", async () => {
    let finishSave: (saved: boolean) => void = () => undefined
    mockSaveIssuedOnchainAddress.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finishSave = resolve
      }),
    )

    const { unmount } = renderHook(() => usePaymentRequest())
    await settledAfterSave()
    unmount()
    await act(async () => finishSave(true))
    await flushEffects()

    expect(mockMeasure).not.toHaveBeenCalledWith(...onchainRequest)
  })

  it("counts the address of the account switched to, not the one switched from", async () => {
    const handOuts: Array<(value: { address: string }) => void> = []
    mockReceiveOnchain.mockImplementation(
      () =>
        new Promise((resolve) => {
          handOuts.push(resolve)
        }),
    )

    const { result, rerender } = renderHook(() => usePaymentRequest())
    await waitFor(() => {
      expect(handOuts).toHaveLength(1)
    })
    mockAccountRegistry.mockReturnValue({
      activeAccount: { id: "sc-account-2", type: "self-custodial" },
    })
    rerender({})
    await waitFor(() => {
      expect(handOuts).toHaveLength(2)
    })

    await act(async () => handOuts[0]({ address: "bc1qold-account..." }))
    await act(async () => handOuts[1]({ address: "bc1qnew-account..." }))

    await waitFor(() => {
      expect(result.current?.onchainAddress).toBe("bc1qnew-account...")
    })
    await flushEffects()
    expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledTimes(1)
    expect(mockSaveIssuedOnchainAddress).toHaveBeenCalledWith(
      "sc-account-2",
      expect.objectContaining({ address: "bc1qnew-account..." }),
    )
    expect(mockMeasure).toHaveBeenCalledTimes(1)
  })
})
