import { useEffect, useRef } from "react"

import { ConvertInputType } from "@app/components/transfer-amount-input"
import {
  InputField,
  InputValues,
} from "@app/screens/conversion-flow/use-convert-money-details"

const INPUT_KEY = {
  [ConvertInputType.FROM]: "fromInput",
  [ConvertInputType.TO]: "toInput",
  [ConvertInputType.CURRENCY]: "currencyInput",
} as const

type Params = {
  overlaysReady: boolean
  /** From resolveInitialTransferInput; undefined until the direction is known. */
  initialId: ConvertInputType | undefined
  inputFormattedValues: InputValues | null
  inputValues: InputValues
  focusPhysically: (id: InputField["id"]) => void
  setFocusedInputValues: React.Dispatch<React.SetStateAction<InputField | null>>
}

/**
 * Focuses the first amount field once the overlays are ready and the direction is known:
 * the one in the currency the user last typed in, otherwise the screen's default.
 * Returns whether that has happened, so the screen can draw the highlight before it does.
 */
export const useInitialTransferFocus = ({
  overlaysReady,
  initialId,
  inputFormattedValues,
  inputValues,
  focusPhysically,
  setFocusedInputValues,
}: Params) => {
  const hadInitialFocus = useRef(false)

  useEffect(() => {
    if (hadInitialFocus.current || !overlaysReady || !initialId) return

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
    initialId,
    inputFormattedValues,
    inputValues,
    focusPhysically,
    setFocusedInputValues,
  ])

  return hadInitialFocus
}
