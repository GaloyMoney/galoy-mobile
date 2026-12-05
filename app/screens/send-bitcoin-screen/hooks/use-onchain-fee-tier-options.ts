import { useCallback, useState } from "react"

import { PaymentType } from "@blinkbitcoin/blink-client"

import { WalletCurrency } from "@app/graphql/generated"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { useSelfCustodialWallet } from "@app/self-custodial/providers/wallet"
import { wrapDestination } from "@app/self-custodial/payment-details/wrap-destination"
import { toWalletAmount, type WalletAmount } from "@app/types/amounts"
import { type FeeTierInfo, FeeTierOption, FeeUnit } from "@app/types/fee-tiers"

import { buildFeeTierOptions, feeTierLabels } from "../fee-tier-options"
import { type ParseDestinationResult } from "../payment-destination/index.types"
import { ConvertMoneyAmount, type PaymentDetail } from "../payment-details/index.types"

import { useCustodialFeeRail, useSelfCustodialFeeRail } from "./use-fee-rail"
import { PAYOUT_SPEED_BY_FEE_TIER } from "./use-custodial-onchain-fee-tiers"

/**
 * Read off the tier rather than guessed from the rail, so a cents fee can never be handed
 * to the sats formatter. A sat/vB rate only reaches the refund screen, which brings its own
 * formatter, but it is sats-denominated all the same.
 */
const CURRENCY_BY_FEE_UNIT: Record<FeeUnit, WalletCurrency> = {
  [FeeUnit.Sats]: WalletCurrency.Btc,
  [FeeUnit.Cents]: WalletCurrency.Usd,
  [FeeUnit.SatPerVbyte]: WalletCurrency.Btc,
}

/** One conversion for the label and the high-fee warning, so they cannot disagree. */
const toTierWalletAmount = ({ feeAmount, feeUnit }: FeeTierInfo) =>
  toWalletAmount({ amount: feeAmount, currency: CURRENCY_BY_FEE_UNIT[feeUnit] })

type NextFeeQuote = {
  selectedTierFee: WalletAmount<WalletCurrency>
  hasFeeQuote: boolean
}

type FeeTierOptionsParams = {
  paymentDetail: PaymentDetail<WalletCurrency> | null
  isSelfCustodial: boolean
  paymentDestination: ParseDestinationResult | undefined
  convertMoneyAmount: ConvertMoneyAmount | undefined
  /** The amount is still moving under the sender's finger on the slider: the custodial
   *  quote waits for it to settle, so a drag asks for one fee rather than one a percent. */
  isAmountSliding?: boolean
}

export const useOnchainFeeTierOptions = ({
  paymentDetail,
  isSelfCustodial,
  paymentDestination,
  convertMoneyAmount,
  isAmountSliding = false,
}: FeeTierOptionsParams) => {
  const { sdk } = useSelfCustodialWallet()
  const { formatMoneyAmount, moneyAmountToDisplayCurrencyString } = useDisplayCurrency()
  const { LL, locale } = useI18nContext()
  /**
   * Held as "nothing picked yet" rather than seeded with a default, because isSelfCustodial
   * reads false until the wallet finishes initializing. Deriving the fallback on each render
   * lets it follow the rail once that resolves, while an explicit choice still wins.
   */
  const [pickedFeeTier, setPickedFeeTier] = useState<FeeTierOption | null>(null)

  /**
   * Each rail falls back to the tier it would actually use if the user never opens the
   * selector: self-custodial sends default to Medium in the SDK wrapper, while custodial
   * payouts inherit the schema default of FAST.
   */
  const defaultFeeTier = isSelfCustodial ? FeeTierOption.Medium : FeeTierOption.Fast
  const feeTier = pickedFeeTier ?? defaultFeeTier

  const isOnchain = paymentDetail?.paymentType === PaymentType.Onchain

  const selfCustodialRail = useSelfCustodialFeeRail({
    paymentDetail,
    isActive: isSelfCustodial && isOnchain,
  })
  const isCustodialRailActive = !isSelfCustodial && isOnchain && !isAmountSliding
  const custodialRail = useCustodialFeeRail({
    paymentDetail,
    isActive: isCustodialRailActive,
  })

  /** The one place the rail is chosen; everything below reads the winner plainly. */
  const feeRail = isSelfCustodial ? selfCustodialRail : custodialRail

  /**
   * The custodial quote follows the amount, so while it is out Next waits for it. The
   * self-custodial one only goes out from Next, so it is the button's own spinner instead.
   */
  const isQuotingFees = !isSelfCustodial && custodialRail.isQuoting
  const isQuotingFeesForNext = isSelfCustodial && selfCustodialRail.isQuoting

  const feeTierOptions = buildFeeTierOptions({
    hasQuote: feeRail.hasQuote,
    tiers: feeRail.tiers,
    labels: feeTierLabels(LL),
    /**
     * Display currency, like the confirmation screen; the wallet amount only stands in
     * while the price is still loading.
     */
    formatFee: (tier) => {
      const walletAmount = toTierWalletAmount(tier)

      return (
        moneyAmountToDisplayCurrencyString({ moneyAmount: walletAmount }) ??
        formatMoneyAmount({ moneyAmount: walletAmount })
      )
    },
    locale,
  })

  /**
   * The fee the picked tier was quoted for. The high-fee warning reads it instead of
   * probing a second time, so it judges the payment by its own quote.
   */
  const selectedTierFee = toTierWalletAmount(feeRail.tiers[feeTier])

  /**
   * What Next judges the payment by. A self-custodial on-chain send is quoted here, once,
   * and stops Next with null when the SDK could not build it (its reason shows as the fee
   * error). Every other send already holds whatever quote it is going to get.
   */
  const quoteSelfCustodial = selfCustodialRail.quote
  const hasFeeQuote = feeRail.hasQuote
  const quoteFeesForNext = useCallback(async (): Promise<NextFeeQuote | null> => {
    if (!isSelfCustodial || !isOnchain) return { selectedTierFee, hasFeeQuote }

    const tiers = await quoteSelfCustodial()
    if (!tiers) return null
    return { selectedTierFee: toTierWalletAmount(tiers[feeTier]), hasFeeQuote: true }
  }, [
    isSelfCustodial,
    isOnchain,
    selectedTierFee,
    hasFeeQuote,
    quoteSelfCustodial,
    feeTier,
  ])

  const rebuildForTier = useCallback(
    (
      tier: FeeTierOption,
      currentDetail: PaymentDetail<WalletCurrency>,
    ): PaymentDetail<WalletCurrency> | null => {
      if (currentDetail.paymentType !== PaymentType.Onchain) return null

      if (!isSelfCustodial) {
        if (!currentDetail.setPayoutSpeed) return null
        return currentDetail.setPayoutSpeed(PAYOUT_SPEED_BY_FEE_TIER[tier])
      }

      if (!sdk || !paymentDestination || !convertMoneyAmount) return null

      const wrapped = wrapDestination(paymentDestination, sdk, { feeTier: tier })
      if (!wrapped.valid || !("createPaymentDetail" in wrapped)) return null

      const rebuilt = wrapped.createPaymentDetail({
        convertMoneyAmount,
        sendingWalletDescriptor: currentDetail.sendingWalletDescriptor,
      })

      /**
       * Rebuilding starts from the destination, which carries no note, so anything typed is
       * carried over by hand. The custodial rail rebuilds from its own params and keeps the
       * note on its own, and the same action must not cost the sender their note on one rail.
       */
      const currentMemo = currentDetail.memo
      const restored =
        currentMemo && rebuilt.canSetMemo ? rebuilt.setMemo(currentMemo) : rebuilt

      if (!currentDetail.unitOfAccountAmount.amount || !restored.canSetAmount) {
        return restored
      }
      // A send-all stays one: dropped, the fee would go back on top of the whole balance.
      return restored.setAmount(
        currentDetail.unitOfAccountAmount,
        currentDetail.isSendingMax,
      )
    },
    [isSelfCustodial, sdk, paymentDestination, convertMoneyAmount],
  )

  const setFeeTier = useCallback(
    (
      tier: FeeTierOption,
      currentDetail: PaymentDetail<WalletCurrency> | null,
    ): PaymentDetail<WalletCurrency> | null => {
      /**
       * With nothing to rebuild yet only the selector moves; no payment carries the choice
       * until one is built, and the screen does not render the selector before then. Once a
       * payment does exist, a rebuild that fails leaves the old speed in place, so moving
       * the selector anyway would show a tier the payment never adopted.
       */
      if (!currentDetail || !isOnchain) {
        setPickedFeeTier(tier)
        return null
      }

      const rebuilt = rebuildForTier(tier, currentDetail)
      if (!rebuilt) return null

      setPickedFeeTier(tier)
      return rebuilt
    },
    [isOnchain, rebuildForTier],
  )

  return {
    feeTier,
    setFeeTier,
    feeTierOptions,
    isOnchain,
    selectedTierFee,
    hasFeeQuote,
    feeTierErrorMessage: feeRail.errorMessage,
    isSelfPayment: feeRail.isSelfPayment,
    isFeeTierAmountTooLow: feeRail.isAmountTooLow,
    feeTierSdkError: feeRail.sdkError,
    feeTierSdkFailures: feeRail.sdkFailures,
    isQuotingFees,
    isQuotingFeesForNext,
    quoteFeesForNext,
  }
}
