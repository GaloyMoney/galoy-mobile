import { it } from "@jest/globals"
import { Platform } from "react-native"

import {
  WalletAddResult,
  WalletEligibility,
  type CardholderAddress,
  type CardProvisioningData,
} from "@app/screens/card-screen/types"
import { deviceWalletFor } from "@app/screens/card-screen/utils/device-wallets"
import type { MeaWalletSdk } from "@app/screens/card-screen/utils/meawallet-sdk"

const card = { cardId: "card-1", lastFour: "4242" }
/** The screen that asked for the add, still in front with the card. */
const inFront = () => true
/** The screen that asked for the add, no longer in front with the card. */
const leftBehind = () => false
const cardData = { type: "SECRET" }
const tokenization = { tokenizationReceipt: "receipt-1" }

const cardholderAddress: CardholderAddress = {
  name: "Satoshi Nakamoto",
  line1: "1 Main St",
  line2: "Apt 2",
  city: "San Salvador",
  region: "SS",
  postalCode: "1101",
  countryCode: "SV",
  phoneNumber: "+50370000000",
}

const provisioning: CardProvisioningData = {
  processorCardId: "processor-1",
  cardSecret: "secret-1",
  displayName: "Blink Visa •• 4242",
  address: cardholderAddress,
}

const fakeSdk = () => {
  const sdk = {
    applePay: {
      canAddPaymentPass: jest.fn().mockResolvedValue(true),
      canAddPaymentPassWithPrimaryAccountNumberSuffix: jest.fn().mockResolvedValue(true),
      initializeOemTokenization: jest.fn().mockResolvedValue(tokenization),
      showAddPaymentPassView: jest.fn().mockResolvedValue("ACTIVATED"),
    },
    googlePay: {
      isWalletAvailable: jest.fn().mockResolvedValue(true),
      checkWalletForCardSuffix: jest.fn().mockResolvedValue([]),
      push: jest.fn().mockResolvedValue({ tokenId: "token-1" }),
    },
    cardWithSecret: jest.fn().mockReturnValue(cardData),
  }
  return sdk satisfies MeaWalletSdk
}

/** A rejection as React Native hands the SDK's NSError to JS: its code as `code`, its
 *  domain as `domain`, and the SDK's description of it as the message. */
const appleError = (
  domain: string,
  code: string,
  message = `Error Domain=${domain} Code=${code} "(null)"`,
) => Object.assign(new Error(message), { code, domain })

/** A rejection as the SDK forwards it from Google Pay: its error name as `code`, and the
 *  native error, wallet code included, as `userInfo`. */
const googleError = (code: string, message: string) =>
  Object.assign(new Error(message), {
    code,
    userInfo: { name: code, walletApiErrorCode: 0 },
  })

const originalOs = Platform.OS
const runOn = (os: typeof Platform.OS) => {
  Object.defineProperty(Platform, "OS", { get: () => os, configurable: true })
}

afterEach(() => {
  runOn(originalOs)
})

describe("deviceWalletFor on iOS", () => {
  beforeEach(() => {
    runOn("ios")
  })

  it("asks Apple Pay and never Google Pay", async () => {
    const sdk = fakeSdk()

    await deviceWalletFor(sdk).eligibility(card)

    expect(sdk.applePay.canAddPaymentPass).toHaveBeenCalled()
    expect(sdk.googlePay.isWalletAvailable).not.toHaveBeenCalled()
  })

  it("is unavailable where the device cannot add payment passes", async () => {
    const sdk = fakeSdk()
    sdk.applePay.canAddPaymentPass.mockResolvedValue(false)

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Unavailable,
    )
    expect(
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
    ).not.toHaveBeenCalled()
  })

  it("is eligible when Apple Pay can take that card", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Eligible,
    )
    expect(
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
    ).toHaveBeenCalledWith("4242")
  })

  it("tells a card Apple Pay already holds apart from a phone without Apple Pay", async () => {
    const sdk = fakeSdk()
    sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockResolvedValue(false)

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.AlreadyHeld,
    )
  })

  it("adds the card through Apple's sheet as Rain's processor knows it", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Added,
    )
    expect(sdk.cardWithSecret).toHaveBeenCalledWith("processor-1", "secret-1")
    expect(sdk.applePay.initializeOemTokenization).toHaveBeenCalledWith(cardData)
    expect(sdk.applePay.showAddPaymentPassView).toHaveBeenCalledWith(tokenization)
  })

  it("opens no sheet once the screen that asked has moved on while Apple prepared the pass", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).add(card, provisioning, leftBehind)).resolves.toBe(
      WalletAddResult.Stale,
    )
    expect(sdk.applePay.initializeOemTokenization).toHaveBeenCalledTimes(1)
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
  })

  it("asks whether the screen is in front only once Apple's pass is prepared", async () => {
    const sdk = fakeSdk()
    let isInFront = true
    sdk.applePay.initializeOemTokenization.mockImplementation(async () => {
      isInFront = false
      return tokenization
    })

    await expect(
      deviceWalletFor(sdk).add(card, provisioning, () => isInFront),
    ).resolves.toBe(WalletAddResult.Stale)
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
  })

  /** A pass that still has to activate is in Apple Pay all the same. */
  it("counts a pass that still has to activate as added", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockResolvedValue("REQUIRES_ACTIVATION")

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Added,
    )
  })

  it("answers cancelled when the user dismisses Apple's sheet", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(
      appleError("PKAddPaymentPassErrorDomain", "1"),
    )

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
  })

  it("answers cancelled when the system dismisses Apple's sheet", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(
      appleError("PKAddPaymentPassErrorDomain", "2"),
    )

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
  })

  /** The SDK words the message, and a rewording must not turn every cancel into an error. */
  it("answers cancelled from the domain whatever the message says", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(
      appleError(
        "PKAddPaymentPassErrorDomain",
        "1",
        "The operation couldn't be completed.",
      ),
    )

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
  })

  it("fails on another domain's error whose message names Apple's", async () => {
    const sdk = fakeSdk()
    const wrapped = appleError(
      "com.meawallet.mpp",
      "1",
      "Error Domain=PKAddPaymentPassErrorDomain Code=1 wrapped by the SDK",
    )
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(wrapped)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      wrapped,
    )
  })

  it("fails on Apple's unsupported error rather than calling it a cancel", async () => {
    const sdk = fakeSdk()
    const unsupported = appleError("PKAddPaymentPassErrorDomain", "0")
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(unsupported)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      unsupported,
    )
  })

  /** The SDK has codes of its own, and code 1 there is not a cancel. */
  it("fails on an SDK error that shares a cancel code", async () => {
    const sdk = fakeSdk()
    const sdkError = appleError("com.meawallet.mpp", "1")
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(sdkError)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      sdkError,
    )
  })

  it("fails on an error that carries no code", async () => {
    const sdk = fakeSdk()
    const noCode = new Error("Error Domain=PKAddPaymentPassErrorDomain Code=1")
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(noCode)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      noCode,
    )
  })

  it("fails on a rejection that is not an error", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockRejectedValue("dismissed")

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      "dismissed",
    )
  })

  it("never shows the sheet when the card cannot be prepared for Apple Pay", async () => {
    const sdk = fakeSdk()
    const refused = new Error("card secret refused")
    sdk.applePay.initializeOemTokenization.mockRejectedValue(refused)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      refused,
    )
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
  })
})

describe("deviceWalletFor on Android", () => {
  beforeEach(() => {
    runOn("android")
  })

  it("asks Google Pay and never Apple Pay", async () => {
    const sdk = fakeSdk()

    await deviceWalletFor(sdk).eligibility(card)

    expect(sdk.googlePay.isWalletAvailable).toHaveBeenCalled()
    expect(sdk.applePay.canAddPaymentPass).not.toHaveBeenCalled()
  })

  it("is unavailable where Google Wallet is not available", async () => {
    const sdk = fakeSdk()
    sdk.googlePay.isWalletAvailable.mockResolvedValue(false)

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Unavailable,
    )
    expect(sdk.googlePay.checkWalletForCardSuffix).not.toHaveBeenCalled()
  })

  it("is eligible when Google Wallet holds no token for it", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Eligible,
    )
    expect(sdk.googlePay.checkWalletForCardSuffix).toHaveBeenCalledWith("4242")
  })

  it.each(["TOKEN_STATE_ACTIVE", "TOKEN_STATE_SUSPENDED"])(
    "knows Google Wallet already holds a card in %s",
    async (tokenState) => {
      const sdk = fakeSdk()
      sdk.googlePay.checkWalletForCardSuffix.mockResolvedValue([{ tokenState }])

      await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
        WalletEligibility.AlreadyHeld,
      )
    },
  )

  it("tells a token Google Wallet is still provisioning apart from a held card", async () => {
    const sdk = fakeSdk()
    sdk.googlePay.checkWalletForCardSuffix.mockResolvedValue([
      { tokenState: "TOKEN_STATE_PENDING" },
    ])

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Pending,
    )
  })

  /** A user who left Google's identity check before finishing must be able to try again. */
  it.each([
    "TOKEN_STATE_NEEDS_IDENTITY_VERIFICATION",
    "TOKEN_STATE_UNTOKENIZED",
    "TOKEN_STATE_NOT_FOUND",
  ])("offers the card again while its only token is in %s", async (tokenState) => {
    const sdk = fakeSdk()
    sdk.googlePay.checkWalletForCardSuffix.mockResolvedValue([{ tokenState }])

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.Eligible,
    )
  })

  it("knows the card is held when any of its tokens holds it", async () => {
    const sdk = fakeSdk()
    sdk.googlePay.checkWalletForCardSuffix.mockResolvedValue([
      { tokenState: "TOKEN_STATE_PENDING" },
      { tokenState: "TOKEN_STATE_NEEDS_IDENTITY_VERIFICATION" },
      { tokenState: "TOKEN_STATE_ACTIVE" },
    ])

    await expect(deviceWalletFor(sdk).eligibility(card)).resolves.toBe(
      WalletEligibility.AlreadyHeld,
    )
  })

  it("pushes nothing once the screen that asked has moved on", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).add(card, provisioning, leftBehind)).resolves.toBe(
      WalletAddResult.Stale,
    )
    expect(sdk.googlePay.push).not.toHaveBeenCalled()
  })

  it("pushes the card to Google Pay with its secret, name and address", async () => {
    const sdk = fakeSdk()

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Added,
    )
    expect(sdk.cardWithSecret).toHaveBeenCalledWith("processor-1", "secret-1")
    expect(sdk.googlePay.push).toHaveBeenCalledWith(cardData, "Blink Visa •• 4242", {
      name: "Satoshi Nakamoto",
      address1: "1 Main St",
      address2: "Apt 2",
      locality: "San Salvador",
      administrativeArea: "SS",
      postalCode: "1101",
      countryCode: "SV",
      phoneNumber: "+50370000000",
    })
  })

  it.each(["", "   "])(
    "leaves the second address line out when the cardholder has none (%j)",
    async (line2) => {
      const sdk = fakeSdk()

      await deviceWalletFor(sdk).add(
        card,
        {
          ...provisioning,
          address: { ...cardholderAddress, line2 },
        },
        inFront,
      )

      const [, , address] = sdk.googlePay.push.mock.calls[0]
      expect(address?.address2).toBeUndefined()
      expect(address?.address1).toBe("1 Main St")
    },
  )

  it("pushes the card with no address when Rain has none for the cardholder", async () => {
    const sdk = fakeSdk()

    await deviceWalletFor(sdk).add(card, { ...provisioning, address: undefined }, inFront)

    expect(sdk.googlePay.push).toHaveBeenCalledWith(
      cardData,
      "Blink Visa •• 4242",
      undefined,
    )
  })

  it("leaves the phone out when Rain has none for the cardholder", async () => {
    const sdk = fakeSdk()

    await deviceWalletFor(sdk).add(
      card,
      {
        ...provisioning,
        address: { ...cardholderAddress, phoneNumber: undefined },
      },
      inFront,
    )

    const [, , address] = sdk.googlePay.push.mock.calls[0]
    expect(address?.phoneNumber).toBeUndefined()
    expect(address?.name).toBe("Satoshi Nakamoto")
  })

  it("answers cancelled when the user backs out of Google's sheet", async () => {
    const sdk = fakeSdk()
    sdk.googlePay.push.mockRejectedValue(
      googleError("OPERATION_CANCELLED_BY_USER", "Operation cancelled by user."),
    )

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
  })

  it("fails when Google Pay refuses the card", async () => {
    const sdk = fakeSdk()
    const refused = googleError("GOOGLE_PAY_ERROR", "Failed to push token")
    sdk.googlePay.push.mockRejectedValue(refused)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      refused,
    )
  })

  /** The wrapper's own cancel code, from an intent the system dropped, is not the user
   *  backing out. */
  it("fails on another cancel code the SDK can send", async () => {
    const sdk = fakeSdk()
    const dropped = googleError("PENDING_INTENT_CANCELLED", "PendingIntent was cancelled")
    sdk.googlePay.push.mockRejectedValue(dropped)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      dropped,
    )
  })

  it("fails on an error that carries no code", async () => {
    const sdk = fakeSdk()
    const noCode = new Error("Operation cancelled by user.")
    sdk.googlePay.push.mockRejectedValue(noCode)

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      noCode,
    )
  })

  it("fails on a rejection that is not an error", async () => {
    const sdk = fakeSdk()
    sdk.googlePay.push.mockRejectedValue("OPERATION_CANCELLED_BY_USER")

    await expect(deviceWalletFor(sdk).add(card, provisioning, inFront)).rejects.toBe(
      "OPERATION_CANCELLED_BY_USER",
    )
  })
})
