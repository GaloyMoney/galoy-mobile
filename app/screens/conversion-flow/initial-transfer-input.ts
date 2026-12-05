import { ConvertInputType } from "@app/components/transfer-amount-input"
import { WalletCurrency } from "@app/graphql/generated"
import { type TransferInputCurrency } from "@app/store/persistent-state/last-transfer-choice"

type InitialTransferInputParams = {
  lastInputCurrency: TransferInputCurrency | undefined
  isCurrencyVisible: boolean
  fromCurrency: WalletCurrency
}

/**
 * The amount field Transfer focuses first: the one in the currency the user last typed in,
 * wherever the direction has put it. Without a choice, or with a display currency whose
 * field is hidden (a USD display currency has no field of its own), it keeps the screen's
 * default: the display currency field when shown, the From field otherwise.
 */
export const resolveInitialTransferInput = ({
  lastInputCurrency,
  isCurrencyVisible,
  fromCurrency,
}: InitialTransferInputParams): ConvertInputType => {
  if (lastInputCurrency && lastInputCurrency !== "display") {
    return lastInputCurrency === fromCurrency
      ? ConvertInputType.FROM
      : ConvertInputType.TO
  }
  return isCurrencyVisible ? ConvertInputType.CURRENCY : ConvertInputType.FROM
}
