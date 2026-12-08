import {
  FeePolicy,
  type BreezSdkInterface,
} from "@breeztech/breez-sdk-spark-react-native"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { WalletCurrency } from "@app/graphql/generated"
import {
  ConvertMoneyAmount,
  PaymentDetail,
  PaymentDetailSendPaymentGetFee,
  PaymentDetailSetMemo,
  SetAmount,
  SetSendingWalletDescriptor,
  BaseCreatePaymentDetailsParams,
  IdempotencyKeyRef,
} from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import {
  MoneyAmount,
  toUsdMoneyAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import { ConvertDirection } from "@app/types/payment"
import { tokenBaseUnitsToCentsExact } from "@app/utils/amounts"

import {
  buildConversionType,
  fetchUsdbBalance,
  resolveSendTokenIdentifier,
  toSdkSendAmount,
} from "../bridge"
import { SparkToken } from "../config"
import { ScRail } from "../measurement"

import { centMovedSats } from "./dollar-quote"
import {
  createGetFee,
  createSendMutation,
  requestedAsOf,
  sendAllFeePolicy,
  type DollarQuotePolicy,
} from "./send-helpers"

type CreateLightningParams<T extends WalletCurrency> = {
  sdk: BreezSdkInterface
  paymentRequest: string
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>
  hasAmount: boolean
  idempotencyKeyRef?: IdempotencyKeyRef
  /** Slid to 100%: the whole balance, with the fee taken out of it. */
  sendMax?: boolean
} & BaseCreatePaymentDetailsParams<T>

export const createSelfCustodialLightningPaymentDetails = <T extends WalletCurrency>(
  params: CreateLightningParams<T>,
): PaymentDetail<T> => {
  const {
    sdk,
    paymentRequest,
    unitOfAccountAmount,
    hasAmount,
    convertMoneyAmount,
    sendingWalletDescriptor,
    destinationSpecifiedMemo,
    senderSpecifiedMemo,
  } = params

  /**
   * Same holder for every rebuild, as the LNURL detail keeps it: the send hook mints the
   * key into it on the first attempt and reads it back on a retry, so a bitcoin send
   * retried after a throw is refused by the SDK as a duplicate rather than paid twice.
   * What a lost attempt leaves behind is kept by destination, apart from the detail.
   */
  const idempotencyKeyRef: IdempotencyKeyRef = params.idempotencyKeyRef ?? {}
  const paramsWithKey: CreateLightningParams<T> = {
    ...params,
    idempotencyKeyRef,
  }

  const memo = destinationSpecifiedMemo || senderSpecifiedMemo
  // An invoice with its own amount can't be a send-all.
  const isSendingMax = !hasAmount && Boolean(params.sendMax)
  const settlementAmount = convertMoneyAmount(
    unitOfAccountAmount,
    sendingWalletDescriptor.currency,
  )
  const btcAmount = convertMoneyAmount(unitOfAccountAmount, WalletCurrency.Btc)
  const isUsdSend = sendingWalletDescriptor.currency === WalletCurrency.Usd
  /**
   * An invoice with no amount, paid from dollars, is sent as the USDB amount with the fee
   * taken out, as a Lightning address is: the Dollar wallet spends exactly that, so it
   * can send all of it (blink-wip#2426 SA5-I).
   */
  const isDollarAmountless = isUsdSend && !hasAmount
  const isFeeIncluded = isSendingMax || isDollarAmountless
  const isBitcoinSendAll = isSendingMax && !isUsdSend
  const sendAllPolicy = hasAmount
    ? undefined
    : sendAllFeePolicy(params.sendMax, sendingWalletDescriptor.currency)
  const feePolicy = isDollarAmountless ? FeePolicy.FeesIncluded : sendAllPolicy
  /** Only an invoice with no amount takes one: read then, never for one that fixes it. */
  const sdkAmount = (): bigint =>
    isDollarAmountless
      ? toSdkSendAmount(settlementAmount.amount, WalletCurrency.Usd)
      : BigInt(btcAmount.amount)
  const isDollarSendAll = isDollarAmountless && isSendingMax
  const usdbToSats = (baseUnits: bigint) =>
    convertMoneyAmount(
      toUsdMoneyAmount(
        tokenBaseUnitsToCentsExact(Number(baseUnits), SparkToken.DefaultDecimals),
      ),
      WalletCurrency.Btc,
    ).amount
  /**
   * With no amount, the fee comes out of the USDB amount and the quote is held to a cent
   * at the slide. An invoice that fixes the amount in sats lets the conversion take what
   * it needs, and review's fee is what the conversion takes and the routing fee: sats it
   * buys on top stay in the Bitcoin wallet (SA5-IA).
   */
  const dollarAmountlessPolicy: DollarQuotePolicy = {
    kind: "feeIncluded",
    spentSats: btcAmount.amount,
    quoteRef: { movedSats: centMovedSats(convertMoneyAmount) },
  }
  const dollarFixedAmountPolicy: DollarQuotePolicy = { kind: "fixedAmount", usdbToSats }
  const dollarPolicy = isDollarAmountless
    ? dollarAmountlessPolicy
    : dollarFixedAmountPolicy

  const prepareParams = {
    sdk,
    paymentRequest,
    amount: hasAmount ? undefined : sdkAmount(),
    tokenIdentifier: isDollarAmountless
      ? resolveSendTokenIdentifier(WalletCurrency.Usd)
      : undefined,
    readAmount: isDollarSendAll ? () => fetchUsdbBalance(sdk) : undefined,
    dollar: isUsdSend ? dollarPolicy : undefined,
    conversionOptions: isUsdSend
      ? {
          conversionType: buildConversionType(ConvertDirection.UsdToBtc),
          maxSlippageBps: undefined,
          completionTimeoutSecs: undefined,
        }
      : undefined,
    feePolicy,
    quoteRef: isBitcoinSendAll ? {} : undefined,
  }

  /** An invoice with an amount fixes it: there is no other amount to tell a send by. */
  const requestedAs = hasAmount
    ? undefined
    : requestedAsOf(unitOfAccountAmount, settlementAmount)

  const sendPaymentAndGetFee: PaymentDetailSendPaymentGetFee<T> = settlementAmount.amount
    ? {
        canSendPayment: true,
        canGetFee: true,
        getFee: createGetFee(prepareParams),
        sendPaymentMutation: createSendMutation(prepareParams, {
          telemetry: {
            rail: ScRail.Bolt11,
            sendingWallet: sendingWalletDescriptor.currency,
          },
          idempotencyKeyRef,
          requestedAs,
        }),
      }
    : { canSendPayment: false, canGetFee: false }

  const setMemo: PaymentDetailSetMemo<T> = destinationSpecifiedMemo
    ? { canSetMemo: false }
    : {
        canSetMemo: true,
        setMemo: (newMemo) =>
          createSelfCustodialLightningPaymentDetails({
            ...paramsWithKey,
            senderSpecifiedMemo: newMemo,
          }),
      }

  const setAmount: SetAmount<T> = (newAmount, newSendMax) =>
    createSelfCustodialLightningPaymentDetails({
      ...paramsWithKey,
      idempotencyKeyRef: undefined,
      unitOfAccountAmount: newAmount,
      sendMax: newSendMax,
    })

  const setSendingWalletDescriptor: SetSendingWalletDescriptor<T> = (desc) =>
    createSelfCustodialLightningPaymentDetails({
      ...paramsWithKey,
      idempotencyKeyRef: undefined,
      sendingWalletDescriptor: desc,
      sendMax: false,
    })

  const setConvertMoneyAmount = (fn: ConvertMoneyAmount) =>
    createSelfCustodialLightningPaymentDetails({
      ...paramsWithKey,
      convertMoneyAmount: fn,
    })

  return {
    destination: paymentRequest,
    memo,
    convertMoneyAmount,
    setConvertMoneyAmount,
    paymentType: PaymentType.Lightning,
    settlementAmount,
    settlementAmountIsEstimated: false,
    unitOfAccountAmount,
    sendingWalletDescriptor,
    setSendingWalletDescriptor,
    idempotencyKeyRef,
    ...(hasAmount
      ? { canSetAmount: false as const, destinationSpecifiedAmount: unitOfAccountAmount }
      : {
          canSetAmount: true as const,
          setAmount,
          canSendMax: true,
          isSendingMax,
          isFeeIncluded,
        }),
    ...setMemo,
    ...sendPaymentAndGetFee,
  } as PaymentDetail<T>
}
