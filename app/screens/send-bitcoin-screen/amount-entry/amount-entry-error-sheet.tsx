import React, { useEffect, useMemo, useRef, useState } from "react"
import { getReadableVersion } from "react-native-device-info"

import ContactModal, {
  SupportChannels,
} from "@app/components/contact-modal/contact-modal"
import { ErrorMsgBottomSheet } from "@app/components/error-msg-bottom-sheet"
import { RichText } from "@app/components/rich-text"
import { useAppConfig } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { isIos } from "@app/utils/helper"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles } from "@rn-vui/themed"

import { useDismissibleErrorMsg } from "../hooks/use-dismissible-error-msg"
import { useReviewExits } from "../hooks/use-review-exits"

import type { LimitLink, SheetFeeError } from "./amount-entry-error-line"

/** An invoice request on Next that failed: `canRetry` is false when retrying is unsafe. */
export type LnurlInvoiceError = { title: string; message: string; canRetry: boolean }

type Props = {
  lnurlError: LnurlInvoiceError | undefined
  /** The daily-limit message while the amount is over the limit (A3), its <link> the way
   *  to raise the limit. */
  limitMessage: string | undefined
  /** Where that <link> goes: Account settings, or support at the top levels. */
  limitLink: LimitLink | undefined
  /** The on-chain address is the sending wallet's own (blink-mobile#4261). */
  selfPaymentMessage: string | undefined
  /** A self-custodial fee quote that failed for a reason the amount can't fix. */
  feeError: SheetFeeError | undefined
  /** False for a payment that carries its own amount: no amount here can change it. */
  canSetAmount: boolean
  /** Bumped by a tap on the line under the amount, to show the sheet again. */
  reopenRequest: number
  /** The daily limit could not be read, so nothing may go on until it is: Try again reads
   *  it again, and settles once that read has answered. */
  onRetryLimits: (() => Promise<unknown> | void) | undefined
  onRetry: (() => void) | undefined
  onChangeAmount: () => void
}

/**
 * The error message sheet on amount entry (blink-wip#1275), opened on top of the inline
 * error, which stays. Rulings 2026-09-17:
 * - L1/L2, "Couldn't reach the recipient": Try again repeats Next
 * - L3, "Recipient sent the wrong amount": Change destination starts the send over; asking
 *   the same service again could only bring another wrong invoice (blink-wip#2357)
 * - A3, over the daily limit: Change amount empties the amount here. It opens by itself on
 *   crossing the limit, stays closed while the amount stays over, and opens again on the
 *   next crossing. Upgrade, in the message, opens Account settings; at Level Two and
 *   Three, which have no upgrade there, Contact support opens the contact options
 *   instead (blink-wip#2357)
 * - the daily limit could not be read: Try again reads it again. The screen holds Next
 *   until a read answers
 * - an on-chain address of the sending wallet (blink-mobile#4261): Change destination
 *   starts the send over, since no amount or wallet on this screen can fix it
 * - a self-custodial fee quote that failed (blink-wip#2357): Try again repeats Next on a
 *   network error, which only asks for a quote again; any other failure is Change amount
 * - a payment that carries its own amount has nothing to change here, so Change amount is
 *   Cancel, which starts the send over (to be checked by product)
 */
export const AmountEntryErrorSheet: React.FC<Props> = ({
  lnurlError,
  limitMessage,
  limitLink,
  selfPaymentMessage,
  feeError,
  canSetAmount,
  reopenRequest,
  onRetryLimits,
  onRetry,
  onChangeAmount,
}) => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { startOver } = useReviewExits()
  const { appConfig } = useAppConfig()
  const bankName = appConfig.galoyInstance.name
  const [isContactOpen, setIsContactOpen] = useState(false)
  // Asked for from the limit's link, and opened only once this sheet's window has gone:
  // React Native can't present one modal while another is still leaving.
  const isContactAsked = useRef(false)
  const openAskedContact = () => {
    if (!isContactAsked.current) return
    isContactAsked.current = false
    setIsContactOpen(true)
  }

  // Same text for as long as the amount stays over, so the same error by identity.
  const limitError = useMemo(
    () => (limitMessage ? { message: limitMessage, isLimit: true } : undefined),
    [limitMessage],
  )

  // A new error for each read of the limit, so one that fails again opens the sheet again.
  const [limitsReads, setLimitsReads] = useState(0)
  const hasLimitsError = Boolean(onRetryLimits)
  const limitsError = useMemo(
    () =>
      hasLimitsError
        ? {
            message: LL.SendBitcoinScreen.limitsUnavailable(),
            isLimitsError: true,
            read: limitsReads,
          }
        : undefined,
    [hasLimitsError, limitsReads, LL],
  )

  // Held while the address stays the same, so a new amount doesn't open it again.
  const selfPaymentError = useMemo(
    () =>
      selfPaymentMessage
        ? { message: selfPaymentMessage, isSelfPayment: true }
        : undefined,
    [selfPaymentMessage],
  )

  // Rebuilt on every render, so held by its content and its attempt: a retry that fails
  // the same way is a new error, and opens the sheet again.
  const feeErrorMessage = feeError?.message
  const canRetryFee = feeError?.canRetry
  const feeAttempt = feeError?.attempt
  const sheetFeeError = useMemo(
    () =>
      feeErrorMessage ? { message: feeErrorMessage, canRetry: canRetryFee } : undefined,
    // A new attempt is a new error, though nothing in it reads the count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feeErrorMessage, canRetryFee, feeAttempt],
  )

  const sheet = useDismissibleErrorMsg<{
    title?: string
    message: string
    canRetry?: boolean
    isLimitsError?: boolean
    isSelfPayment?: boolean
    isLimit?: boolean
  }>(lnurlError ?? limitsError ?? limitError ?? selfPaymentError ?? sheetFeeError)
  const shown = sheet.shown

  const { reopen } = sheet
  useEffect(() => {
    if (reopenRequest) reopen()
  }, [reopenRequest, reopen])

  const button = (() => {
    if (shown?.isLimitsError && onRetryLimits) {
      return {
        primaryLabel: LL.SendBitcoinConfirmationScreen.tryAgain(),
        onPrimaryPress: () => {
          sheet.dismiss()
          // A failed read is still shown inline; the sheet comes back for it either way.
          Promise.resolve(onRetryLimits())
            .catch(() => {})
            .then(() => setLimitsReads((reads) => reads + 1))
        },
      }
    }
    if (shown?.isSelfPayment) {
      return {
        primaryLabel: LL.SendBitcoinScreen.changeDestination(),
        onPrimaryPress: () => {
          sheet.dismiss()
          startOver()
        },
      }
    }
    if (shown?.canRetry && onRetry) {
      return {
        primaryLabel: LL.SendBitcoinConfirmationScreen.tryAgain(),
        onPrimaryPress: () => {
          sheet.dismiss()
          onRetry()
        },
      }
    }
    if (shown && "title" in shown) {
      return {
        primaryLabel: LL.SendBitcoinScreen.changeDestination(),
        onPrimaryPress: () => {
          sheet.dismiss()
          startOver()
        },
      }
    }
    if (!canSetAmount) {
      return {
        primaryLabel: LL.common.cancel(),
        onPrimaryPress: () => {
          sheet.dismiss()
          startOver()
        },
      }
    }
    return {
      primaryLabel: LL.SendBitcoinConfirmationScreen.changeAmount(),
      onPrimaryPress: () => {
        sheet.dismiss()
        onChangeAmount()
      },
    }
  })()

  const openLimitLink = () => {
    if (limitLink === "support") isContactAsked.current = true
    sheet.dismiss()
    if (limitLink !== "support") navigation.navigate("accountScreen")
  }
  const message = shown?.message ?? ""
  const body = shown?.isLimit ? (
    <RichText
      text={message}
      style={styles.body}
      tags={{
        link: { style: styles.link, onPress: openLimitLink, accessibilityRole: "link" },
      }}
    />
  ) : (
    message
  )

  // Mounted all along and only toggled, as `BottomSheet` expects; with no error it is hidden.
  return (
    <>
      <ErrorMsgBottomSheet
        isVisible={sheet.isVisible}
        onClose={sheet.dismiss}
        onHidden={openAskedContact}
        title={shown?.title ?? LL.SendBitcoinScreen.problemSheetTitle()}
        body={body}
        {...button}
        testID="amount-entry-error-msg-bottom-sheet"
      />
      <ContactModal
        isVisible={isContactOpen}
        toggleModal={() => setIsContactOpen((open) => !open)}
        messageBody={LL.support.defaultSupportMessage({
          os: isIos ? "iOS" : "Android",
          version: getReadableVersion(),
          bankName,
        })}
        messageSubject={LL.support.defaultEmailSubject({ bankName })}
        supportChannels={[
          SupportChannels.Faq,
          SupportChannels.StatusPage,
          SupportChannels.Email,
        ]}
      />
    </>
  )
}

// The hero's subtitle, as a plain string body is drawn.
const useStyles = makeStyles(({ colors }) => ({
  body: {
    fontSize: 16,
    lineHeight: 22,
    textAlign: "center",
    color: colors.textOnBackground,
  },
  link: {
    textDecorationLine: "underline",
    color: colors.textOnBackground,
  },
}))
