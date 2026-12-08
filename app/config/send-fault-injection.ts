import { createExternalStore, useExternalStore } from "@app/utils/external-store"

/**
 * A developer-only switch that breaks custodial sends on purpose, so what the app does
 * with a send whose outcome was lost can be tried against a real backend: a send that
 * reaches it and whose answer never comes back, one that never leaves the phone, and a
 * history that can't be read when the next send looks for it.
 *
 * Hard-gated to `__DEV__`, and the link that reads it is only built into a client talking
 * to staging, so nothing here can reach a user or move real money. Held in memory alone:
 * a relaunch, as when trying an app closed mid-send, starts with it off.
 */
export const SendFaultMode = {
  Off: "off",
  /** The send reaches the backend, and its answer is dropped on the way back. */
  DropAnswer: "dropAnswer",
  /** The send never leaves the phone. */
  FailBeforeSend: "failBeforeSend",
  /** The send reaches the backend, and its answer is dropped 90 seconds after it came. */
  SlowThenDrop: "slowThenDrop",
  /** The look for an earlier send fails, as with no connection. */
  HistoryDown: "historyDown",
} as const

export type SendFaultMode = (typeof SendFaultMode)[keyof typeof SendFaultMode]

export const SEND_FAULT_MODES: readonly SendFaultMode[] = Object.values(SendFaultMode)

const isInjectionAvailable = (): boolean => __DEV__

const store = createExternalStore<SendFaultMode>(SendFaultMode.Off)

const getSnapshot = (): SendFaultMode =>
  isInjectionAvailable() ? store.get() : SendFaultMode.Off

export const setSendFaultMode = (mode: SendFaultMode): void => {
  if (!isInjectionAvailable()) return
  store.set(mode)
}

/** Synchronous read for the Apollo link, which sits in no component. */
export const getSendFaultMode = (): SendFaultMode => getSnapshot()

export const useSendFaultMode = (): SendFaultMode => useExternalStore(store, getSnapshot)

/** Test seam: back to off. */
export const resetSendFaultModeForTests = store.reset
