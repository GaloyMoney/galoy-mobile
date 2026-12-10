import { DefaultContext } from "@apollo/client"

import { useSendAttemptAccountLazyQuery } from "@app/graphql/generated"

/**
 * The Blink account a card move is kept for. The account registry gives every custodial
 * profile on the phone the same id, so a move one profile kept would be asked for under
 * another's; the account's own id tells them apart. Read when the move starts, from what
 * the app already holds for the signed-in account, and asked for only when it holds none:
 * each sign-in has its own client and cache, restored only for its own token. A read that
 * fails throws, and nothing moves.
 */
export const useCardMoveOwner = () => {
  const [readAccount] = useSendAttemptAccountLazyQuery({ fetchPolicy: "cache-first" })

  return async (context?: DefaultContext): Promise<string | undefined> => {
    const { data, error } = await readAccount({ context })
    if (error) throw error
    return data?.me?.defaultAccount?.id
  }
}
