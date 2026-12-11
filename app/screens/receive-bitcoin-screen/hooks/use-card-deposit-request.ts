import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  CardCollateralDepositIntentStatus,
  CardCollateralDepositMethod,
  WalletCurrency,
} from "@app/graphql/generated"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { usePriceConversion } from "@app/hooks/use-price-conversion"
import { useI18nContext } from "@app/i18n/i18n-react"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import {
  CARD,
  MoneyAmount,
  WalletOrDisplayCurrency,
  toBtcMoneyAmount,
} from "@app/types/amounts"
import { toastShow } from "@app/utils/toast"

import { getPaymentRequestFullUri } from "../payment/helpers"
import {
  Invoice,
  PaymentRequestState,
  PaymentRequestStateType,
} from "../payment/index.types"
import type {
  ReceiveInvoiceInfo,
  ReceivePaymentRequestState,
} from "../payment/request-state.types"
import { useCardDeposit } from "./use-card-deposit"

const TOO_MANY_PENDING_DEPOSIT_INTENTS = "TOO_MANY_PENDING_DEPOSIT_INTENTS"

const noop = (): void => undefined

type UriParams = { uppercase?: boolean; prefix?: boolean }

type DepositState = {
  state: PaymentRequestStateType
  status?: CardCollateralDepositIntentStatus
}

/** A deposit a payment has reached: blink-card is crediting it, has, or couldn't. A credit
 *  can fail between two polls, so a failed deposit counts even with no crediting seen. */
const hasPaymentArrivedAt = ({ state, status }: DepositState): boolean =>
  state === PaymentRequestState.Converting ||
  state === PaymentRequestState.Paid ||
  status === CardCollateralDepositIntentStatus.Failed

/** Where the payment that reached a deposit stands: credited, being credited, or failed
 *  once blink-card couldn't credit it. */
const arrivedPaymentState = (deposits: DepositState[]): PaymentRequestStateType => {
  if (deposits.some(({ state }) => state === PaymentRequestState.Paid)) {
    return PaymentRequestState.Paid
  }
  if (deposits.some(({ state }) => state === PaymentRequestState.Converting)) {
    return PaymentRequestState.Converting
  }
  return PaymentRequestState.Error
}

/** A mint blink-card refused for a reason that trying again can fix. Not the cap on
 *  waiting deposits, which holds until one of them runs out; the wait between mints is
 *  tried again on its own. */
const canMintAgain = ({ error }: ReturnType<typeof useCardDeposit>): boolean =>
  Boolean(error) && error?.code !== TOO_MANY_PENDING_DEPOSIT_INTENTS

/** Why a deposit failed, when blink-card says more than that it failed. */
const depositErrorMessage = (
  deposit: ReturnType<typeof useCardDeposit>,
  LL: TranslationFunctions,
  otherwise: string | undefined,
): string | undefined => {
  if (deposit.status === CardCollateralDepositIntentStatus.Failed) {
    return LL.CardFlow.Deposit.failed()
  }
  if (deposit.error?.code === TOO_MANY_PENDING_DEPOSIT_INTENTS) {
    return LL.CardFlow.CardBalanceTransfer.tooManyPending()
  }
  return otherwise
}

/**
 * Receive into the Card Balance. blink-card mints the Lightning invoice and
 * the on-chain address for the card, never the member's wallets or their
 * Lightning address, since a payment to those lands in a wallet. It mints them
 * only for an amount, and the address only once its page is opened, because
 * each one holds one of the few deposits an account may have waiting.
 */
export const useCardDepositRequest = (): ReceivePaymentRequestState | null => {
  const { LL } = useI18nContext()
  const { convertMoneyAmount } = usePriceConversion()
  const { formatMoneyAmount } = useDisplayCurrency()
  /** The amount the member set, with its sats counted when they set it: a price that
   *  moves afterwards must not mint the deposits again under a payer using them. */
  const [requestedAmount, setRequestedAmount] = useState<{
    unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>
    settlementAmount: MoneyAmount<WalletCurrency>
  }>()
  const [isOnchainRequested, setIsOnchainRequested] = useState(false)

  const unitOfAccountAmount = requestedAmount?.unitOfAccountAmount
  const settlementAmount = requestedAmount?.settlementAmount
  const amountSats = settlementAmount?.amount ?? 0

  const lightning = useCardDeposit({
    method: CardCollateralDepositMethod.Lightning,
    amountSats,
    isRequested: true,
  })
  const onchain = useCardDeposit({
    method: CardCollateralDepositMethod.Onchain,
    amountSats,
    isRequested: isOnchainRequested,
  })

  const deposits = [lightning, onchain]
  const paidDeposit = deposits.find(
    (deposit) => deposit.state === PaymentRequestState.Paid,
  )
  const isPaid = paidDeposit !== undefined
  const creditedSats = paidDeposit?.creditedSats ?? amountSats

  /** One payment fills the request, whichever deposit it reached. From then on neither
   *  the invoice nor the address is handed out, so nothing asks for a second payment, and
   *  a new amount, which mints new deposits and stops following these, waits too. It
   *  stays so if blink-card then fails to credit it, since support takes it from there. */
  const hasPaymentArrivedRef = useRef(false)
  if (deposits.some(hasPaymentArrivedAt)) hasPaymentArrivedRef.current = true
  const hasPaymentArrived = hasPaymentArrivedRef.current
  const canSetAmount = !hasPaymentArrived
  const setAmount = useCallback(
    (amount: MoneyAmount<WalletOrDisplayCurrency>) => {
      if (!convertMoneyAmount) return
      if (!canSetAmount) return
      setRequestedAmount({
        unitOfAccountAmount: amount,
        settlementAmount: convertMoneyAmount(amount, WalletCurrency.Btc),
      })
    },
    [convertMoneyAmount, canSetAmount],
  )

  const hasAnnouncedCreditRef = useRef(false)
  useEffect(() => {
    if (!isPaid || hasAnnouncedCreditRef.current) return
    hasAnnouncedCreditRef.current = true
    const amount = formatMoneyAmount({ moneyAmount: toBtcMoneyAmount(creditedSats) })
    toastShow({ type: "success", message: LL.CardFlow.Deposit.credited({ amount }), LL })
  }, [isPaid, creditedSats, formatMoneyAmount, LL])

  /** The invoice is handed out only while it waits for a payment: one that ran out or
   *  failed is no longer one to pay. */
  const isInvoiceWaiting = lightning.state === PaymentRequestState.Created
  const isInvoicePayable = isInvoiceWaiting && !hasPaymentArrived
  const invoice = isInvoicePayable ? lightning.destination : undefined
  const info = useMemo<{ data: ReceiveInvoiceInfo } | undefined>(() => {
    if (!invoice) return undefined
    return {
      data: {
        invoiceType: Invoice.Lightning,
        paymentRequest: invoice,
        getFullUriFn: ({ uppercase, prefix }: UriParams) =>
          getPaymentRequestFullUri({
            input: invoice,
            uppercase,
            prefix,
            type: Invoice.Lightning,
          }),
        getCopyableInvoiceFn: () => invoice,
      },
    }
  }, [invoice])

  /** An address blink-card let expire is no longer handed out. A payment that still
   *  reaches it is credited, but this screen stops following it, so it offers a new
   *  address for the same amount instead. */
  const isAddressExpired = onchain.state === PaymentRequestState.Expired
  const isAddressPayable = !hasPaymentArrived && !isAddressExpired
  const address = isAddressPayable ? onchain.destination : undefined
  const getOnchainFullUriFn = useMemo(() => {
    if (!address) return undefined
    return ({ uppercase, prefix }: UriParams) =>
      getPaymentRequestFullUri({
        input: address,
        amount: amountSats,
        uppercase,
        prefix,
        type: Invoice.OnChain,
      })
  }, [address, amountSats])
  const getOnchainCopyableFn = useMemo(() => {
    if (!getOnchainFullUriFn) return undefined
    return () => getOnchainFullUriFn({})
  }, [getOnchainFullUriFn])

  /** No address is minted once a payment reached the invoice: it wouldn't be handed out,
   *  and would hold one of the account's few waiting deposits for a day. */
  const requestOnchainAddress = useCallback(() => {
    if (hasPaymentArrived) return
    setIsOnchainRequested(true)
  }, [hasPaymentArrived])

  if (!convertMoneyAmount) return null

  /** Both pages say where the payment stands, whichever deposit it reached. */
  const arrivedState = arrivedPaymentState(deposits)
  const state = hasPaymentArrived ? arrivedState : lightning.state
  const onchainState = hasPaymentArrived ? arrivedState : onchain.state
  const regenerateInvoice = hasPaymentArrived ? noop : lightning.regenerate
  /** A refused mint, or an expired address, can be minted again for the same amount
   *  until a payment arrives. A failed credit can't: a payment reached that deposit,
   *  and support takes it from there. */
  const canRetryInvoice = canMintAgain(lightning) && !hasPaymentArrived
  const canMintAddressAgain = canMintAgain(onchain) || isAddressExpired
  const canRetryAddress = canMintAddressAgain && !hasPaymentArrived
  const retryInvoice = canRetryInvoice ? lightning.regenerate : undefined
  const retryOnchainAddress = canRetryAddress ? onchain.regenerate : undefined
  const hasAmount = amountSats > 0
  const amountPrompt = hasAmount ? undefined : LL.CardFlow.Deposit.setAmount()
  const isOnchainFailed = onchain.state === PaymentRequestState.Error
  /** A payment blink-card couldn't credit reads as failed on both pages. */
  const isCreditFailed = hasPaymentArrived && arrivedState === PaymentRequestState.Error
  const creditFailedMessage = isCreditFailed ? LL.CardFlow.Deposit.failed() : undefined

  return {
    type: Invoice.Lightning,
    state,
    setType: noop,
    setMemo: noop,
    setAmount,
    switchReceivingWallet: noop,
    setExpirationTime: noop,
    regenerateInvoice,
    expiresInSeconds: lightning.expiresInSeconds,
    canSetExpirationTime: false,
    memoChangeText: LL.CardFlow.Deposit.note(),
    setMemoChangeText: noop,
    convertMoneyAmount,
    settlementAmount,
    unitOfAccountAmount,
    receivingWalletDescriptor: { id: CARD, currency: WalletCurrency.Btc },
    canSetAmount,
    canSetMemo: false,
    canUsePaycode: false,
    lnAddressHostname: "",
    feesInformation: undefined,
    info,
    onchainAddress: address,
    onchainAddressFailed: isOnchainFailed,
    onchainState,
    getOnchainFullUriFn,
    getOnchainCopyableFn,
    pr: { state, info },
    destination: CARD,
    amountPrompt,
    convertingMessage: LL.CardFlow.Deposit.crediting(),
    errorMessage: creditFailedMessage ?? depositErrorMessage(lightning, LL, undefined),
    onchainErrorMessage:
      creditFailedMessage ??
      depositErrorMessage(onchain, LL, LL.CardFlow.Deposit.addressFailed()),
    requestOnchainAddress,
    retryInvoice,
    retryOnchainAddress,
  }
}
