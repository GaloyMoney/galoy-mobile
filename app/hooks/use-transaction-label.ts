import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Keyboard } from "react-native"

import { createSelfCustodialTransactionLabelStore } from "@app/self-custodial/adapters/transaction-label"
import {
  hasSeenTransactionLabelNotice,
  markTransactionLabelNoticeSeen,
} from "@app/self-custodial/storage/transaction-label-notice"
import { type TransactionLabelStore } from "@app/types/transaction-label"
import { AccountType } from "@app/types/wallet"
import { sanitizeTransactionLabel } from "@app/utils/transaction-label"

import { useAccountRegistry } from "./use-account-registry"

export type TransactionLabelState = {
  label: string
  setLabel: (label: string) => void
  /** Stores the label as it stands, cleaned. Safe to call often: an unchanged one is skipped. */
  save: () => void
  /** For the field's focus: the first one on a self-custodial account opens the notice. */
  onFocus: () => void
  /** The one-time notice that a self-custodial note stays on this phone. */
  isNoticeVisible: boolean
  dismissNotice: () => void
}

/**
 * The private label of one payment. Self-custodial accounts keep it on this device;
 * a custodial label is only held while the screen is open, until the backend saves it.
 */
export const useTransactionLabel = (txId: string): TransactionLabelState => {
  const { activeAccount } = useAccountRegistry()
  const accountId = activeAccount?.id
  const isSelfCustodial = activeAccount?.type === AccountType.SelfCustodial

  const store = useMemo<TransactionLabelStore | undefined>(
    () =>
      isSelfCustodial && accountId
        ? createSelfCustodialTransactionLabelStore(accountId)
        : undefined,
    [isSelfCustodial, accountId],
  )

  /** Read once, for the first frame: a label already in memory shows with the screen. */
  const [initialLabel] = useState(() => store?.cached(txId))
  const [label, setLabelState] = useState(initialLabel ?? "")
  const labelRef = useRef(initialLabel ?? "")
  /** The label the store holds: undefined until it is known, so nothing is saved blind;
   *  null after a failed write, so the next save tries again. */
  const storedRef = useRef<string | null | undefined>(initialLabel)
  const hasTypedRef = useRef(false)

  useEffect(() => {
    storedRef.current = undefined
    hasTypedRef.current = false
    if (!store) return
    const cached = store.cached(txId)
    if (cached !== undefined) {
      storedRef.current = cached
      labelRef.current = cached
      setLabelState(cached)
      return
    }
    let isCurrent = true
    store.load(txId).then((loaded) => {
      if (!isCurrent || loaded === undefined) return
      storedRef.current = loaded
      // A label typed while the store was still loading wins over the stored one.
      if (hasTypedRef.current) return
      labelRef.current = loaded
      setLabelState(loaded)
    })
    return () => {
      isCurrent = false
    }
  }, [store, txId])

  const setLabel = useCallback((next: string) => {
    hasTypedRef.current = true
    labelRef.current = next
    setLabelState(next)
  }, [])

  const save = useCallback(() => {
    if (!store || storedRef.current === undefined) return
    const cleaned = sanitizeTransactionLabel(labelRef.current)
    if (cleaned !== labelRef.current) {
      labelRef.current = cleaned
      setLabelState(cleaned)
    }
    if (cleaned === storedRef.current) return
    storedRef.current = cleaned
    store.save(txId, cleaned).then((stored) => {
      // Not stored: let the next save try again.
      if (!stored && storedRef.current === cleaned) storedRef.current = null
    })
  }, [store, txId])

  /** Unknown until read, and then shown at most once per install, whatever the account. */
  const noticeSeenRef = useRef<boolean | undefined>(undefined)
  const [isNoticeVisible, setIsNoticeVisible] = useState(false)

  useEffect(() => {
    if (!isSelfCustodial) return
    let isCurrent = true
    hasSeenTransactionLabelNotice().then((seen) => {
      if (isCurrent) noticeSeenRef.current = seen
    })
    return () => {
      isCurrent = false
    }
  }, [isSelfCustodial])

  const onFocus = useCallback(() => {
    if (!isSelfCustodial || noticeSeenRef.current !== false) return
    noticeSeenRef.current = true
    // Marked as soon as it shows: closing the app over it must not bring it back.
    markTransactionLabelNoticeSeen()
    // Over a rising keyboard the popup has no room left for its title and text.
    Keyboard.dismiss()
    setIsNoticeVisible(true)
  }, [isSelfCustodial])

  const dismissNotice = useCallback(() => setIsNoticeVisible(false), [])

  // Leaving the screen while typing never fires a blur: keep what was typed.
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => () => saveRef.current(), [])

  return { label, setLabel, save, onFocus, isNoticeVisible, dismissNotice }
}
