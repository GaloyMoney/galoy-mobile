import { WalletCurrency } from "@app/graphql/generated"
import { AccountLevel } from "@app/graphql/level-context"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { MoneyAmount } from "@app/types/amounts"

import { SdkFeeError } from "../hooks/use-onchain-fee-tiers"
import { AmountInvalidReason, AmountStatus } from "../payment-details"

import type { LnurlInvoiceError } from "./amount-entry-error-sheet"

type Params = {
  lnurlError: LnurlInvoiceError | undefined
  lnurlBoundsErrorMessage: string | undefined
  amountStatus: AmountStatus
  feeErrorMessage: string | undefined
  feeSdkError: SdkFeeError | null | undefined
  /** Counts the failed quotes, so a retry that fails the same way is a new error. */
  feeFailures: number | undefined
  /** A self-custodial quote is out again, so the last one's failure no longer stands. */
  isRequotingFee: boolean
  isSelfPayment: boolean
  hasLimitsError: boolean
  accountLevel: AccountLevel
  formatMoneyAmount: (args: { moneyAmount: MoneyAmount<WalletCurrency> }) => string
  LL: TranslationFunctions
}

/** A fee error the sender can't fix by typing, told in full in the error sheet. */
export type SheetFeeError = { message: string; canRetry: boolean; attempt: number }

/** Where the daily limit's link goes: Account settings while a higher level is there to
 *  reach, support once the account is at Level Two or Three. */
export type LimitLink = "upgrade" | "support"

/** The way to raise the limit, for a level that is known (blink-wip#2357). A level not read
 *  yet, as on a cold cache before the home query lands, or no account at all, has none. */
const LIMIT_LINK_BY_LEVEL: Partial<Record<AccountLevel, LimitLink>> = {
  [AccountLevel.Zero]: "upgrade",
  [AccountLevel.One]: "upgrade",
  [AccountLevel.Two]: "support",
  [AccountLevel.Three]: "support",
}

/** The limit's message, with its link when there is a way to raise it. */
const limitMessageFor = (limitLink: LimitLink | undefined, LL: TranslationFunctions) => {
  if (limitLink === "upgrade") return LL.SendBitcoinScreen.amountExceedsLimitUpgrade
  if (limitLink === "support") return LL.SendBitcoinScreen.amountExceedsLimitSupport
  return LL.SendBitcoinScreen.amountExceedsLimit
}

/**
 * The one line under the amount (blink-wip#2357). It has room for one line, so a message
 * too long for it reads "Something went wrong" and the error sheet tells the rest; tapping
 * the line opens that sheet again. An invalid amount is the one the sender can act on, so a
 * fee error only takes the line once the amount is valid. An unread limit stays on the line
 * after its sheet is closed, unless an amount problem holds it.
 */
export const amountEntryErrorLine = ({
  lnurlError,
  lnurlBoundsErrorMessage,
  amountStatus,
  feeErrorMessage,
  feeSdkError,
  feeFailures,
  isRequotingFee,
  isSelfPayment,
  hasLimitsError,
  accountLevel,
  formatMoneyAmount,
  LL,
}: Params) => {
  const isAmountBlocked =
    !amountStatus.validAmount &&
    amountStatus.invalidReason !== AmountInvalidReason.NoAmount
  // The daily limit's sheet, which tells what is left and links to the way to raise it.
  // Account settings only offers an upgrade at Level Zero and One (blink-wip#2357).
  const isOverLimit =
    !amountStatus.validAmount &&
    amountStatus.invalidReason === AmountInvalidReason.InsufficientLimit
  // No way is offered until the level is known, so a Level Two or Three is never sent to an
  // upgrade it can't have; once the level lands, the sheet's message carries its link.
  const limitLink = isOverLimit ? LIMIT_LINK_BY_LEVEL[accountLevel] : undefined
  const limitMessage = isOverLimit
    ? limitMessageFor(
        limitLink,
        LL,
      )({
        limit: formatMoneyAmount({ moneyAmount: amountStatus.remainingLimit }),
      })
    : undefined

  // Set aside while a quote is out again, so one that fails again is a new error that
  // opens the sheet again, rather than the one the sender already closed.
  const amountFeeError =
    amountStatus.validAmount && !isRequotingFee ? feeErrorMessage : undefined
  // Not enough funds and too low are the sender's to fix right here, so they stay inline.
  const isSheetFeeError =
    feeSdkError === SdkFeeError.NetworkError || feeSdkError === SdkFeeError.Generic
  const sheetFeeError: SheetFeeError | undefined =
    amountFeeError && isSheetFeeError
      ? {
          message: amountFeeError,
          canRetry: feeSdkError === SdkFeeError.NetworkError,
          attempt: feeFailures ?? 0,
        }
      : undefined

  const wentWrong = LL.SendBitcoinConfirmationScreen.somethingWentWrong()
  const line = ((): { message: string | undefined; isInSheet: boolean } => {
    if (lnurlError) return { message: wentWrong, isInSheet: true }
    if (lnurlBoundsErrorMessage)
      return { message: lnurlBoundsErrorMessage, isInSheet: false }
    // Ahead of a fee error, as in the sheet: the unread limit holds Next, so the line has to
    // keep leading back to its Try again.
    if (hasLimitsError && !isAmountBlocked) return { message: wentWrong, isInSheet: true }
    if (amountFeeError) {
      return isSelfPayment || isSheetFeeError
        ? { message: wentWrong, isInSheet: true }
        : { message: amountFeeError, isInSheet: false }
    }
    // The amount's own problem, which the extra info tells; over the daily limit the sheet
    // has the rest.
    return { message: undefined, isInSheet: Boolean(limitMessage) }
  })()

  return { ...line, sheetFeeError, limitMessage, limitLink }
}
