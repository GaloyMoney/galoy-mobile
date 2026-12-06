import { WalletCurrency } from "@app/graphql/generated"
import { MoneyAmount, WalletOrDisplayCurrency, toWalletAmount } from "@app/types/amounts"
import type { SendAttemptTarget } from "@app/types/send-attempt"
import { PaymentType } from "@blinkbitcoin/blink-client"

import {
  BaseCreatePaymentDetailsParams,
  ConvertMoneyAmount,
  GetFee,
  PaymentDetail,
  PaymentDetailSendPaymentGetFee,
  PaymentDetailSetMemo,
  SendPaymentMutation,
  SetAmount,
  SetSendingWalletDescriptor,
} from "./index.types"

export type CreateIntraledgerPaymentDetailsParams<T extends WalletCurrency> = {
  handle: string
  recipientWalletId: string
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>
} & BaseCreatePaymentDetailsParams<T>

export const createIntraledgerPaymentDetails = <T extends WalletCurrency>(
  params: CreateIntraledgerPaymentDetailsParams<T>,
): PaymentDetail<T> => {
  const {
    handle,
    recipientWalletId,
    unitOfAccountAmount,
    convertMoneyAmount,
    sendingWalletDescriptor,
    senderSpecifiedMemo,
    destinationSpecifiedMemo,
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

  const getFee: GetFee<T> = (_) => {
    return Promise.resolve({
      amount: toWalletAmount({
        amount: 0,
        currency: sendingWalletDescriptor.currency,
      }),
    })
  }

  let sendPaymentAndGetFee: PaymentDetailSendPaymentGetFee<T> = {
    canSendPayment: false,
    canGetFee: false,
  }
  if (
    settlementAmount.amount &&
    sendingWalletDescriptor.currency === WalletCurrency.Btc
  ) {
    const sendPaymentMutation: SendPaymentMutation = async (paymentMutations) => {
      const { data } = await paymentMutations.intraLedgerPaymentSend({
        variables: {
          input: {
            walletId: sendingWalletDescriptor.id,
            recipientWalletId,
            amount: settlementAmount.amount,
            memo,
          },
        },
      })

      return {
        status: data?.intraLedgerPaymentSend.status,
        errors: data?.intraLedgerPaymentSend.errors,
        transaction: data?.intraLedgerPaymentSend?.transaction,
      }
    }

    sendPaymentAndGetFee = {
      canSendPayment: true,
      sendPaymentMutation,
      canGetFee: true,
      getFee,
    }
  } else if (
    settlementAmount.amount &&
    sendingWalletDescriptor.currency === WalletCurrency.Usd
  ) {
    const sendPaymentMutation: SendPaymentMutation = async (paymentMutations) => {
      const { data } = await paymentMutations.intraLedgerUsdPaymentSend({
        variables: {
          input: {
            walletId: sendingWalletDescriptor.id,
            recipientWalletId,
            amount: settlementAmount.amount,
            memo,
          },
        },
      })

      return {
        status: data?.intraLedgerUsdPaymentSend.status,
        errors: data?.intraLedgerUsdPaymentSend.errors,
        transaction: data?.intraLedgerUsdPaymentSend?.transaction,
      }
    }

    sendPaymentAndGetFee = {
      canSendPayment: true,
      sendPaymentMutation,
      canGetFee: true,
      getFee,
    }
  }

  const setConvertMoneyAmount = (newConvertMoneyAmount: ConvertMoneyAmount) => {
    return createIntraledgerPaymentDetails({
      ...paramsWithKey,
      convertMoneyAmount: newConvertMoneyAmount,
    })
  }

  const setMemo: PaymentDetailSetMemo<T> = destinationSpecifiedMemo
    ? { canSetMemo: false }
    : {
        setMemo: (newMemo) =>
          createIntraledgerPaymentDetails({
            ...paramsWithKey,
            senderSpecifiedMemo: newMemo,
          }),
        canSetMemo: true,
      }

  const setAmount: SetAmount<T> = (newUnitOfAccountAmount) => {
    return createIntraledgerPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      unitOfAccountAmount: newUnitOfAccountAmount,
    })
  }

  const setSendingWalletDescriptor: SetSendingWalletDescriptor<T> = (
    newSendingWalletDescriptor,
  ) => {
    return createIntraledgerPaymentDetails({
      ...params,
      idempotencyKeyRef: undefined,
      sendingWalletDescriptor: newSendingWalletDescriptor,
    })
  }

  /** A send to a Blink user is found among the wallet's sends to them. */
  const sendAttemptTarget = (): SendAttemptTarget => ({
    kind: "user",
    recipientWalletId,
    username: handle,
  })

  return {
    destination: handle,
    settlementAmount,
    settlementAmountIsEstimated: false,
    unitOfAccountAmount,
    sendingWalletDescriptor,
    memo,
    paymentType: PaymentType.Intraledger,
    setSendingWalletDescriptor,
    convertMoneyAmount,
    setConvertMoneyAmount,
    setAmount,
    canSetAmount: true,
    // A Blink-to-Blink send has no fee, so 100% is the whole balance as it stands: the
    // plain amount already sends everything, and setAmount needs no send-all mode for it.
    canSendMax: true,
    idempotencyKeyRef,
    sendAttemptTarget,
    ...setMemo,
    ...sendPaymentAndGetFee,
  } as const
}
