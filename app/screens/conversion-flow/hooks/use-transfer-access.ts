import { useDollarBalanceRestrictionGuard } from "@app/hooks/use-dollar-balance-restriction-guard"
import { useDollarTransferGate } from "@app/hooks/use-dollar-transfer-gate"
import { useTransferBlockedGuard } from "@app/hooks/use-transfer-blocked-guard"
import { CARD, CardCurrency } from "@app/types/amounts"

import { useTransferCard } from "./use-transfer-card"

type UseTransferAccessInput = {
  /** The destination the route asks for; only the member's own card can be one. */
  requestedDestination: CardCurrency | undefined
  isDrainConversion: boolean
}

/**
 * Who may open the Transfer, and with which balances. A drain conversion waives the region
 * restriction that would otherwise bounce a restricted user home: emptying the dollar
 * balance is the one way to migrate or to switch to Anon Mode, and the flow arming the flag
 * (not a deep-linkable param) is what confirms it. A card holder keeps the Transfer
 * wherever they are, since it is how they fund the card (D82); where the Dollar Balance or
 * transfers are restricted, the Dollar Balance is left out of its choices instead, so only
 * the card's moves remain. The card lookup is waited on like the region, since it decides
 * which guard applies; when the card was asked for and the lookup failed, no guard runs
 * until it's known.
 */
export const useTransferAccess = ({
  requestedDestination,
  isDrainConversion,
}: UseTransferAccessInput) => {
  const {
    card,
    isPending: isCardPending,
    hasLookupFailed,
    retryLookup: retryCardLookup,
  } = useTransferCard()
  const isCardHolder = card !== undefined
  /** Asked for the card, as Add funds does, without knowing whether there is one: the
   *  member is told and can try again, rather than handed a Transfer without the card. */
  const isCardDestinationRequested = requestedDestination === CARD
  const isCardUnknown = isCardDestinationRequested && hasLookupFailed

  const isGuardEnabled =
    !isDrainConversion && !isCardHolder && !isCardPending && !isCardUnknown
  const dollarBalanceGuard = useDollarBalanceRestrictionGuard({ enabled: isGuardEnabled })
  const transferGuard = useTransferBlockedGuard({ enabled: isGuardEnabled })
  const dollarTransferGate = useDollarTransferGate()

  const isRefused = dollarBalanceGuard.isGated || transferGuard.isGated
  const isCardHolderDollarPending = isCardHolder && dollarTransferGate.isRegionPending
  const isPending =
    dollarBalanceGuard.isRegionPending ||
    transferGuard.isRegionPending ||
    isCardHolderDollarPending ||
    isCardPending
  const isDollarBalanceOffered = !dollarTransferGate.isGated || isDrainConversion
  /** A link that asks for the card without one opens the usual Transfer. */
  const isCardDestination = isCardHolder && isCardDestinationRequested
  const destination = isCardDestination ? CARD : undefined

  return {
    card,
    destination,
    isDollarBalanceOffered,
    isRefused,
    isPending,
    isCardUnknown,
    retryCardLookup,
  }
}
