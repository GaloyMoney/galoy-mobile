import { useCallback, useMemo } from "react"

import { useApolloClient } from "@apollo/client"
import { createCustodialSendAttemptReconciler } from "@app/custodial/adapters/send-attempt-guard"
import type { SendAttemptReconciler } from "@app/types/send-attempt"
import { useFocusEffect } from "@react-navigation/native"

import { useIsSelfCustodialAccount } from "./use-is-self-custodial-account"

/** A self-custodial account keeps its lost sends apart, with the send itself. */
const reconcileNothing: SendAttemptReconciler = async () => undefined

/**
 * Reconciles the active account's lost sends with its history while a screen shows that
 * history: when the screen comes to the front, and each time the list it shows changes
 * while it is there. Nothing before the list is shown, and nothing from behind another
 * screen: a lost send may be retried there, and its attempt stands until the sender can
 * see how it ended.
 */
export const useReconcileSendAttempts = (
  shownTransactions: ReadonlyArray<unknown> | null | undefined,
): void => {
  const client = useApolloClient()
  const isSelfCustodial = useIsSelfCustodialAccount()
  const reconcile = useMemo(
    () =>
      isSelfCustodial ? reconcileNothing : createCustodialSendAttemptReconciler(client),
    [client, isSelfCustodial],
  )

  useFocusEffect(
    useCallback(() => {
      if (!shownTransactions) return
      reconcile()
    }, [reconcile, shownTransactions]),
  )
}
