import React from "react"
import { Text } from "@rn-vui/themed"

import CustomModal from "@app/components/custom-modal/custom-modal"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { toBtcMoneyAmount } from "@app/types/amounts"

import { CardMoveConfirmation } from "./hooks/use-card-move-confirmation"

type Props = {
  /** The held move's question, or undefined when nothing is held. */
  confirmation?: CardMoveConfirmation
  onConfirm: () => void
  onDismiss: () => void
}

/**
 * Asks the member whether to send a card move anyway: the last top-up is with support and
 * may still reach the Card Balance, with its amount, or the last move can't be checked.
 * Either way, sending this one may move both.
 */
export const CardMoveConfirmationModal: React.FC<Props> = ({
  confirmation,
  onConfirm,
  onDismiss,
}) => {
  const { LL } = useI18nContext()
  const { formatMoneyAmount } = useDisplayCurrency()

  const isVisible = confirmation !== undefined
  const pendingAmountSats = confirmation?.pendingAmountSats
  const message =
    pendingAmountSats === undefined
      ? LL.CardFlow.CardBalanceTransfer.earlierTransferUnreadable()
      : LL.CardFlow.CardBalanceTransfer.earlierTopUpWithSupport({
          amount: formatMoneyAmount({ moneyAmount: toBtcMoneyAmount(pendingAmountSats) }),
        })

  return (
    <CustomModal
      isVisible={isVisible}
      toggleModal={onDismiss}
      title={LL.CardFlow.CardBalanceTransfer.sendAnywayTitle()}
      body={<Text type="p2">{message}</Text>}
      primaryButtonTitle={LL.CardFlow.CardBalanceTransfer.sendAnyway()}
      primaryButtonOnPress={onConfirm}
      secondaryButtonTitle={LL.common.cancel()}
      secondaryButtonOnPress={onDismiss}
    />
  )
}
