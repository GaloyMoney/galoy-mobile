import { WalletCurrency } from "@app/graphql/generated"
import { useI18nContext } from "@app/i18n/i18n-react"
import { useSelfCustodialWallet } from "@app/self-custodial/providers/wallet"
import { type FeeTierInfo, type FeeTierOption } from "@app/types/fee-tiers"

import { type PaymentDetail } from "../payment-details/index.types"

import { useCustodialOnchainFeeTiers } from "./use-custodial-onchain-fee-tiers"
import {
  type SdkFeeError,
  SdkFeeError as FeeError,
  useOnchainFeeTiers,
} from "./use-onchain-fee-tiers"

type LL = ReturnType<typeof useI18nContext>["LL"]

export type FeeRail = {
  tiers: Record<FeeTierOption, FeeTierInfo>
  errorMessage: string | undefined
  /**
   * The address belongs to the sending wallet, so the payment can never go through and Next
   * stays off. Only the custodial backend tells this apart; the SDK has no such check.
   */
  isSelfPayment: boolean
  /**
   * The amount is under what the rail can send on-chain, the one fee error the sender fixes
   * on amount entry. Only the SDK reports it; every other fee error is the service's.
   */
  isAmountTooLow: boolean
  /**
   * Why the quote failed, so amount entry can tell a network failure, which a retry may
   * fix, from one it can't. Only the SDK reports a reason.
   */
  sdkError?: SdkFeeError | null
  /** Counts the SDK's failed quotes, so a repeat of the same failure is a new one. */
  sdkFailures?: number
  hasQuote: boolean
  isQuoting: boolean
}

export type SelfCustodialFeeRail = FeeRail & {
  /**
   * The only way this rail quotes: once, on Next, for the inputs on screen. Resolves to
   * the tiers, or null when it failed (the reason lands in errorMessage) or the inputs
   * moved on first.
   */
  quote: () => Promise<Record<FeeTierOption, FeeTierInfo> | null>
}

type FeeRailParams = {
  paymentDetail: PaymentDetail<WalletCurrency> | null
  isActive: boolean
}

const resolveSdkErrorMessage = (error: SdkFeeError, LL: LL): string => {
  if (error === FeeError.InsufficientFunds) {
    return LL.SendBitcoinScreen.sdkInsufficientFunds()
  }
  if (error === FeeError.InvalidInput) return LL.SendBitcoinScreen.sdkAmountTooLow()
  if (error === FeeError.NetworkError) return LL.SendBitcoinScreen.sdkNetworkError()

  return LL.SendBitcoinScreen.sdkGenericError()
}

export const useSelfCustodialFeeRail = ({
  paymentDetail,
  isActive,
}: FeeRailParams): SelfCustodialFeeRail => {
  const { sdk } = useSelfCustodialWallet()
  const { LL } = useI18nContext()

  /** Quoted in sats whichever wallet pays, as the send asks the SDK (blink-wip#1602):
   *  a Dollar wallet's settlement amount is in cents. */
  const btcAmount =
    isActive && paymentDetail?.settlementAmount?.amount
      ? paymentDetail.convertMoneyAmount(
          paymentDetail.unitOfAccountAmount,
          WalletCurrency.Btc,
        ).amount
      : undefined
  const amountSats = btcAmount || undefined
  const address = isActive ? paymentDetail?.destination : undefined

  const { tiers, error, failures, hasQuote, isQuoting, quote } = useOnchainFeeTiers({
    sdk: sdk ?? null,
    address,
    amountSats,
    isFeeIncluded: Boolean(paymentDetail?.isFeeIncluded),
    isDollarSend: paymentDetail?.sendingWalletDescriptor.currency === WalletCurrency.Usd,
  })
  const errorMessage = error ? resolveSdkErrorMessage(error, LL) : undefined

  return {
    tiers,
    errorMessage,
    isSelfPayment: false,
    isAmountTooLow: error === FeeError.InvalidInput,
    sdkError: error,
    sdkFailures: failures,
    hasQuote,
    isQuoting,
    quote,
  }
}

export const useCustodialFeeRail = ({
  paymentDetail,
  isActive,
}: FeeRailParams): FeeRail => {
  const { LL } = useI18nContext()

  const quotedAmount = paymentDetail?.destinationSpecifiedAmount
    ? paymentDetail.destinationSpecifiedAmount.amount
    : paymentDetail?.settlementAmount?.amount

  const { tiers, hasError, isSelfPayment, hasQuote, isQuoting } =
    useCustodialOnchainFeeTiers({
      walletId: isActive ? paymentDetail?.sendingWalletDescriptor.id : undefined,
      address: isActive ? paymentDetail?.destination : undefined,
      amount: isActive ? quotedAmount : undefined,
      /** Read from the payment detail so the tiers always quote the endpoint the send uses. */
      quote: isActive ? paymentDetail?.feeQuote : undefined,
    })

  /** The generic one is shared with the confirmation screen, so neither promises an
   *  impossible retry. */
  const feeErrorMessage = isSelfPayment
    ? LL.SendBitcoinScreen.onchainSelfPayment()
    : LL.common.feeError()

  return {
    tiers,
    errorMessage: hasError ? feeErrorMessage : undefined,
    isSelfPayment,
    isAmountTooLow: false,
    hasQuote,
    isQuoting,
  }
}
