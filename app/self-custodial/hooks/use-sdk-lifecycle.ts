import { useCallback, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"
import RNFS from "react-native-fs"

import {
  type BreezSdkInterface,
  SdkEvent_Tags as SdkEventTags,
} from "@breeztech/breez-sdk-spark-react-native"

import { useRemoteConfig } from "@app/config/feature-flags-context"
import { useBackoffRetry } from "@app/hooks/use-backoff-retry"
import { type NormalizedTransaction } from "@app/types/transaction"
import { ActiveWalletStatus, type WalletState } from "@app/types/wallet"
import { reportError } from "@app/utils/error-logging"
import { logBreadcrumb } from "@app/utils/error-reporting"
import KeyStoreWrapper from "@app/utils/storage/secureStorage"
import { withTimeout } from "@app/utils/with-timeout"

import {
  addSdkEventListener,
  disconnectSdk,
  getUserSettings,
  initSdk,
  removeSdkEventListener,
  SdkStorageRetiredError,
} from "../bridge"
import { storageDirFor } from "../config"
import { scopeLostAttemptsTo } from "../payment-details/lost-attempts"
import { lostAttemptsWalletId } from "../storage/lost-attempts"
import { logSdkEvent, SdkLogLevel } from "../logging"
import { measureObservedPayment } from "../measurement"
import {
  extractObservedPayment,
  paymentEventKey,
  paymentIdFromEventKey,
  PAYMENT_RECEIVED_EVENTS,
  REFRESH_EVENTS,
} from "../providers/sdk-events"
import { depositsToAnnounce, emitNewDeposits } from "../providers/new-deposits"
import {
  clearPendingPayments,
  emitSucceededPayment,
  noteFailedPayment,
  notePendingPayment,
} from "../providers/succeeded-payments"
import { validateStoredNetwork } from "../providers/validate-network"
import {
  getOnlineState,
  getServiceStatus,
  isDegradedStatus,
  OnlineState,
} from "../providers/is-online"
import {
  appendTransactions,
  getSelfCustodialWalletSnapshot,
  loadMoreTransactions,
  mergeOrderedTransactions,
} from "../providers/wallet-snapshot"

import { useLnurlServer } from "./use-lnurl-server"
import { useSparkNetwork } from "./use-spark-network"

type SdkLifecycleState = {
  wallets: WalletState[]
  allTransactions: NormalizedTransaction[]
  status: ActiveWalletStatus
  sdk: BreezSdkInterface | null
  connectedAccountId: string | null
  sdkStableBalanceActive?: boolean
  /** `${event tag}:${payment id}` of the last received payment event (see
   * paymentEventKey); null until one arrives. Tag-aware so a Pending →
   * Succeeded transition for the same payment is a distinct value. */
  lastPaymentEventKey: string | null
  /** The payment id alone, for consumers that look the payment up by id and
   * must not re-trigger on settlement of an already-seen payment. */
  lastReceivedPaymentId: string | null
  hasMoreTransactions: boolean
  loadingMore: boolean
  loadMore: () => Promise<void>
  refreshWallets: () => Promise<void>
  refreshStableBalanceActive: () => Promise<void>
}

const OFFLINE_EXEMPT_STATUSES: readonly ActiveWalletStatus[] = [
  ActiveWalletStatus.Error,
  ActiveWalletStatus.Unavailable,
]

const RECONNECT_BACKOFF_MS: readonly number[] = [1000, 3000, 9000]
export const WALLET_SNAPSHOT_TIMEOUT_MS = 10000

type RefreshLoop = {
  sdk: BreezSdkInterface
  pending: boolean
  waiters: (() => void)[]
}

const teardownSdk = async (
  sdk: BreezSdkInterface,
  listenerId: string | null,
): Promise<void> => {
  if (listenerId) await removeSdkEventListener(sdk, listenerId)
  await disconnectSdk(sdk)
}

/** Read before the SDK creates the directory. An unreadable one counts as existing, so
 *  a failed check never hides a deposit. */
const isStorageAbsent = async (storageDir: string): Promise<boolean> => {
  try {
    return !(await RNFS.exists(storageDir))
  } catch {
    return false
  }
}

export const useSdkLifecycle = (
  activeSelfCustodialAccountId: string | null,
  retryCount: number,
): SdkLifecycleState => {
  const network = useSparkNetwork()
  const { domain: lnurlDomain } = useLnurlServer()
  const { selfCustodialDepositClaimLeewayVbyte } = useRemoteConfig()
  const [wallets, setWallets] = useState<WalletState[]>([])
  const [allTransactions, setAllTransactions] = useState<NormalizedTransaction[]>([])
  const [status, setStatus] = useState<ActiveWalletStatus>(ActiveWalletStatus.Unavailable)
  const [sdkStableBalanceActive, setSdkStableBalanceActive] = useState<boolean>()
  const [lastPaymentEventKey, setLastPaymentEventKey] = useState<string | null>(null)
  const [hasMoreTransactions, setHasMoreTransactions] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [sdk, setSdk] = useState<BreezSdkInterface | null>(null)
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null)
  const sdkRef = useRef<BreezSdkInterface | null>(null)
  const listenerIdRef = useRef<string | null>(null)
  const abortRef = useRef(false)
  /** The refresh drain loop in flight, if any, and the connection it refreshes. */
  const refreshLoopRef = useRef<RefreshLoop | null>(null)
  const rawTxOffsetRef = useRef(0)
  /**
   * The leeway only feeds the SDK config at connect time, so hold it in a ref:
   * a remote-config change must not tear down and reconnect the live wallet.
   */
  const depositClaimLeewayRef = useRef(selfCustodialDepositClaimLeewayVbyte)
  depositClaimLeewayRef.current = selfCustodialDepositClaimLeewayVbyte
  const { schedule: scheduleBackoffRetry, reset: resetBackoff } =
    useBackoffRetry(RECONNECT_BACKOFF_MS)

  // A drain loop linearizes concurrent refreshes of one connection (10s poll,
  // AppState change, SDK events): only one runOnce executes at a time, and any
  // overlapping call sets the loop's `pending` so it reruns once it returns.
  // Every caller awaits only the iteration that serves it (the loop's waiters):
  // fresh data before pull-to-refresh retracts, without waiting on the whole
  // drain loop. The loop belongs to the connection it was started for: after an
  // account switch the new connection starts its own instead of queueing behind
  // the old one, whose reruns would refresh nothing but the connection it left.
  // The require-atomic-updates disables below (post-await ref writes) are safe
  // under that invariant.
  const refreshWallets = useCallback(async () => {
    const sdk = sdkRef.current
    if (!sdk) return
    const running = refreshLoopRef.current
    if (running?.sdk === sdk) {
      // The in-flight do/while below reruns while `pending` is set; this
      // caller's waiter resolves when the rerun serving it completes — not
      // before any data landed (the spinner would retract on stale values),
      // and not after the loop's open-ended lifetime either.
      const served = new Promise<void>((resolve) => {
        running.waiters.push(resolve)
      })
      running.pending = true
      await served
      return
    }
    const loop: RefreshLoop = { sdk, pending: false, waiters: [] }
    const settled = new Promise<void>((resolve) => {
      loop.waiters.push(resolve)
    })
    refreshLoopRef.current = loop

    const isStale = () => sdkRef.current !== sdk

    const runOnce = async () => {
      try {
        const snapshot = await withTimeout(
          getSelfCustodialWalletSnapshot(sdk, rawTxOffsetRef.current),
          WALLET_SNAPSHOT_TIMEOUT_MS,
          "wallet snapshot",
        )
        if (isStale()) return
        setWallets(snapshot.wallets)
        setAllTransactions(snapshot.allTransactions)
        setHasMoreTransactions(snapshot.hasMore)
        rawTxOffsetRef.current = snapshot.rawTransactionCount // eslint-disable-line require-atomic-updates

        const serviceStatus = await getServiceStatus()
        /** A switch while the service status was asked has already cleared the balance
         *  for the next account: marking it ready would show that empty balance as 0. */
        if (isStale()) return
        const nextStatus = isDegradedStatus(serviceStatus)
          ? ActiveWalletStatus.Degraded
          : ActiveWalletStatus.Ready
        setStatus(nextStatus)
        resetBackoff()
      } catch (err) {
        logSdkEvent(SdkLogLevel.Error, `Failed to refresh wallets: ${err}`)
        reportError("Refresh", err)
        const onlineState = await getOnlineState()
        if (isStale()) return
        setStatus((prev) => {
          if (OFFLINE_EXEMPT_STATUSES.includes(prev)) return prev
          if (onlineState === OnlineState.Offline) return ActiveWalletStatus.Offline
          if (onlineState === OnlineState.Unknown) {
            logBreadcrumb(
              `[SparkSDK] connectivity check failed; preserving previous status`,
            )
            if (prev === ActiveWalletStatus.Loading) return ActiveWalletStatus.Error
            return prev
          }
          if (prev === ActiveWalletStatus.Ready || prev === ActiveWalletStatus.Offline) {
            return ActiveWalletStatus.Offline
          }
          return prev === ActiveWalletStatus.Loading ? ActiveWalletStatus.Error : prev
        })
        scheduleBackoffRetry(() => {
          if (sdkRef.current) refreshWallets()
        })
      }
    }

    // The drain loop runs detached (runOnce never rejects — its catch handles
    // everything); each iteration serves the waiters registered before it
    // started, and anyone arriving mid-iteration re-arms `pending` to be served
    // by the next. A replaced connection stops it: its reruns could only be
    // dropped as stale.
    ;(async () => {
      try {
        do {
          const waiters = loop.waiters
          loop.waiters = []
          loop.pending = false
          await runOnce()
          for (const resolve of waiters) resolve()
        } while (loop.pending && !isStale())
      } finally {
        if (refreshLoopRef.current === loop) refreshLoopRef.current = null // eslint-disable-line require-atomic-updates
        // Belt and braces: a waiter can only be left behind if the loop exits
        // abnormally or its connection was replaced; never strand its caller.
        const leftover = loop.waiters
        loop.waiters = [] // eslint-disable-line require-atomic-updates
        for (const resolve of leftover) resolve()
      }
    })()
    await settled
  }, [resetBackoff, scheduleBackoffRetry])

  useEffect(() => {
    /** All of this belongs to the account it was read for, paging included: the next
     *  account starts from its own first page, and a page still loading for the previous
     *  one must not hold its pagination back. */
    setWallets([])
    setAllTransactions([])
    setHasMoreTransactions(false)
    setLoadingMore(false)
    rawTxOffsetRef.current = 0

    if (!activeSelfCustodialAccountId) {
      setStatus(ActiveWalletStatus.Unavailable)
      return
    }

    setStatus(ActiveWalletStatus.Loading)

    let mounted = true
    abortRef.current = false
    const accountId = activeSelfCustodialAccountId

    const connectAndListen = async (mnemonic: string) => {
      const storageDir = storageDirFor(accountId, network)
      const freshStorage = await isStorageAbsent(storageDir)
      const connectedSdk = await initSdk({
        mnemonic,
        storageDir,
        network,
        leewaySatPerVbyte: depositClaimLeewayRef.current,
        lnurlDomain,
      })
      if (abortRef.current || !mounted) {
        await teardownSdk(connectedSdk, null)
        return
      }

      /** Before any send can see the wallet: lost attempts are its own, not another's. */
      scopeLostAttemptsTo(lostAttemptsWalletId(accountId, network))
      sdkRef.current = connectedSdk
      setSdk(connectedSdk)
      setConnectedAccountId(accountId)

      /** Deposits the first sync turns up were already there: only later ones are new. */
      let hasSynced = false
      const listenerId = await addSdkEventListener(connectedSdk, async (event) => {
        if (!mounted) return
        if (event.tag === SdkEventTags.Synced) hasSynced = true
        if (hasSynced && event.tag === SdkEventTags.NewDeposits) {
          const deposits = depositsToAnnounce(event.inner.newDeposits, { freshStorage })
          if (deposits.length > 0) emitNewDeposits(deposits)
        }

        /** Ahead of the refresh filter: a failed send is not a refresh event, but it is
         *  the only word a pending send gets of its failure. Gated to Enhanced inside. */
        const observedPayment = extractObservedPayment(event)
        if (observedPayment) measureObservedPayment(observedPayment)
        if (observedPayment && event.tag === SdkEventTags.PaymentPending) {
          notePendingPayment(observedPayment)
        }
        if (observedPayment && event.tag === SdkEventTags.PaymentSucceeded) {
          emitSucceededPayment(observedPayment)
        }
        if (observedPayment && event.tag === SdkEventTags.PaymentFailed) {
          noteFailedPayment(observedPayment)
        }

        if (!REFRESH_EVENTS.has(event.tag)) return

        if (PAYMENT_RECEIVED_EVENTS.has(event.tag)) {
          const eventKey = paymentEventKey(event)
          if (eventKey) setLastPaymentEventKey(eventKey)
        }
        await refreshWallets()
      })
      if (abortRef.current || !mounted) {
        await teardownSdk(connectedSdk, listenerId)
        return
      }
      listenerIdRef.current = listenerId

      refreshWallets()

      getUserSettings(connectedSdk)
        .then((settings) => {
          if (mounted) {
            setSdkStableBalanceActive(settings.stableBalanceActiveLabel !== undefined)
          }
        })
        .catch((err) => {
          logSdkEvent(SdkLogLevel.Error, `getUserSettings failed: ${err}`)
        })
    }

    const initialize = async () => {
      const stored = await KeyStoreWrapper.readMnemonicWithStatus(accountId)
      // A keystore that could not answer is not an account without a wallet.
      // Unavailable is terminal for this account, so scoring a transient
      // failure as such tells the user their wallet is gone, which Error does
      // not. Recovery from here is not automatic though: the backoff retry is
      // armed inside refreshWallets and gated on a live SDK, and this path
      // never connected one.
      if (stored.status === "failed") {
        if (mounted) setStatus(ActiveWalletStatus.Error)
        return
      }
      if (stored.status === "absent") {
        if (mounted) setStatus(ActiveWalletStatus.Unavailable)
        return
      }
      const mnemonic = stored.value

      const networkValid = await validateStoredNetwork(accountId, network)
      if (!networkValid) {
        if (mounted) setStatus(ActiveWalletStatus.Error)
        return
      }

      /** The account can change while the mnemonic and network are read: deleting a
       *  wallet switches away from it first. A cancelled run must not connect at all,
       *  or it writes the deleted wallet's lines past the log cut. */
      if (!mounted) return
      setStatus(ActiveWalletStatus.Loading)
      await connectAndListen(mnemonic)
    }

    initialize().catch((err) => {
      // initSdk refused a wallet that is being deleted; nothing went wrong
      if (err instanceof SdkStorageRetiredError) return
      logSdkEvent(SdkLogLevel.Error, `SDK init failed: ${err}`)
      reportError("SDK init", err)
      if (mounted) setStatus(ActiveWalletStatus.Error)
    })

    return () => {
      mounted = false
      abortRef.current = true
      resetBackoff()
      clearPendingPayments()

      const sdk = sdkRef.current
      const listenerId = listenerIdRef.current
      sdkRef.current = null
      listenerIdRef.current = null
      setSdk(null)
      setConnectedAccountId(null)

      if (!sdk) return
      teardownSdk(sdk, listenerId).catch((err) => {
        reportError("SDK cleanup", err)
      })
    }
    /* `lnurlDomain` is deliberately out of this array. It is a pure function of
       `network`, which is in it, so in a release build it cannot change without also
       changing something that already re-runs this. The one case that would move it
       alone is the developer outage switch, and tearing down a connected wallet to
       apply a debug toggle is a worse trade than asking for a reload — which is what
       the developer screen's control says to do. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryCount, refreshWallets, activeSelfCustodialAccountId, resetBackoff, network])

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return
      refreshWallets().catch((err) => {
        reportError("AppState refresh", err)
      })
    })
    return () => subscription.remove()
  }, [refreshWallets])

  useEffect(() => {
    const CONNECTIVITY_POLL_MS = 10000
    const interval = setInterval(() => {
      if (!sdkRef.current) return
      if (AppState.currentState !== "active") return
      refreshWallets().catch((err) => {
        reportError("Polling refresh", err)
      })
    }, CONNECTIVITY_POLL_MS)
    return () => clearInterval(interval)
  }, [refreshWallets])

  const loadMore = useCallback(async () => {
    const sdk = sdkRef.current
    if (!sdk || loadingMore || !hasMoreTransactions) return
    /** A page asked of a connection that an account switch has since replaced belongs to
     *  the account the user left: merging it would list that account's payments under the
     *  new one, and settling it would end a page the new account may be loading itself. */
    const isStale = () => sdkRef.current !== sdk
    setLoadingMore(true)
    try {
      const result = await loadMoreTransactions(sdk, rawTxOffsetRef.current)
      if (isStale()) return
      rawTxOffsetRef.current += result.rawCount
      setHasMoreTransactions(result.hasMore)
      setWallets((prev) => appendTransactions(prev, result.transactions))
      setAllTransactions((prev) => mergeOrderedTransactions(prev, result.transactions))
    } catch (err) {
      logSdkEvent(SdkLogLevel.Error, `Failed to load more transactions: ${err}`)
    } finally {
      if (!isStale()) setLoadingMore(false)
    }
  }, [loadingMore, hasMoreTransactions])

  const refreshStableBalanceActive = useCallback(async () => {
    if (!sdkRef.current) return
    try {
      const settings = await getUserSettings(sdkRef.current)
      setSdkStableBalanceActive(settings.stableBalanceActiveLabel !== undefined)
    } catch (err) {
      logSdkEvent(SdkLogLevel.Error, `Failed to refresh user settings: ${err}`)
      reportError("Refresh user settings", err)
    }
  }, [])

  // Derived, not separate state: equal-by-value ids keep effect deps stable
  // across a Pending -> Succeeded transition, preserving the id-keyed
  // consumers' behavior.
  const lastReceivedPaymentId = paymentIdFromEventKey(lastPaymentEventKey)

  return {
    wallets,
    allTransactions,
    status,
    sdk,
    connectedAccountId,
    sdkStableBalanceActive,
    lastPaymentEventKey,
    lastReceivedPaymentId,
    hasMoreTransactions,
    loadingMore,
    loadMore,
    refreshWallets,
    refreshStableBalanceActive,
  }
}
