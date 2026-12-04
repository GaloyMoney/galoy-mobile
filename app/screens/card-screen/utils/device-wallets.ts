import { Platform } from "react-native"

import {
  WalletAddResult,
  WalletEligibility,
  type CardholderAddress,
  type DeviceWallet,
} from "../types"
import type { GooglePayAddress, MeaWalletSdk } from "./meawallet-sdk"

/** Apple reports the user or the system dismissing its sheet under this domain, with
 *  codes 1 (user) and 2 (system). React Native hands the NSError's domain to JS beside its
 *  code, so the match does not depend on how the SDK words the message. */
const APPLE_ADD_PASS_ERROR_DOMAIN = "PKAddPaymentPassErrorDomain"
const APPLE_CANCEL_CODES: readonly string[] = ["1", "2"]

const isAppleSheetDismissed = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false
  const { code, domain } = err as Error & { code?: string; domain?: string }
  const isCancelCode = code !== undefined && APPLE_CANCEL_CODES.includes(code)
  return isCancelCode && domain === APPLE_ADD_PASS_ERROR_DOMAIN
}

/** The SDK names its errors in `code`, and reports the user backing out of Google's sheet,
 *  or out of creating a Google Wallet on the way, under this one. Anything else the wallet
 *  answers is a GOOGLE_PAY_ERROR carrying the wallet's own code. */
const GOOGLE_CANCEL_CODE = "OPERATION_CANCELLED_BY_USER"

/**
 * Google Wallet keeps a token for a card it took, and also for one it never finished: a
 * token waiting on identity verification stays when the user leaves Google's check before
 * finishing it. Only a token that holds the card counts as the card being there. One
 * still being provisioned is told apart, so a second add does not race it. The tokens are
 * found by the card's last four digits, so one an older card with the same digits left
 * behind counts the same. Adding again pushes the card anew; finishing the waiting token
 * through the SDK's tokenize call needs a run on a device with real provisioning data.
 */
const GOOGLE_HELD_TOKEN_STATES: readonly string[] = [
  "TOKEN_STATE_ACTIVE",
  "TOKEN_STATE_SUSPENDED",
]
const GOOGLE_PENDING_TOKEN_STATE = "TOKEN_STATE_PENDING"

const isGoogleSheetDismissed = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false
  const { code } = err as Error & { code?: string }
  return code === GOOGLE_CANCEL_CODE
}

/** Left out when the cardholder has none, so Google Pay never shows a blank second line;
 *  the SDK reads a missing one as null. */
const secondAddressLine = (line2: string): string | undefined => {
  if (line2.trim() === "") return undefined
  return line2
}

const toGooglePayAddress = (address: CardholderAddress): GooglePayAddress => ({
  name: address.name,
  address1: address.line1,
  address2: secondAddressLine(address.line2),
  locality: address.city,
  administrativeArea: address.region,
  postalCode: address.postalCode,
  countryCode: address.countryCode,
  phoneNumber: address.phoneNumber,
})

const appleWallet = (sdk: MeaWalletSdk): DeviceWallet => ({
  /** Apple turns down a card number ending once a pass for it is on the phone or the
   *  paired watch. */
  eligibility: async (card) => {
    const canAddPasses = await sdk.applePay.canAddPaymentPass()
    if (!canAddPasses) return WalletEligibility.Unavailable
    const canAddThisCard =
      await sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix(card.lastFour)
    return canAddThisCard ? WalletEligibility.Eligible : WalletEligibility.AlreadyHeld
  },
  add: async (_card, data, isAskerInFront) => {
    const tokenization = await sdk.applePay.initializeOemTokenization(
      sdk.cardWithSecret(data.processorCardId, data.cardSecret),
    )
    /** A card switched, or a screen left, while Apple prepared the pass opens no sheet
     *  over whatever is in front now. */
    if (!isAskerInFront()) return WalletAddResult.Stale
    try {
      /** Whatever activation state the pass comes back in, Apple Pay now holds it. */
      await sdk.applePay.showAddPaymentPassView(tokenization)
      return WalletAddResult.Added
    } catch (err) {
      if (isAppleSheetDismissed(err)) return WalletAddResult.Cancelled
      throw err
    }
  },
})

const googleWallet = (sdk: MeaWalletSdk): DeviceWallet => ({
  eligibility: async (card) => {
    const isAvailable = await sdk.googlePay.isWalletAvailable()
    if (!isAvailable) return WalletEligibility.Unavailable
    const tokens = await sdk.googlePay.checkWalletForCardSuffix(card.lastFour)
    const tokenStates = tokens.map(({ tokenState }) => tokenState)
    const isCardHeld = tokenStates.some((state) =>
      GOOGLE_HELD_TOKEN_STATES.includes(state),
    )
    if (isCardHeld) return WalletEligibility.AlreadyHeld
    const isTokenPending = tokenStates.includes(GOOGLE_PENDING_TOKEN_STATE)
    if (isTokenPending) return WalletEligibility.Pending
    return WalletEligibility.Eligible
  },
  add: async (_card, data, isAskerInFront) => {
    /** A card switched, or a screen left, while the data loaded opens no sheet over
     *  whatever is in front now. */
    if (!isAskerInFront()) return WalletAddResult.Stale
    /** Rain may have no address for the cardholder, and then the wallet gets none. */
    const address = data.address ? toGooglePayAddress(data.address) : undefined
    try {
      await sdk.googlePay.push(
        sdk.cardWithSecret(data.processorCardId, data.cardSecret),
        data.displayName,
        address,
      )
      return WalletAddResult.Added
    } catch (err) {
      if (isGoogleSheetDismissed(err)) return WalletAddResult.Cancelled
      throw err
    }
  },
})

export const deviceWalletFor = (sdk: MeaWalletSdk): DeviceWallet =>
  Platform.OS === "ios" ? appleWallet(sdk) : googleWallet(sdk)
