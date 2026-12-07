import { useEffect, useMemo, useState } from "react"

import { useApolloClient } from "@apollo/client"
import { createCustodialPendingSendLookup } from "@app/custodial/adapters/pending-send-outcome"
import type {
  PendingSendLookup,
  PendingSendOutcome,
  PendingSendWatch,
} from "@app/types/pending-send"

import { useIsSelfCustodialAccount } from "./use-is-self-custodial-account"

/** The wait between one look and the next, so a hold of a few seconds asks a few times. */
export const PENDING_SEND_LOOK_INTERVAL_MS = 1000

/** A self-custodial send reports every send it made as sent until blink-wip#1273 N17, so
 *  none reaches the pending screen, and nothing here follows one yet. */
const neverAnswers: PendingSendLookup = async () => ({ kind: "pending" })

/**
 * What became of a pending send while it is followed: `watching` until one look finds it
 * settled or failed, or `unanswered` once `holdMs` has run out without either. A send with
 * no `watch` holds for `holdMs` and ends unanswered. Nothing is looked at, or reported,
 * after the hold or after unmount, so a send that settles once the sender has left can
 * never bring them back.
 */
export type FollowedPendingSend =
  | { kind: "watching" }
  | { kind: "unanswered" }
  | Exclude<PendingSendOutcome, { kind: "pending" }>

export const usePendingSendOutcome = (
  watch: PendingSendWatch | undefined,
  holdMs: number,
): FollowedPendingSend => {
  const client = useApolloClient()
  const isSelfCustodial = useIsSelfCustodialAccount()
  const lookUp = useMemo(
    () => (isSelfCustodial ? neverAnswers : createCustodialPendingSendLookup(client)),
    [client, isSelfCustodial],
  )
  const [followed, setFollowed] = useState<FollowedPendingSend>({ kind: "watching" })

  const paymentRequest = watch?.paymentRequest
  const sendingWalletId = watch?.sendingWalletId

  useEffect(() => {
    let isOver = false
    let lookTimer: ReturnType<typeof setTimeout> | undefined
    const end = (outcome: FollowedPendingSend) => {
      if (isOver) return
      isOver = true
      clearTimeout(lookTimer)
      setFollowed(outcome)
    }
    const holdTimer = setTimeout(() => end({ kind: "unanswered" }), holdMs)

    const look = async () => {
      if (isOver || !paymentRequest || !sendingWalletId) return
      const outcome = await lookUp({ paymentRequest, sendingWalletId })
      if (isOver) return
      if (outcome.kind !== "pending") {
        end(outcome)
        return
      }
      lookTimer = setTimeout(look, PENDING_SEND_LOOK_INTERVAL_MS)
    }
    look()

    return () => {
      isOver = true
      clearTimeout(holdTimer)
      clearTimeout(lookTimer)
    }
  }, [lookUp, paymentRequest, sendingWalletId, holdMs])

  return followed
}
