import { useCallback, useState } from "react"

import { WalletCurrency } from "@app/graphql/generated"
import { useI18nContext } from "@app/i18n/i18n-react"
import { subtractMoneyAmounts } from "@app/types/amounts"
import { toastShow } from "@app/utils/toast"

import { PaymentDetail } from "../payment-details/index.types"
import { RequoteReason } from "../send-all-error"
import useFee from "../use-fee"

/**
 * The quote review stands on.
 *
 * When the fee comes out of the amount, the recipient gets the amount less the fee, so
 * that is the amount review leads with, and nothing is sent until the fee is quoted. The
 * custodial on-chain send-all sets `isFeeIncluded`, since its mutation pays the fee out of
 * the balance, and so do the self-custodial Bitcoin wallet's send-alls: on-chain, Spark, a
 * Lightning invoice with no amount, and LNURL or a Lightning address.
 *
 * Such a send is quoted again at the slide, and one whose quote moved since review is
 * never sent (blink-wip#2048 E4): `requote` fetches a new one, and a toast asks the
 * sender to look at the new amounts. A custodial Lightning send-all (SA8) is quoted by
 * core, which names what the recipient gets, and is refused at the send when the balance
 * or the fee moved since its quote; its toast says which.
 */
export const useReviewQuote = (paymentDetail: PaymentDetail<WalletCurrency>) => {
  const { LL } = useI18nContext()
  const [quoteRound, setQuoteRound] = useState(0)
  const fee = useFee(paymentDetail.getFee, quoteRound)

  /** `quiet` when the screen tells the sender itself, as a dollar send's sheet does. */
  const requote = useCallback(
    ({
      reason = "price",
      quiet = false,
    }: { reason?: RequoteReason; quiet?: boolean } = {}) => {
      if (!quiet) {
        toastShow({
          message: (translations) => {
            const copy = translations.SendBitcoinConfirmationScreen
            if (reason === "balance") return copy.balanceUpdated()
            if (reason === "fee") return copy.feeUpdated()
            return copy.priceUpdated()
          },
          LL,
          type: "warning",
        })
      }
      setQuoteRound((round) => round + 1)
    },
    [LL],
  )

  const { settlementAmount, isFeeIncluded, convertMoneyAmount } = paymentDetail
  const quotedAmount = fee.status === "set" ? fee.quotedAmount : undefined
  const lessFee =
    isFeeIncluded && fee.status === "set"
      ? quotedAmount
        ? convertMoneyAmount(quotedAmount, settlementAmount.currency)
        : subtractMoneyAmounts({
            a: settlementAmount,
            b: convertMoneyAmount(fee.amount, settlementAmount.currency),
          })
      : undefined
  /** A fee that would take the whole amount leaves the recipient nothing: no send, and
   *  never a negative amount on review. */
  const isFeeOverAmount = lessFee !== undefined && lessFee.amount <= 0
  const quotedRecipientAmount = lessFee
    ? { ...lessFee, amount: Math.max(lessFee.amount, 0) }
    : undefined

  /** While a requote loads, review keeps the last quoted amount rather than falling back
   *  to the amount the slider picked, which neither quote sends. */
  const [lastQuotedRecipientAmount, setLastQuotedRecipientAmount] =
    useState(quotedRecipientAmount)
  if (
    quotedRecipientAmount &&
    (quotedRecipientAmount.amount !== lastQuotedRecipientAmount?.amount ||
      quotedRecipientAmount.currency !== lastQuotedRecipientAmount?.currency)
  ) {
    setLastQuotedRecipientAmount(quotedRecipientAmount)
  }
  const recipientAmount =
    quotedRecipientAmount ??
    (quoteRound > 0 ? lastQuotedRecipientAmount : undefined) ??
    settlementAmount

  return {
    fee,
    recipientAmount,
    isAwaitingIncludedFee: Boolean(isFeeIncluded) && fee.status !== "set",
    isFeeOverAmount,
    requote,
    /** How many times review quoted again, for the send-all loop guard. */
    requoteCount: quoteRound,
  }
}
