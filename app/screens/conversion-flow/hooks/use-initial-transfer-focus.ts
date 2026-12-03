import { useEffect, useRef } from "react"

import { ConvertInputType } from "@app/components/transfer-amount-input"
import { WalletCurrency } from "@app/graphql/generated"
import { resolveInitialTransferInput } from "@app/screens/conversion-flow/initial-transfer-input"
import {
  InputField,
  InputValues,
} from "@app/screens/conversion-flow/use-convert-money-details"
import { type TransferInputCurrency } from "@app/store/persistent-state/last-transfer-choice"

const INPUT_KEY = {
  [ConvertInputType.FROM]: "fromInput",
  [ConvertInputType.TO]: "toInput",
  [ConvertInputType.CURRENCY]: "currencyInput",
} as const

type Params = {
  overlaysReady: boolean
  isCurrencyVisible: boolean
  fromCurrency: WalletCurrency | undefined
  lastInputCurrency: TransferInputCurrency | undefined
  inputFormattedValues: InputValues | null
  inputValues: InputValues
  focusPhysically: (id: InputField["id"]) => void
  setFocusedInputValues: React.Dispatch<React.SetStateAction<InputField | null>>
}

/**
 * Focuses the first amount field once the overlays are ready and the direction is known:
 * the one in the currency the user last typed in, otherwise the screen's default.
 */
export const useInitialTransferFocus = ({
  overlaysReady,
  isCurrencyVisible,
  fromCurrency,
  lastInputCurrency,
  inputFormattedValues,
  inputValues,
  focusPhysically,
  setFocusedInputValues,
}: Params) => {
  const hadInitialFocus = useRef(false)

  useEffect(() => {
    if (hadInitialFocus.current || !overlaysReady || !fromCurrency) return

    const initialId = resolveInitialTransferInput({
      lastInputCurrency,
      isCurrencyVisible,
      fromCurrency,
    })
    const key = INPUT_KEY[initialId]

    setFocusedInputValues({
      ...(inputFormattedValues?.[key] ?? inputValues[key]),
      id: initialId,
      isFocused: true,
    })

    /** The display currency field has no keyboard of its own to raise. */
    if (initialId !== ConvertInputType.CURRENCY) {
      setTimeout(() => focusPhysically(initialId), 10)
    }

    hadInitialFocus.current = true
  }, [
    overlaysReady,
    isCurrencyVisible,
    fromCurrency,
    lastInputCurrency,
    inputFormattedValues,
    inputValues,
    focusPhysically,
    setFocusedInputValues,
  ])
}
