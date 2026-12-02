import React from "react"

import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { useI18nContext } from "@app/i18n/i18n-react"

import { AmountInvalidReason, AmountStatus } from "./payment-details"

export type SendBitcoinDetailsExtraInfoProps = {
  errorMessage?: string
  amountStatus: AmountStatus
  /** Shows the error sheet again, for a line whose details are in it. */
  onPress?: () => void
}

/** The amount step's one error line, drawn in the slot under the amount. */
export const SendBitcoinDetailsExtraInfo = ({
  errorMessage,
  amountStatus,
  onPress,
}: SendBitcoinDetailsExtraInfoProps) => {
  const { LL } = useI18nContext()

  const message = (() => {
    if (errorMessage) return errorMessage
    if (amountStatus.validAmount) return undefined
    switch (amountStatus.invalidReason) {
      case AmountInvalidReason.InsufficientLimit:
        return LL.SendBitcoinScreen.exceedsDailyLimit()
      case AmountInvalidReason.InsufficientBalance:
        return LL.SendBitcoinScreen.amountExceed()
      default:
        return undefined
    }
  })()

  if (!message) return null

  return (
    <GaloyErrorBox
      errorMessage={message}
      filled={false}
      centered
      announce
      onPress={onPress}
      pressHint={onPress && LL.SendBitcoinScreen.errorLineHint()}
    />
  )
}
