import { useCallback, useEffect } from "react"

import { WalletCurrency } from "@app/graphql/generated"
import { CARD } from "@app/types/amounts"

import { TransferBalance } from "../transfer-balances"
import { TransferWallet } from "./use-transfer-wallets"

type TransferSides = { fromWallet: TransferWallet; toWallet: TransferWallet }

type UseTransferSidesInput = {
  /** Each balance as it stands now. */
  transferWallets: Record<TransferBalance, TransferWallet | undefined>
  fromWallet: TransferWallet | undefined
  toWallet: TransferWallet | undefined
  setWallets: (sides: TransferSides) => void
  saveChoice: (choice: { fromCurrency: WalletCurrency }) => void
}

/** Whether a side still holds what its balance holds now. */
const isSameSide = (current: TransferWallet, side: TransferWallet): boolean =>
  current.id === side.id && current.balance === side.balance

/**
 * The Transfer's two sides. They are copies of the balances taken when chosen, so a
 * balance that moves later, such as the Card Balance landing after the screen opened or a
 * poll, is brought into them: the chips and the amount check read the sides. A new source
 * is saved for the next visit, except the card: the Transfer never opens on a move off it.
 */
export const useTransferSides = ({
  transferWallets,
  fromWallet,
  toWallet,
  setWallets,
  saveChoice,
}: UseTransferSidesInput) => {
  useEffect(() => {
    if (!fromWallet || !toWallet) return
    const currentFrom = transferWallets[fromWallet.kind]
    const currentTo = transferWallets[toWallet.kind]
    if (!currentFrom || !currentTo) return
    const isFromCurrent = isSameSide(currentFrom, fromWallet)
    const isToCurrent = isSameSide(currentTo, toWallet)
    if (isFromCurrent && isToCurrent) return
    setWallets({ fromWallet: currentFrom, toWallet: currentTo })
  }, [transferWallets, fromWallet, toWallet, setWallets])

  const saveSource = useCallback(
    (source: TransferWallet) => {
      const isCardSource = source.kind === CARD
      if (isCardSource) return
      saveChoice({ fromCurrency: source.walletCurrency })
    },
    [saveChoice],
  )

  return { saveSource }
}
