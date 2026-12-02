import { PaymentType } from "@blinkbitcoin/blink-client"

import { WalletCurrency } from "@app/graphql/generated"
import { useDisplayCurrency } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"
import { useTranslateSdkError } from "@app/self-custodial/hooks"
import { isSelfCustodialErrorCode } from "@app/self-custodial/sdk-error"
import { DisplayCurrency, toBtcMoneyAmount, ZeroUsdMoneyAmount } from "@app/types/amounts"
import { SATS_DISPLAY_CURRENCY } from "@app/types/price"

import { PaymentDetail, PaymentDetailType } from "../payment-details/index.types"
import { useSendAllErrorCopy } from "../send-all-error"
import { FeeType } from "../use-fee"

/** A Lightning fee is the route's estimate, so even a zero can end up costing something. */
const ESTIMATED_FEE_PAYMENT_TYPES: ReadonlySet<PaymentDetailType> = new Set([
  PaymentType.Lightning,
  PaymentType.Lnurl,
])

type ReviewFeeText = {
  /** The Fee row: display and wallet amounts, led like the hero. A fiat fee converted from
   *  sats reads "~"; a fee paid in dollars, or an exact zero, does not. */
  feeDisplayText: string
  /** The receipt's fee in the display currency, and in sats when that differs. */
  currencyFeeAmount: string
  satFeeAmount: string
  /** The classified reason a quote failed, and the text review shows for it. */
  feeErrorCode?: string
  feeErrorText: string
}

/**
 * The fee as review writes it. Until a quote lands, every text is the fee error.
 *
 * Self-custodial fee failures carry a classified SDK code, and a custodial send-all's
 * carry its send-all code; other custodial ones carry raw GraphQL text that is not fit to
 * show, so only the codes replace the generic string.
 */
export const useReviewFeeText = ({
  fee,
  paymentDetail,
  leadsWithWalletCurrency,
}: {
  fee: FeeType
  paymentDetail: PaymentDetail<WalletCurrency>
  leadsWithWalletCurrency: boolean
}): ReviewFeeText => {
  const { LL } = useI18nContext()
  const translateSdkError = useTranslateSdkError()
  const sendAllErrorCopy = useSendAllErrorCopy()
  const {
    formatDisplayAndWalletAmount,
    getSecondaryAmountIfCurrencyIsDifferent,
    formatMoneyAmount,
  } = useDisplayCurrency()

  const feeErrorCode = fee.status === "error" ? fee.errors?.[0]?.message : undefined
  // A send-all to an LNURL service names the bound its balance fell outside.
  const lnurlParams =
    paymentDetail.paymentType === PaymentType.Lnurl
      ? paymentDetail.lnurlParams
      : undefined
  const boundText = (sats: number | undefined) =>
    sats ? formatMoneyAmount({ moneyAmount: toBtcMoneyAmount(sats) }) : undefined
  const feeErrorText =
    (isSelfCustodialErrorCode(feeErrorCode)
      ? translateSdkError(feeErrorCode)
      : sendAllErrorCopy(feeErrorCode, {
          minAmount: boundText(lnurlParams?.min),
          maxAmount: boundText(lnurlParams?.max),
        })) ?? String(LL.common.feeError())

  if (!fee.amount) {
    return {
      feeDisplayText: feeErrorText,
      currencyFeeAmount: feeErrorText,
      satFeeAmount: feeErrorText,
      feeErrorCode,
      feeErrorText,
    }
  }

  const { convertMoneyAmount, sendingWalletDescriptor } = paymentDetail
  const feeDisplayAmount = convertMoneyAmount(fee.amount, DisplayCurrency)
  const feeWalletAmount = convertMoneyAmount(fee.amount, sendingWalletDescriptor.currency)
  const feeSatsAmount = convertMoneyAmount(fee.amount, WalletCurrency.Btc)
  const secondaryFeeAmount = getSecondaryAmountIfCurrencyIsDifferent({
    primaryAmount: feeDisplayAmount,
    walletAmount: feeSatsAmount,
    displayAmount: feeDisplayAmount,
  })

  /** A fee charged in sats and shown in fiat is a conversion, from either wallet, so it
   *  reads "~". A zero is exact, unless it is a Lightning estimate. */
  const isFeeInSats = fee.amount.currency === WalletCurrency.Btc
  const isFeeShownInFiat = feeDisplayAmount.currencyCode !== SATS_DISPLAY_CURRENCY
  const isFeeEstimate = ESTIMATED_FEE_PAYMENT_TYPES.has(paymentDetail.paymentType)
  const isFeeExactZero = fee.amount.amount === 0 && !isFeeEstimate
  const isFeeApproximate = isFeeInSats && isFeeShownInFiat && !isFeeExactZero
  /** Led like the hero, with the sats it is charged in alongside: the Bitcoin wallet typed
   *  in sats leads with them, a Dollar wallet typed in dollars with its dollars. */
  const isSendingFromBtcWallet = sendingWalletDescriptor.currency === WalletCurrency.Btc
  const leadsWithSats = leadsWithWalletCurrency && isSendingFromBtcWallet
  const approximateFeeText = () => {
    const sats = formatMoneyAmount({ moneyAmount: feeSatsAmount })
    const display = formatMoneyAmount({
      moneyAmount: feeDisplayAmount,
      isApproximate: true,
    })
    if (leadsWithSats) return `${sats} (${display})`
    const fiatLeadAmount = leadsWithWalletCurrency ? feeWalletAmount : feeDisplayAmount
    const fiatLead = formatMoneyAmount({
      moneyAmount: fiatLeadAmount,
      isApproximate: true,
    })
    return `${fiatLead} (${sats})`
  }

  return {
    feeDisplayText: isFeeApproximate
      ? approximateFeeText()
      : formatDisplayAndWalletAmount({
          primaryAmount: leadsWithWalletCurrency ? feeWalletAmount : feeDisplayAmount,
          displayAmount: feeDisplayAmount,
          walletAmount: feeWalletAmount,
        }),
    currencyFeeAmount: formatMoneyAmount({ moneyAmount: feeDisplayAmount }),
    satFeeAmount: formatMoneyAmount({
      moneyAmount: secondaryFeeAmount ?? ZeroUsdMoneyAmount,
    }),
    feeErrorCode,
    feeErrorText,
  }
}
