import { useDollarBalanceGate } from "./use-dollar-balance-restricted"
import { useTransferGate } from "./use-transfer-blocked"

type DollarTransferGate = {
  isGated: boolean
  isRegionPending: boolean
}

/**
 * Whether the Transfer may move the Dollar Balance where the member is: closed where the
 * Dollar Balance or transfers between the wallets are restricted. A card holder keeps the
 * Transfer wherever they are, to fund the card (D82), and this is what leaves the dollars
 * out of it. Pending while either region is unknown.
 */
export const useDollarTransferGate = (): DollarTransferGate => {
  const dollarBalanceGate = useDollarBalanceGate()
  const transferGate = useTransferGate()

  return {
    isGated: dollarBalanceGate.isGated || transferGate.isGated,
    isRegionPending: dollarBalanceGate.isRegionPending || transferGate.isRegionPending,
  }
}
