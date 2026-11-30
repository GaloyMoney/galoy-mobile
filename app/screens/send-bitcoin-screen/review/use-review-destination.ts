import { WalletCurrency } from "@app/graphql/generated"
import { useAppConfig } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"

import { formatDestination } from "../format-destination"
import { PaymentDetail } from "../payment-details/index.types"

/**
 * Review reads the destination in its hero, as amount entry does, and carries the payment
 * type as a row of its details card.
 *
 * The caption is amount entry's: a raw address or invoice in its short form, a username
 * with its host. A copy takes the destination whole, except a username, which goes with
 * its host so it can be pasted as an address.
 */
export const useReviewDestination = ({
  destination,
  paymentType,
}: {
  destination: string
  paymentType: PaymentDetail<WalletCurrency>["paymentType"]
}): { caption: string; typeLabel: string; copyText: string } => {
  const { LL } = useI18nContext()
  const {
    appConfig: {
      galoyInstance: { lnAddressHostname },
    },
  } = useAppConfig()

  const caption = formatDestination({ destination, paymentType, lnAddressHostname })

  return {
    caption,
    typeLabel: {
      intraledger: LL.common.intraledger(),
      onchain: LL.common.onchain(),
      lightning: LL.common.lightning(),
      lnurl: LL.common.lightning(),
      spark: LL.common.spark(),
    }[paymentType],
    copyText: paymentType === "intraledger" ? caption : destination,
  }
}
