import { LnUrlPayServiceResponse, LNURLPaySuccessAction } from "lnurl-pay"

import { WalletCurrency } from "@app/graphql/generated"
import {
  BtcMoneyAmount,
  MoneyAmount,
  toBtcMoneyAmount,
  toWalletAmount,
  WalletAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import type { SendAttemptTarget } from "@app/types/send-attempt"
import { PaymentType } from "@blinkbitcoin/blink-client"

import {
  ConvertMoneyAmount,
  SetSuccessAction,
  SetInvoice,
  GetFee,
  PaymentDetail,
  SendPaymentMutation,
  SetAmount,
  SetSendingWalletDescriptor,
  BaseCreatePaymentDetailsParams,
  PaymentDetailSetMemo,
  PaymentDetailSendPaymentGetFee,
  PaymentDetailSetAmount,
} from "./index.types"
import {
  createInvoiceSendAllGetFee,
  createLnurlSendAllGetFee,
  createSendAllMutation,
  SendAllQuoteRef,
} from "./send-all"

/** A send to an invoice is found by the invoice's payment hash. */
const invoiceTargetOf = (paymentRequest: string) => (): SendAttemptTarget => ({
  kind: "invoice",
  paymentRequest,
})

export type CreateNoAmountLightningPaymentDetailsParams<T extends WalletCurrency> = {
  paymentRequest: string
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>
  /** Slid to 100%: the whole balance, with the fee taken out of it. */
  sendMax?: boolean
} & BaseCreatePaymentDetailsParams<T>

export const createNoAmountLightningPaymentDetails = <T extends WalletCurrency>(
  params: CreateNoAmountLightningPaymentDetailsParams<T>,
): PaymentDetail<T> => {
  const {
    paymentRequest,
    convertMoneyAmount,
    unitOfAccountAmount,
    sendingWalletDescriptor,
    destinationSpecifiedMemo,
    senderSpecifiedMemo,
  } = params

  // Same holder for every rebuild that leaves the money movement alone; see
  // IdempotencyKeyRef. Setters that change the wire payload drop it instead.
  const idempotencyKeyRef = params.idempotencyKeyRef ?? {}
  const paramsWithKey = { ...params, idempotencyKeyRef }

  const memo = destinationSpecifiedMemo || senderSpecifiedMemo
  const settlementAmount = convertMoneyAmount(
    unitOfAccountAmount,
    sendingWalletDescriptor.currency,
  )
  // Only the Bitcoin wallet has a Lightning send-all.
  const canSendMax = sendingWalletDescriptor.currency === WalletCurrency.Btc
  const isSendingMax = canSendMax && Boolean(params.sendMax)

  const setConvertMoneyAmount = (convertMoneyAmount: ConvertMoneyAmount) => {
    return createNoAmountLightningPaymentDetails({
      ...paramsWithKey,
      convertMoneyAmount,
    })
  }

  let sendPaymentAndGetFee: PaymentDetailSendPaymentGetFee<T> = {
    canSendPayment: false,
    canGetFee: false,
  }

  if (settlementAmount?.amount && isSendingMax) {
    const quoteRef = {}
    sendPaymentAndGetFee = {
      canSendPayment: true,
      canGetFee: true,
      getFee: createInvoiceSendAllGetFee<T>({
        walletId: sendingWalletDescriptor.id,
        paymentRequest,
        quoteRef,
      }),
      sendPaymentMutation: createSendAllMutation({
        walletId: sendingWalletDescriptor.id,
        memo,
        quoteRef,
        idempotencyKeyRef,
        isAmountInInvoice: false,
      }),
    }
  } else if (
    settlementAmount?.amount &&
    sendingWalletDescriptor.currency === WalletCurrency.Btc
  ) {
    const getFee: GetFee<T> = async (getFeeFns) => {
      const { data } = await getFeeFns.lnNoAmountInvoiceFeeProbe({
        variables: {
          input: {
            amount: settlementAmount.amount,
            paymentRequest,
            walletId: sendingWalletDescriptor.id,
          },
        },
      })

      const rawAmount = data?.lnNoAmountInvoiceFeeProbe.amount
      const amount =
        typeof rawAmount === "number"
          ? toWalletAmount({
              amount: rawAmount,
              currency: sendingWalletDescriptor.currency,
            })
          : rawAmount

      return {
        amount,
        errors: data?.lnNoAmountInvoiceFeeProbe.errors,
      }
    }

    const sendPaymentMutation: SendPaymentMutation = async (paymentMutations) => {
      const { data } = await paymentMutations.lnNoAmountInvoicePaymentSend({
        variables: {
          input: {
            walletId: sendingWalletDescriptor.id,
            paymentRequest,
            amount: settlementAmount.amount,
            memo,
          },
        },
      })

      return {
        status: data?.lnNoAmountInvoicePaymentSend.status,
        errors: data?.lnNoAmountInvoicePaymentSend.errors,
        transaction: data?.lnNoAmountInvoicePaymentSend.transaction,
      }
    }

    sendPaymentAndGetFee = {
      canSendPayment: true,
      canGetFee: true,
      getFee,
      sendPaymentMutation,
    }
  } else if (
    settlementAmount?.amount &&
    sendingWalletDescriptor.currency === WalletCurrency.Usd
  ) {
    const getFee: GetFee<T> = async (getFeeFns) => {
      const { data } = await getFeeFns.lnNoAmountUsdInvoiceFeeProbe({
        variables: {
          input: {
            amount: settlementAmount.amount,
            paymentRequest,
            walletId: sendingWalletDescriptor.id,
          },
        },
      })

      const rawAmount = data?.lnNoAmountUsdInvoiceFeeProbe.amount
      const amount =
        typeof rawAmount === "number"
          ? toWalletAmount({
              amount: rawAmount,
              currency: sendingWalletDescriptor.currency,
            })
          : rawAmount

      return {
        amount,
        errors: data?.lnNoAmountUsdInvoiceFeeProbe.errors,
      }
    }

    const sendPaymentMutation: SendPaymentMutation = async (paymentMutations) => {
      const { data } = await paymentMutations.lnNoAmountUsdInvoicePaymentSend({
        variables: {
          input: {
            walletId: sendingWalletDescriptor.id,
            paymentRequest,
            amount: settlementAmount.amount,
            memo,
          },
        },
      })

      return {
        status: data?.lnNoAmountUsdInvoicePaymentSend.status,
        errors: data?.lnNoAmountUsdInvoicePaymentSend.errors,
        transaction: data?.lnNoAmountUsdInvoicePaymentSend.transaction,
      }
    }

    sendPaymentAndGetFee = {
      canSendPayment: true,
      canGetFee: true,
      getFee,
      sendPaymentMutation,
    }
  }

  const setAmount: SetAmount<T> = (newUnitOfAccountAmount, newSendMax) => {
    return createNoAmountLightningPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      unitOfAccountAmount: newUnitOfAccountAmount,
      sendMax: newSendMax,
    })
  }

  const setMemo: PaymentDetailSetMemo<T> = destinationSpecifiedMemo
    ? { canSetMemo: false }
    : {
        setMemo: (newMemo) =>
          createNoAmountLightningPaymentDetails({
            ...paramsWithKey,
            senderSpecifiedMemo: newMemo,
          }),

        canSetMemo: true,
      }

  const setSendingWalletDescriptor: SetSendingWalletDescriptor<T> = (
    newSendingWalletDescriptor,
  ) => {
    return createNoAmountLightningPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      sendingWalletDescriptor: newSendingWalletDescriptor,
      sendMax: false,
    })
  }

  return {
    idempotencyKeyRef,
    sendAttemptTarget: invoiceTargetOf(paymentRequest),
    destination: paymentRequest,
    memo,
    convertMoneyAmount,
    setConvertMoneyAmount,
    paymentType: PaymentType.Lightning,
    settlementAmount,
    settlementAmountIsEstimated: false,
    unitOfAccountAmount,
    sendingWalletDescriptor,
    setAmount,
    canSetAmount: true,
    canSendMax,
    isSendingMax,
    isFeeIncluded: isSendingMax,
    isBalanceCheckedBySend: isSendingMax,
    ...setMemo,
    ...sendPaymentAndGetFee,
    setSendingWalletDescriptor,
  } as const
}

export type CreateAmountLightningPaymentDetailsParams<T extends WalletCurrency> = {
  paymentRequest: string
  paymentRequestAmount: BtcMoneyAmount
} & BaseCreatePaymentDetailsParams<T>

export const createAmountLightningPaymentDetails = <T extends WalletCurrency>(
  params: CreateAmountLightningPaymentDetailsParams<T>,
): PaymentDetail<T> => {
  const {
    paymentRequest,
    paymentRequestAmount,
    convertMoneyAmount,
    sendingWalletDescriptor,
    destinationSpecifiedMemo,
    senderSpecifiedMemo,
  } = params

  // Same holder for every rebuild that leaves the money movement alone; see
  // IdempotencyKeyRef. Setters that change the wire payload drop it instead.
  const idempotencyKeyRef = params.idempotencyKeyRef ?? {}
  const paramsWithKey = { ...params, idempotencyKeyRef }

  const memo = destinationSpecifiedMemo || senderSpecifiedMemo
  const settlementAmount = convertMoneyAmount(
    paymentRequestAmount,
    sendingWalletDescriptor.currency,
  )
  const unitOfAccountAmount = paymentRequestAmount

  const sendPaymentMutation: SendPaymentMutation = async (paymentMutations) => {
    const { data } = await paymentMutations.lnInvoicePaymentSend({
      variables: {
        input: {
          walletId: sendingWalletDescriptor.id,
          paymentRequest,
          memo,
        },
      },
    })
    const { settlementVia } = data?.lnInvoicePaymentSend.transaction || {}

    return {
      status: data?.lnInvoicePaymentSend.status,
      errors: data?.lnInvoicePaymentSend.errors,
      transaction: data?.lnInvoicePaymentSend.transaction,
      extraInfo: {
        preimage:
          settlementVia?.__typename === "SettlementViaLn" ||
          settlementVia?.__typename === "SettlementViaIntraLedger"
            ? settlementVia.preImage
            : undefined,
      },
    }
  }

  let getFee: GetFee<T>

  if (sendingWalletDescriptor.currency === WalletCurrency.Btc) {
    getFee = async (getFeeFns) => {
      const { data } = await getFeeFns.lnInvoiceFeeProbe({
        variables: {
          input: {
            paymentRequest,
            walletId: sendingWalletDescriptor.id,
          },
        },
      })

      const rawAmount = data?.lnInvoiceFeeProbe.amount
      const amount =
        typeof rawAmount === "number"
          ? toWalletAmount({
              amount: rawAmount,
              currency: sendingWalletDescriptor.currency,
            })
          : rawAmount

      return {
        amount,
        errors: data?.lnInvoiceFeeProbe.errors,
      }
    }
  } else {
    getFee = async (getFeeFns) => {
      const { data } = await getFeeFns.lnUsdInvoiceFeeProbe({
        variables: {
          input: {
            paymentRequest,
            walletId: sendingWalletDescriptor.id,
          },
        },
      })

      const rawAmount = data?.lnUsdInvoiceFeeProbe.amount
      const amount =
        typeof rawAmount === "number"
          ? toWalletAmount({
              amount: rawAmount,
              currency: sendingWalletDescriptor.currency,
            })
          : rawAmount

      return {
        amount,
        errors: data?.lnUsdInvoiceFeeProbe.errors,
      }
    }
  }

  const setMemo: PaymentDetailSetMemo<T> = destinationSpecifiedMemo
    ? {
        canSetMemo: false,
      }
    : {
        setMemo: (newMemo) =>
          createAmountLightningPaymentDetails({
            ...paramsWithKey,
            senderSpecifiedMemo: newMemo,
          }),

        canSetMemo: true,
      }

  const setConvertMoneyAmount = (newConvertMoneyAmount: ConvertMoneyAmount) => {
    return createAmountLightningPaymentDetails({
      ...paramsWithKey,
      convertMoneyAmount: newConvertMoneyAmount,
    })
  }

  const setSendingWalletDescriptor: SetSendingWalletDescriptor<T> = (
    newSendingWalletDescriptor,
  ) => {
    return createAmountLightningPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      sendingWalletDescriptor: newSendingWalletDescriptor,
    })
  }

  return {
    idempotencyKeyRef,
    sendAttemptTarget: invoiceTargetOf(paymentRequest),
    destination: paymentRequest,
    destinationSpecifiedAmount: paymentRequestAmount,
    convertMoneyAmount,
    memo,
    paymentType: PaymentType.Lightning,
    settlementAmount,
    settlementAmountIsEstimated: sendingWalletDescriptor.currency !== WalletCurrency.Btc,
    sendingWalletDescriptor,
    unitOfAccountAmount,
    ...setMemo,
    canSetAmount: false,
    setSendingWalletDescriptor,
    setConvertMoneyAmount,
    sendPaymentMutation,
    canSendPayment: true,
    getFee,
    canGetFee: true,
  } as const
}

export type CreateLnurlPaymentDetailsParams<T extends WalletCurrency> = {
  lnurl: string
  lnurlParams: LnUrlPayServiceResponse
  paymentRequest?: string
  paymentRequestAmount?: BtcMoneyAmount
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>
  successAction?: LNURLPaySuccessAction
  isMerchant: boolean
  /** Slid to 100%: the whole balance, with the fee taken out of it. */
  sendMax?: boolean
} & BaseCreatePaymentDetailsParams<T>

export const createLnurlPaymentDetails = <T extends WalletCurrency>(
  params: CreateLnurlPaymentDetailsParams<T>,
): PaymentDetail<T> => {
  const {
    lnurl,
    lnurlParams,
    paymentRequest,
    paymentRequestAmount,
    unitOfAccountAmount: unitOfAccountAmountIfDestinationAmountNotSpecified,
    convertMoneyAmount,
    sendingWalletDescriptor,
    destinationSpecifiedMemo,
    senderSpecifiedMemo,
    successAction,
    isMerchant,
  } = params

  // Same holder for every rebuild that leaves the money movement alone; see
  // IdempotencyKeyRef. Setters that change the wire payload drop it instead.
  const idempotencyKeyRef = params.idempotencyKeyRef ?? {}
  const paramsWithKey = { ...params, idempotencyKeyRef }

  const destinationSpecifiedAmount =
    lnurlParams.max === lnurlParams.min ? toBtcMoneyAmount(lnurlParams.max) : undefined
  const unitOfAccountAmount =
    destinationSpecifiedAmount || unitOfAccountAmountIfDestinationAmountNotSpecified

  const memo = destinationSpecifiedMemo || senderSpecifiedMemo
  // A pay request with its own amount can't be a send-all, nor can the Dollar wallet.
  const canSendMax =
    !destinationSpecifiedAmount && sendingWalletDescriptor.currency === WalletCurrency.Btc
  const isSendingMax = canSendMax && Boolean(params.sendMax)

  let settlementAmount: WalletAmount<T>
  let sendPaymentAndGetFee: PaymentDetailSendPaymentGetFee<T> = {
    canGetFee: false,
    canSendPayment: false,
  }
  const quoteRef: SendAllQuoteRef = {}

  if (isSendingMax) {
    settlementAmount = convertMoneyAmount(
      unitOfAccountAmount,
      sendingWalletDescriptor.currency,
    )
    if (settlementAmount.amount) {
      sendPaymentAndGetFee = {
        canSendPayment: true,
        canGetFee: true,
        getFee: createLnurlSendAllGetFee<T>({
          walletId: sendingWalletDescriptor.id,
          lnurlParams,
          balanceSats: settlementAmount.amount,
          comment: lnurlParams.commentAllowed ? senderSpecifiedMemo : undefined,
          quoteRef,
        }),
        sendPaymentMutation: createSendAllMutation({
          walletId: sendingWalletDescriptor.id,
          memo,
          quoteRef,
          idempotencyKeyRef,
          isAmountInInvoice: true,
        }),
      }
    }
  } else if (paymentRequest && paymentRequestAmount) {
    const amountLightningPaymentDetails = createAmountLightningPaymentDetails({
      paymentRequest,
      paymentRequestAmount,
      convertMoneyAmount,
      sendingWalletDescriptor,
      destinationSpecifiedMemo: memo,
      senderSpecifiedMemo: memo,
    })
    settlementAmount = amountLightningPaymentDetails.settlementAmount
    if (amountLightningPaymentDetails.canSendPayment) {
      sendPaymentAndGetFee = {
        canSendPayment: true,
        sendPaymentMutation: amountLightningPaymentDetails.sendPaymentMutation,
        canGetFee: true,
        getFee: amountLightningPaymentDetails.getFee,
      }
    }
  } else {
    settlementAmount = convertMoneyAmount(
      unitOfAccountAmount,
      sendingWalletDescriptor.currency,
    )
  }

  const setAmount: PaymentDetailSetAmount<T> = destinationSpecifiedAmount
    ? {
        canSetAmount: false,
        destinationSpecifiedAmount,
      }
    : {
        canSetAmount: true,
        setAmount: (newAmount: MoneyAmount<WalletOrDisplayCurrency>, newSendMax) => {
          return createLnurlPaymentDetails({
            ...params,
            idempotencyKeyRef: undefined,
            paymentRequest: undefined,
            paymentRequestAmount: undefined,
            unitOfAccountAmount: newAmount,
            sendMax: newSendMax,
          })
        },
      }

  const setMemo: PaymentDetailSetMemo<T> = {
    setMemo: (newMemo) =>
      createLnurlPaymentDetails({
        ...paramsWithKey,
        senderSpecifiedMemo: newMemo,
        destinationSpecifiedMemo: newMemo,
      }),
    canSetMemo: true,
  }

  const setConvertMoneyAmount = (newConvertMoneyAmount: ConvertMoneyAmount) => {
    return createLnurlPaymentDetails({
      ...paramsWithKey,
      convertMoneyAmount: newConvertMoneyAmount,
    })
  }

  const setInvoice: SetInvoice<T> = ({ paymentRequest, paymentRequestAmount }) => {
    return createLnurlPaymentDetails({
      ...paramsWithKey,
      paymentRequest,
      paymentRequestAmount,
      sendMax: false,
    })
  }

  const setSuccessAction: SetSuccessAction<T> = (newSuccessAction) => {
    return createLnurlPaymentDetails({
      ...paramsWithKey,
      successAction: newSuccessAction,
    })
  }

  const setSendingWalletDescriptor: SetSendingWalletDescriptor<T> = (
    newSendingWalletDescriptor,
  ) => {
    return createLnurlPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      sendingWalletDescriptor: newSendingWalletDescriptor,
      sendMax: false,
    })
  }

  /** The invoice the send pays, read as it goes out: an LNURL send-all's comes from the
   *  quote review stands on. */
  const sendAttemptTarget = (): SendAttemptTarget | undefined => {
    const sentInvoice = isSendingMax ? quoteRef.current?.paymentRequest : paymentRequest
    if (!sentInvoice) return undefined
    return invoiceTargetOf(sentInvoice)()
  }

  return {
    idempotencyKeyRef,
    sendAttemptTarget,
    lnurlParams,
    canSendMax,
    isSendingMax,
    isFeeIncluded: isSendingMax,
    isBalanceCheckedBySend: isSendingMax,
    // Invoice #2 lives in the quote, not in `paymentRequest`.
    sentPaymentRequest: isSendingMax ? () => quoteRef.sentPaymentRequest : undefined,
    sentSuccessAction: isSendingMax ? () => quoteRef.sentSuccessAction : undefined,
    destinationSpecifiedAmount,
    sendingWalletDescriptor,
    unitOfAccountAmount,
    paymentType: PaymentType.Lnurl,
    paymentRequest,
    destination: lnurl,
    settlementAmount,
    memo,
    comment: senderSpecifiedMemo,
    settlementAmountIsEstimated: sendingWalletDescriptor.currency !== WalletCurrency.Btc,
    setSendingWalletDescriptor,
    setInvoice,
    convertMoneyAmount,
    setConvertMoneyAmount,
    successAction,
    setSuccessAction,
    isMerchant,
    ...setAmount,
    ...setMemo,
    ...sendPaymentAndGetFee,
  } as const
}
