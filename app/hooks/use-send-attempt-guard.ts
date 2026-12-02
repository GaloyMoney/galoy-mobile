import { useMemo } from "react"

import { useApolloClient } from "@apollo/client"
import { createCustodialSendAttemptGuard } from "@app/custodial/adapters/send-attempt-guard"
import type { SendAttemptGuard } from "@app/types/send-attempt"

import { useIsSelfCustodialAccount } from "./use-is-self-custodial-account"

/** A self-custodial send guards itself inside the send (runSelfCustodialSend), so its
 *  guard here only sends. */
const sendUnguarded: SendAttemptGuard = async ({ send }) => ({
  kind: "sent",
  result: await send(),
})

/** The guard that keeps a send whose outcome was lost from being paid again, for the
 *  active account. */
export const useSendAttemptGuard = (): SendAttemptGuard => {
  const client = useApolloClient()
  const isSelfCustodial = useIsSelfCustodialAccount()
  return useMemo(
    () => (isSelfCustodial ? sendUnguarded : createCustodialSendAttemptGuard(client)),
    [client, isSelfCustodial],
  )
}
