import { useCallback, useRef } from "react"
import { Alert } from "react-native"
import fetch from "cross-fetch"

import { useI18nContext } from "@app/i18n/i18n-react"
import { isHttpsUrl } from "@app/utils/lnurl"

import { ReceiveDestination } from "../../send-bitcoin-screen/payment-destination/index.types"
import { Invoice } from "../payment/index.types"

type LnurlWithdrawablePr = {
  info?: {
    data?: {
      invoiceType?: string
      paymentRequest?: string
    } | null
  } | null
}

export const useLnurlWithdraw = (pr: LnurlWithdrawablePr | null | undefined) => {
  const { LL } = useI18nContext()
  /** The NFC modal keeps the function it opened with while it waits for a card, so the
   *  request is read when the card is: an invoice the screen stopped offering meanwhile,
   *  as a card deposit does once a payment reached it, isn't sent. */
  const prRef = useRef(pr)
  prRef.current = pr

  const receiveViaNFC = useCallback(
    async (destination: ReceiveDestination) => {
      const request = prRef.current
      if (
        request?.info?.data?.invoiceType !== Invoice.Lightning ||
        !request.info.data.paymentRequest
      ) {
        Alert.alert(LL.RedeemBitcoinScreen.error())
        return
      }

      const { callback, k1 } = destination.validDestination

      // Defense in depth: resolveLnurlDestination already gates the callback to
      // https, but this hook fetches it directly, so enforce it here too.
      if (!isHttpsUrl(callback)) {
        Alert.alert(LL.RedeemBitcoinScreen.redeemingError())
        return
      }

      const urlObject = new URL(callback)
      const searchParams = urlObject.searchParams
      searchParams.set("k1", k1)
      searchParams.set("pr", request.info.data.paymentRequest)

      const url = urlObject.toString()

      const result = await fetch(url)
      if (!result.ok) {
        console.error(result.text(), "error with submitting withdrawalRequest")
        Alert.alert(LL.RedeemBitcoinScreen.submissionError())
        return
      }

      const lnurlResponse = await result.json()
      if (lnurlResponse?.status?.toLowerCase() !== "ok") {
        console.error(lnurlResponse, "error with redeeming")
        Alert.alert(LL.RedeemBitcoinScreen.redeemingError(), lnurlResponse.reason)
      }
    },
    [LL.RedeemBitcoinScreen],
  )

  return receiveViaNFC
}
