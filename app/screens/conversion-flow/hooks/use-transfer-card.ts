import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useCardBalance } from "@app/hooks/use-card-balance"
import { useCardData } from "@app/hooks/use-card-data"
import { useIsCardBackendAvailable } from "@app/hooks/use-is-card-backend-available"

export type TransferCard = {
  id: string
  /** The sats the card can spend; undefined until blink-card answers. */
  availableSats: number | undefined
}

/**
 * The member's card as a balance the Transfer moves money with (R31): a custodial
 * account's card while it can be used, as on Home. Pending while the card lookup has not
 * answered, so a card holder is never taken for an account without one.
 */
export const useTransferCard = () => {
  const isCardBackendAvailable = useIsCardBackendAvailable()
  const { isSelfCustodial } = useActiveWallet()
  const isCardQueryEnabled = isCardBackendAvailable && !isSelfCustodial

  /** The newest card the member can pay with, as on Home: a physical card ordered on top,
   *  still waiting for its PIN, keeps the card already in use in the Transfer. */
  const { usableCard, hasLoaded, error } = useCardData({ skip: !isCardQueryEnabled })
  const { availableSats } = useCardBalance({ skip: !usableCard })

  const hasLookupFailed = error !== undefined
  const isPending = isCardQueryEnabled && !hasLoaded && !hasLookupFailed
  const transferCard: TransferCard | undefined = usableCard && {
    id: usableCard.id,
    availableSats,
  }

  return { card: transferCard, isPending }
}
