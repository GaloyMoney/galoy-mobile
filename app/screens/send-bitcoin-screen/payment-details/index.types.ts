import { LnUrlPayServiceResponse, LNURLPaySuccessAction } from "lnurl-pay"
import {
  GraphQlApplicationError,
  IntraLedgerPaymentSendMutationHookResult,
  IntraLedgerUsdPaymentSendMutationHookResult,
  LnInvoicePaymentSendMutationHookResult,
  LnInvoicePaymentSendAllMutationHookResult,
  LnNoAmountInvoicePaymentSendMutationHookResult,
  LnNoAmountUsdInvoicePaymentSendMutationHookResult,
  OnChainPaymentSendMutationHookResult,
  OnChainPaymentSendAllMutationHookResult,
  OnChainUsdPaymentSendAsBtcDenominatedMutationHookResult,
  OnChainUsdPaymentSendMutationHookResult,
  PaymentSendResult,
  PayoutSpeed,
  useLnInvoiceFeeProbeMutation,
  useLnInvoiceSendAllFeeProbeMutation,
  useLnNoAmountInvoiceFeeProbeMutation,
  useLnNoAmountUsdInvoiceFeeProbeMutation,
  useLnUsdInvoiceFeeProbeMutation,
  useOnChainTxFeeLazyQuery,
  useOnChainUsdTxFeeAsBtcDenominatedLazyQuery,
  useOnChainUsdTxFeeLazyQuery,
  WalletCurrency,
  Transaction,
} from "@app/graphql/generated"
import {
  BtcMoneyAmount,
  MoneyAmount,
  WalletAmount,
  WalletOrDisplayCurrency,
} from "@app/types/amounts"
import type { SendAttemptTarget } from "@app/types/send-attempt"
import { PaymentType as SelfCustodialPaymentType } from "@app/types/transaction"
import { WalletDescriptor } from "@app/types/wallets"
import { FeeTierOption } from "@app/types/fee-tiers"
import { PaymentType } from "@blinkbitcoin/blink-client"

export type ConvertMoneyAmount = <W extends WalletOrDisplayCurrency>(
  moneyAmount: MoneyAmount<WalletOrDisplayCurrency>,
  toCurrency: W,
) => MoneyAmount<W>

/**
 * Carrier for the payment's X-Idempotency-Key. It is a mutable holder rather than a
 * string so the key can be minted lazily, at send time, where a CSPRNG failure is
 * catchable — while still being stable across every PaymentDetail rebuild that does not
 * change the payment intent. The intent is the money movement itself: destination,
 * settlement amount and source wallet. Setters that leave those three alone thread this
 * same object through, so a user who backs out of the confirmation screen and re-enters
 * retries under the original key and the backend can refuse the duplicate. Setters that
 * change the wire payload drop it, so the next send mints a fresh key and a genuinely
 * different payment is never deduped against the previous one.
 *
 * Mutating it from the send path is deliberate: the details screen keeps rebuilding the
 * detail underneath the confirmation screen, and a plain string value could not carry a
 * key minted after those rebuilds back to the intent. Do not "clean this up" into a value.
 */
export type IdempotencyKeyRef = { current?: string }

export type BaseCreatePaymentDetailsParams<T extends WalletCurrency> = {
  convertMoneyAmount: ConvertMoneyAmount
  sendingWalletDescriptor: WalletDescriptor<T>
  destinationSpecifiedMemo?: string
  senderSpecifiedMemo?: string
  idempotencyKeyRef?: IdempotencyKeyRef
}

export type SetSendingWalletDescriptor<T extends WalletCurrency> = (
  sendingWalletDescriptor: WalletDescriptor<T>,
) => PaymentDetail<T>

export type GetFeeParams = {
  lnInvoiceFeeProbe: ReturnType<typeof useLnInvoiceFeeProbeMutation>["0"]
  lnNoAmountInvoiceFeeProbe: ReturnType<typeof useLnNoAmountInvoiceFeeProbeMutation>["0"]
  lnInvoiceSendAllFeeProbe: ReturnType<typeof useLnInvoiceSendAllFeeProbeMutation>["0"]
  /** A custodial wallet's balance as core has it now (sats for the Bitcoin wallet), or
   *  undefined when it can't be read. Read for an LNURL send-all's quote. */
  walletBalanceSats: (walletId: string) => Promise<number | undefined>
  lnNoAmountUsdInvoiceFeeProbe: ReturnType<
    typeof useLnNoAmountUsdInvoiceFeeProbeMutation
  >["0"]
  lnUsdInvoiceFeeProbe: ReturnType<typeof useLnUsdInvoiceFeeProbeMutation>["0"]
  onChainTxFee: ReturnType<typeof useOnChainTxFeeLazyQuery>["0"]
  onChainUsdTxFee: ReturnType<typeof useOnChainUsdTxFeeLazyQuery>["0"]
  onChainUsdTxFeeAsBtcDenominated: ReturnType<
    typeof useOnChainUsdTxFeeAsBtcDenominatedLazyQuery
  >["0"]
}

export type GetFee<T extends WalletCurrency> = (getFeeFns: GetFeeParams) => Promise<{
  amount?: WalletAmount<T> | null | undefined
  errors?: readonly GraphQlApplicationError[]
  /** What the recipient gets, when the quote names it: a custodial send-all's amount. */
  quotedAmount?: WalletAmount<T>
}>

export type SendPaymentMutationParams = {
  lnInvoicePaymentSend: LnInvoicePaymentSendMutationHookResult["0"]
  lnInvoicePaymentSendAll: LnInvoicePaymentSendAllMutationHookResult["0"]
  lnNoAmountInvoicePaymentSend: LnNoAmountInvoicePaymentSendMutationHookResult["0"]
  lnNoAmountUsdInvoicePaymentSend: LnNoAmountUsdInvoicePaymentSendMutationHookResult["0"]
  onChainPaymentSend: OnChainPaymentSendMutationHookResult["0"]
  onChainPaymentSendAll: OnChainPaymentSendAllMutationHookResult["0"]
  onChainUsdPaymentSend: OnChainUsdPaymentSendMutationHookResult["0"]
  onChainUsdPaymentSendAsBtcDenominated: OnChainUsdPaymentSendAsBtcDenominatedMutationHookResult["0"]
  intraLedgerPaymentSend: IntraLedgerPaymentSendMutationHookResult["0"]
  intraLedgerUsdPaymentSend: IntraLedgerUsdPaymentSendMutationHookResult["0"]
}

export type SendPaymentMutation = (
  SendPaymentMutationParams: SendPaymentMutationParams,
) => Promise<{
  status: PaymentSendResult | null | undefined
  transaction?: Partial<Transaction> | null | undefined
  errors?: readonly GraphQlApplicationError[]
  extraInfo?: PaymentSendExtraInfo
}>

/** What the self-custodial SDK says went out: the amount that reached the recipient and
 *  the fee, in sats. */
export type PaymentSettled = { amountSats: number; feeSats: number }

export type PaymentSendExtraInfo = {
  arrivalAtMempoolEstimate?: number
  preimage?: string | null
  successAction?: LNURLPaySuccessAction
  /** A self-custodial send found that an earlier attempt to the destination paid, for
   *  another amount: that payment's id, for the sender to look at. It is not this send. */
  earlierPaymentId?: string
  /** A self-custodial send whose outcome could not be checked: the sender is pointed at
   *  their history. */
  checkHistory?: boolean
  /** ...and, when their history is what can answer it, lets them send to the destination
   *  again once they have checked. */
  sendAnyway?: () => void
  /** Set for a send whose fee came out of the amount, where review only had a quote. */
  settled?: PaymentSettled
}

export type SetAmount<T extends WalletCurrency> = (
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency>,
  sendMax?: boolean,
) => PaymentDetail<T>

export type SetMemo<T extends WalletCurrency> = (memo: string) => PaymentDetail<T>

export type SetInvoice<T extends WalletCurrency> = (params: {
  paymentRequest: string
  paymentRequestAmount: BtcMoneyAmount
}) => PaymentDetail<T>

export type SetSuccessAction<T extends WalletCurrency> = (
  successAction: LNURLPaySuccessAction | undefined,
) => PaymentDetail<T>

export type SetPayoutSpeed<T extends WalletCurrency> = (
  payoutSpeed: PayoutSpeed,
) => PaymentDetail<T>

export type PaymentDetailType =
  | typeof PaymentType.Intraledger
  | typeof PaymentType.Onchain
  | typeof PaymentType.Lightning
  | typeof PaymentType.Lnurl
  | typeof SelfCustodialPaymentType.Spark

type BasePaymentDetail<T extends WalletCurrency> = {
  memo?: string
  paymentType: PaymentDetailType
  destination: string
  sendingWalletDescriptor: WalletDescriptor<T>
  convertMoneyAmount: ConvertMoneyAmount
  setConvertMoneyAmount: (convertMoneyAmount: ConvertMoneyAmount) => PaymentDetail<T>
  setSendingWalletDescriptor: SetSendingWalletDescriptor<T>
  canSendMax?: boolean
  isSendingMax?: boolean
  /** The fee comes out of the amount sent, so the recipient gets the amount less the fee:
   *  a send-all, or a dollar send to a Lightning address. */
  isFeeIncluded?: boolean
  /** The send checks the balance against review's quote, so review doesn't: a custodial
   *  Lightning send-all, which core refuses unless the balance is the quote's amount plus
   *  its fee. */
  isBalanceCheckedBySend?: boolean
  /** The invoice the last send paid, when the detail's own `paymentRequest` isn't it: an
   *  LNURL send-all pays invoice #2 from its quote. */
  sentPaymentRequest?: () => string | undefined
  /** The success action of the invoice the last send paid, read with `sentPaymentRequest`:
   *  an LNURL send-all's lives in its quote, not on the detail. */
  sentSuccessAction?: () => LNURLPaySuccessAction | undefined
  setMemo?: SetMemo<T>
  canSetMemo: boolean
  setAmount?: SetAmount<T>
  canSetAmount: boolean
  getFee?: GetFee<T>
  canGetFee: boolean
  sendPaymentMutation?: SendPaymentMutation
  canSendPayment: boolean
  idempotencyKeyRef?: IdempotencyKeyRef
  /**
   * What finds this custodial send in the wallet's history should its outcome be lost,
   * read as it goes out: an LNURL send-all knows the invoice it pays only then. Left out
   * of a self-custodial send, which guards itself. A send that answers nothing could
   * never be looked for, so it does not go out.
   */
  sendAttemptTarget?: () => SendAttemptTarget | undefined
  destinationSpecifiedAmount?: BtcMoneyAmount
  unitOfAccountAmount: MoneyAmount<WalletOrDisplayCurrency> // destinationSpecifiedAmount if the invoice has an amount, otherwise the amount that the user is denominating the payment in
  settlementAmount: WalletAmount<T> // the amount that will be subtracted from the sending wallet
  settlementAmountIsEstimated: boolean
}

// memo is defined if canSetMemo is true
export type PaymentDetailSetMemo<T extends WalletCurrency> =
  | {
      setMemo: SetMemo<T>
      canSetMemo: true
    }
  | {
      setMemo?: undefined
      canSetMemo: false
    }

// invoices with amounts cannot set amounts
export type PaymentDetailSetAmount<T extends WalletCurrency> =
  | {
      setAmount: SetAmount<T>
      canSetAmount: true
    }
  | {
      setAmount?: undefined
      canSetAmount: false
      destinationSpecifiedAmount: BtcMoneyAmount // the amount that comes from the destination
    }

export type PaymentDetailSetSuccessAction<T extends WalletCurrency> = {
  setSuccessAction?: SetSuccessAction<T>
  successAction?: LNURLPaySuccessAction
}

/** Only custodial on-chain sends carry a payout speed; every other rail leaves it unset. */
export type PaymentDetailSetPayoutSpeed<T extends WalletCurrency> = {
  setPayoutSpeed?: SetPayoutSpeed<T>
  payoutSpeed?: PayoutSpeed
  /** Self-custodial on-chain only: the tier the fee was quoted and the send is made on.
   *  Read-only, for the review screen; changing it means rebuilding the detail. */
  feeTier?: FeeTierOption
}

/**
 * Which of the three on-chain fee endpoints answers for a payment. Set by the factory that
 * already picks the endpoint for getFee, so anything quoting fees ahead of the confirmation
 * screen reads it from here instead of re-deriving the same rule and drifting from it.
 */
export const OnchainFeeQuote = {
  Btc: "btc",
  Usd: "usd",
  UsdAsBtcDenominated: "usd_as_btc_denominated",
} as const

export type OnchainFeeQuote = (typeof OnchainFeeQuote)[keyof typeof OnchainFeeQuote]

export type PaymentDetailOnchainFeeQuote = {
  feeQuote?: OnchainFeeQuote
}

// sendPayment and getFee are defined together
export type PaymentDetailSendPaymentGetFee<T extends WalletCurrency> =
  | {
      sendPaymentMutation: SendPaymentMutation
      canSendPayment: true
      getFee: GetFee<T>
      canGetFee: true
    }
  | {
      sendPaymentMutation?: undefined
      canSendPayment: false
      getFee?: undefined
      canGetFee: false
    }

// lnurl has specific properties
type LnurlSpecificProperties<T extends WalletCurrency> =
  | {
      paymentType:
        | typeof PaymentType.Lightning
        | typeof PaymentType.Intraledger
        | typeof PaymentType.Onchain
    }
  | {
      paymentType: typeof PaymentType.Lnurl
      lnurlParams: LnUrlPayServiceResponse
      /** The bolt11 invoice fetched from the lnurl service; set once an invoice exists
       *  (i.e. when the payment is sendable). The lnurl string itself is `destination`. */
      paymentRequest?: string
      /** The LUD-12 comment the payment sends: only the note the user typed. The
       *  destination's description prefills `memo` but never travels back as the comment. */
      comment?: string
      setInvoice: SetInvoice<T>
      setSuccessAction: SetSuccessAction<T>
      isMerchant: boolean
    }

// combine all rules together with base type
export type PaymentDetail<T extends WalletCurrency> = BasePaymentDetail<T> &
  LnurlSpecificProperties<T> &
  PaymentDetailSetMemo<T> &
  PaymentDetailSetAmount<T> &
  PaymentDetailSendPaymentGetFee<T> &
  PaymentDetailSetSuccessAction<T> &
  PaymentDetailSetPayoutSpeed<T> &
  PaymentDetailOnchainFeeQuote

export const AmountInvalidReason = {
  InsufficientBalance: "InsufficientBalance",
  InsufficientLimit: "InsufficientLimit",
  NoAmount: "NoAmount",
} as const

export type AmountInvalidReason =
  (typeof AmountInvalidReason)[keyof typeof AmountInvalidReason]

export const LimitType = {
  Withdrawal: "withdrawal",
  Intraledger: "Intraledger",
} as const

export type LimitType = (typeof LimitType)[keyof typeof LimitType]

export type AmountStatus =
  | {
      validAmount: true
    }
  | {
      validAmount: false
      invalidReason: typeof AmountInvalidReason.NoAmount
    }
  | {
      validAmount: false
      invalidReason: typeof AmountInvalidReason.InsufficientBalance
      balance: MoneyAmount<WalletCurrency>
    }
  | {
      validAmount: false
      invalidReason: typeof AmountInvalidReason.InsufficientLimit
      remainingLimit: MoneyAmount<WalletCurrency>
      limitType: LimitType
    }
