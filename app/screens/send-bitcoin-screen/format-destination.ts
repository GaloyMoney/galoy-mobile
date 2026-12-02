import { WalletCurrency } from "@app/graphql/generated"
import { ellipsizeMiddle } from "@app/utils/helper"

import { PaymentDetail } from "./payment-details/index.types"

/** Raw addresses and invoices keep their first 10 and last 8 characters
 *  ("bc1q6pwejx...mg9fq4aw"); readable handles stay whole. */
const RAW_DESTINATION_START = 10
const RAW_DESTINATION_END = 8

type DestinationParams = {
  destination: string
  paymentType: PaymentDetail<WalletCurrency>["paymentType"]
  lnAddressHostname: string
}

/**
 * How a destination reads in the amount and review heroes. The receipt prints recipients
 * by its own rule (receipt-destination.ts).
 */
export const formatDestination = ({
  destination,
  paymentType,
  lnAddressHostname,
}: DestinationParams) => {
  if (paymentType === "intraledger") return `${destination}@${lnAddressHostname}`
  if (paymentType === "lnurl") return destination
  return ellipsizeMiddle(destination, {
    maxLength: RAW_DESTINATION_START + RAW_DESTINATION_END + 3,
    maxResultLeft: RAW_DESTINATION_START,
    maxResultRight: RAW_DESTINATION_END,
  })
}

/** What a tap on the hero's destination copies, on amount entry and review alike: the
 *  destination whole, a username with its host so it pastes as the address it reads as. */
export const copyableDestination = ({
  destination,
  paymentType,
  lnAddressHostname,
}: DestinationParams) =>
  paymentType === "intraledger" ? `${destination}@${lnAddressHostname}` : destination
