import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { createSelfCustodialTransactionLabelStore } from "@app/self-custodial/adapters/transaction-label"
import { type TransactionLabelStore } from "@app/types/transaction-label"
import { AccountType } from "@app/types/wallet"
import { sanitizeTransactionLabel } from "@app/utils/transaction-label"

import { useAccountRegistry } from "./use-account-registry"

export type TransactionLabelState = {
  label: string
  setLabel: (label: string) => void
  /** Stores the label as it stands, cleaned. Safe to call often: an unchanged one is skipped. */
  save: () => void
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

  const [label, setLabelState] = useState("")
  const labelRef = useRef("")
  /** The label the store holds: undefined until it is known, so nothing is saved blind;
   *  null after a failed write, so the next save tries again. */
  const storedRef = useRef<string | null | undefined>(undefined)
  const hasTypedRef = useRef(false)

  useEffect(() => {
    storedRef.current = undefined
    hasTypedRef.current = false
    if (!store) return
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

  // Leaving the screen while typing never fires a blur: keep what was typed.
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => () => saveRef.current(), [])

  return { label, setLabel, save }
}
