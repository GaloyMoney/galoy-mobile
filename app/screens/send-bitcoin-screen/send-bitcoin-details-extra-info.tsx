import React from "react"

import { GaloyErrorBox } from "@app/components/atomic/galoy-error-box"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"

import { AmountInvalidReason, AmountStatus } from "./payment-details"

export type SendBitcoinDetailsExtraInfoProps = {
  errorMessage?: string
  amountStatus: AmountStatus
}

/** The amount step's one error line, drawn in the slot under the amount. */
export const SendBitcoinDetailsExtraInfo = ({
  errorMessage,
  amountStatus,
}: SendBitcoinDetailsExtraInfoProps) => {
  const { LL } = useI18nContext()
  const { formatMoneyAmount } = useDisplayCurrency()

  const message = (() => {
    if (errorMessage) return errorMessage
    if (amountStatus.validAmount) return undefined
    switch (amountStatus.invalidReason) {
      case AmountInvalidReason.InsufficientLimit:
        return LL.SendBitcoinScreen.amountExceedsLimit({
          limit: formatMoneyAmount({ moneyAmount: amountStatus.remainingLimit }),
        })
      case AmountInvalidReason.InsufficientBalance:
        return LL.SendBitcoinScreen.amountExceed({
          balance: formatMoneyAmount({ moneyAmount: amountStatus.balance }),
        })
      default:
        return undefined
    }
  })()

  if (!message) return null

  return <GaloyErrorBox errorMessage={message} filled={false} centered announce />
}
