import { Platform } from "react-native"

import {
  WalletAddResult,
  WalletEligibility,
  type CardProvisioningData,
} from "@app/screens/card-screen/types"
import type { MeaWalletSdk } from "@app/screens/card-screen/utils/meawallet-sdk"
import {
  addCardToWallet,
  checkWalletEligibility,
  confirmCardInWallet,
} from "@app/screens/card-screen/utils/wallet-provisioning"

const mockRecordAppError = jest.fn()
jest.mock("@app/utils/error-reporting", () => ({
  ...jest.requireActual("@app/utils/error-reporting"),
  recordAppError: (error: Error) => mockRecordAppError(error),
}))

const mockFetchProvisioningData = jest.fn()
const fetchProvisioningData = (cardId: string) => mockFetchProvisioningData(cardId)

/** blink-card's record of the card in the wallet. */
const mockConfirm = jest.fn()
const confirm = (cardId: string) => mockConfirm(cardId)

/** An add asked for by a screen, which says whether it is still in front with the card. */
const askedBy = (isAskerInFront: () => boolean) => ({
  fetchData: fetchProvisioningData,
  confirm,
  isAskerInFront,
})
const askedInFront = askedBy(() => true)

const mockGetMeaWalletSdk = jest.fn()
jest.mock("@app/screens/card-screen/utils/meawallet-sdk", () => ({
  getMeaWalletSdk: () => mockGetMeaWalletSdk(),
}))

const card = { cardId: "card-1", lastFour: "4242" }
const otherCard = { cardId: "card-2", lastFour: "1111" }

const provisioning: CardProvisioningData = {
  processorCardId: "processor-1",
  cardSecret: "secret-1",
  displayName: "Blink Visa •• 4242",
  address: {
    name: "Satoshi Nakamoto",
    line1: "1 Main St",
    line2: "",
    city: "San Salvador",
    region: "SS",
    postalCode: "1101",
    countryCode: "SV",
    phoneNumber: "+50370000000",
  },
}

/** An SDK whose Apple Pay takes the card, the platform the tests run as. */
const fakeSdk = () => {
  const sdk = {
    applePay: {
      canAddPaymentPass: jest.fn().mockResolvedValue(true),
      canAddPaymentPassWithPrimaryAccountNumberSuffix: jest.fn().mockResolvedValue(true),
      initializeOemTokenization: jest
        .fn()
        .mockResolvedValue({ tokenizationReceipt: "r" }),
      showAddPaymentPassView: jest.fn().mockResolvedValue("ACTIVATED"),
    },
    googlePay: {
      isWalletAvailable: jest.fn(),
      checkWalletForCardSuffix: jest.fn(),
      push: jest.fn(),
    },
    cardWithSecret: jest.fn().mockReturnValue({ type: "SECRET" }),
  }
  return sdk satisfies MeaWalletSdk
}

/** A card provisioning request the test answers by hand, to keep an add running. */
const deferredProvisioning = () => {
  let resolve: (data: CardProvisioningData) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<CardProvisioningData>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

describe("checkWalletEligibility", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("never asks the backend, only the wallet on the device", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())

    await checkWalletEligibility(card)

    expect(mockFetchProvisioningData).not.toHaveBeenCalled()
  })

  it("is unavailable when the build carries no device wallet SDK", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(null)

    await expect(checkWalletEligibility(card)).resolves.toBe(
      WalletEligibility.Unavailable,
    )
  })

  it("passes on what the device wallet answers", async () => {
    const sdk = fakeSdk()
    sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockResolvedValue(false)
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(checkWalletEligibility(card)).resolves.toBe(
      WalletEligibility.AlreadyHeld,
    )
  })

  it("fails when the wallet cannot be asked, rather than calling it unavailable", async () => {
    const sdk = fakeSdk()
    sdk.applePay.canAddPaymentPass.mockRejectedValue(new Error("wallet unreachable"))
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(checkWalletEligibility(card)).rejects.toThrow("wallet unreachable")
  })
})

describe("addCardToWallet", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFetchProvisioningData.mockResolvedValue(provisioning)
    mockConfirm.mockResolvedValue(undefined)
  })

  it("records the card with blink-card once the wallet takes it", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())

    await expect(addCardToWallet(card, askedInFront)).resolves.toBe(WalletAddResult.Added)
    expect(mockConfirm).toHaveBeenCalledWith("card-1")
  })

  it("records nothing when the user dismisses the wallet's sheet", async () => {
    const sdk = fakeSdk()
    sdk.applePay.showAddPaymentPassView.mockRejectedValue(
      Object.assign(new Error("dismissed"), {
        code: "1",
        domain: "PKAddPaymentPassErrorDomain",
      }),
    )
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it("leaves the add unconfirmed, not failed, when blink-card does not record it", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    mockConfirm.mockRejectedValue(new Error("blink-card unreachable"))

    await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
      WalletAddResult.Unconfirmed,
    )
    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("blink-card unreachable"))
  })

  it("adds the card with the data the backend provisions for it", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(addCardToWallet(card, askedInFront)).resolves.toBe(WalletAddResult.Added)
    expect(mockFetchProvisioningData).toHaveBeenCalledWith("card-1")
    expect(sdk.cardWithSecret).toHaveBeenCalledWith("processor-1", "secret-1")
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("fails and reports when the build carries no device wallet SDK", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(null)

    await expect(addCardToWallet(card, askedInFront)).rejects.toThrow(
      "This build carries no device wallet SDK",
    )
    expect(mockFetchProvisioningData).not.toHaveBeenCalled()
    expect(mockRecordAppError).toHaveBeenCalledWith(
      new Error("This build carries no device wallet SDK"),
    )
  })

  it("fails and reports when the backend cannot provision the card", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    mockFetchProvisioningData.mockRejectedValue(new Error("provisioning unavailable"))

    await expect(addCardToWallet(card, askedInFront)).rejects.toThrow(
      "provisioning unavailable",
    )
    expect(mockRecordAppError).toHaveBeenCalledTimes(1)
  })

  describe("one wallet add at a time", () => {
    beforeEach(() => {
      mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    })

    it("pushes and records once for every screen that joins the same card", async () => {
      const pending = deferredProvisioning()
      mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

      const first = addCardToWallet(card, askedInFront)
      const second = addCardToWallet(card, askedInFront)
      pending.resolve(provisioning)

      await expect(Promise.all([first, second])).resolves.toEqual([
        WalletAddResult.Added,
        WalletAddResult.Added,
      ])
      expect(mockFetchProvisioningData).toHaveBeenCalledTimes(1)
      expect(mockConfirm).toHaveBeenCalledTimes(1)
    })

    it("joins the add already running for the same card", async () => {
      const pending = deferredProvisioning()
      mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

      const first = addCardToWallet(card, askedInFront)
      const second = addCardToWallet(card, askedInFront)
      expect(second).toBe(first)

      pending.reject(new Error("provisioning unavailable"))
      await expect(first).rejects.toThrow("provisioning unavailable")
      expect(mockRecordAppError).toHaveBeenCalledTimes(1)
    })

    it("turns an add for another card away as busy while one is running", async () => {
      const pending = deferredProvisioning()
      mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

      const first = addCardToWallet(card, askedInFront)
      await expect(addCardToWallet(otherCard, askedInFront)).resolves.toBe(
        WalletAddResult.Busy,
      )

      pending.resolve(provisioning)
      await expect(first).resolves.toBe(WalletAddResult.Added)
    })

    it("starts a new add once the previous one settles", async () => {
      const first = addCardToWallet(card, askedInFront)
      await expect(first).resolves.toBe(WalletAddResult.Added)

      const second = addCardToWallet(otherCard, askedInFront)

      expect(second).not.toBe(first)
      await expect(second).resolves.toBe(WalletAddResult.Added)
    })

    it("starts a new add once the previous one fails", async () => {
      mockFetchProvisioningData.mockRejectedValueOnce(
        new Error("provisioning unavailable"),
      )
      const first = addCardToWallet(card, askedInFront)
      await expect(first).rejects.toThrow()

      await expect(addCardToWallet(otherCard, askedInFront)).resolves.toBe(
        WalletAddResult.Added,
      )
    })
  })
})

/** A sheet that closes or fails without the card can leave a token behind, so the
 *  wallet is asked once more inside the add, and every screen that joined it gets the
 *  one answer. */
describe("addCardToWallet once the wallet's sheet closes without the card", () => {
  const appleDismissal = () =>
    Object.assign(new Error("dismissed"), {
      code: "1",
      domain: "PKAddPaymentPassErrorDomain",
    })
  const walletFailure = () => new Error("the wallet failed")

  let sdk: ReturnType<typeof fakeSdk>
  beforeEach(() => {
    jest.clearAllMocks()
    sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    mockFetchProvisioningData.mockResolvedValue(provisioning)
    mockConfirm.mockResolvedValue(undefined)
  })

  describe("closed by the member", () => {
    beforeEach(() => {
      sdk.applePay.showAddPaymentPassView.mockRejectedValue(appleDismissal())
    })

    it("asks the wallet again and is cancelled when nothing was left behind", async () => {
      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Cancelled,
      )
      expect(
        sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
      ).toHaveBeenCalledWith("4242")
      expect(mockConfirm).not.toHaveBeenCalled()
    })

    it("is pending, and records nothing, when the wallet cannot say", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockRejectedValue(
        new Error("wallet unreachable"),
      )

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Pending,
      )
      expect(mockConfirm).not.toHaveBeenCalled()
    })

    it("records a card that landed anyway", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockResolvedValue(
        false,
      )

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Added,
      )
      expect(mockConfirm).toHaveBeenCalledTimes(1)
      expect(mockConfirm).toHaveBeenCalledWith("card-1")
    })

    it("leaves a card that landed anyway unconfirmed when blink-card does not record it", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockResolvedValue(
        false,
      )
      mockConfirm.mockRejectedValue(new Error("blink-card unreachable"))

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Unconfirmed,
      )
    })

    it("is cancelled when the wallet now takes no cards", async () => {
      sdk.applePay.canAddPaymentPass.mockResolvedValue(false)

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Cancelled,
      )
    })

    it("asks the wallet once for every screen that joined, which all get its answer", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockRejectedValue(
        new Error("wallet unreachable"),
      )
      const pending = deferredProvisioning()
      mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

      const first = addCardToWallet(card, askedInFront)
      const second = addCardToWallet(card, askedInFront)
      pending.resolve(provisioning)

      await expect(Promise.all([first, second])).resolves.toEqual([
        WalletAddResult.Pending,
        WalletAddResult.Pending,
      ])
      expect(
        sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
      ).toHaveBeenCalledTimes(1)
      expect(sdk.applePay.showAddPaymentPassView).toHaveBeenCalledTimes(1)
    })
  })

  describe("failed by the wallet", () => {
    beforeEach(() => {
      sdk.applePay.showAddPaymentPassView.mockRejectedValue(walletFailure())
    })

    it("fails and reports once when nothing was left behind", async () => {
      await expect(addCardToWallet(card, askedInFront)).rejects.toThrow(
        "the wallet failed",
      )
      expect(mockRecordAppError).toHaveBeenCalledTimes(1)
      expect(mockConfirm).not.toHaveBeenCalled()
    })

    it("is pending, and reports the failure once, when the wallet cannot say", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockRejectedValue(
        new Error("wallet unreachable"),
      )

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Pending,
      )
      expect(mockRecordAppError).toHaveBeenCalledTimes(1)
      expect(mockRecordAppError).toHaveBeenCalledWith(new Error("the wallet failed"))
    })

    it("records a card that landed anyway", async () => {
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix.mockResolvedValue(
        false,
      )

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Added,
      )
      expect(mockConfirm).toHaveBeenCalledTimes(1)
    })
  })

  it("does not ask the wallet again after an add that opened no sheet", async () => {
    await expect(
      addCardToWallet(
        card,
        askedBy(() => false),
      ),
    ).resolves.toBe(WalletAddResult.Stale)
    expect(
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
    ).not.toHaveBeenCalled()
  })

  it("does not ask the wallet again when blink-card sends no wallet data", async () => {
    mockFetchProvisioningData.mockRejectedValue(new Error("provisioning unavailable"))

    await expect(addCardToWallet(card, askedInFront)).rejects.toThrow(
      "provisioning unavailable",
    )
    expect(
      sdk.applePay.canAddPaymentPassWithPrimaryAccountNumberSuffix,
    ).not.toHaveBeenCalled()
  })

  describe("on Google Wallet", () => {
    const originalOs = Platform.OS
    beforeEach(() => {
      Object.defineProperty(Platform, "OS", { get: () => "android", configurable: true })
      sdk.googlePay.isWalletAvailable.mockResolvedValue(true)
    })
    afterEach(() => {
      Object.defineProperty(Platform, "OS", { get: () => originalOs, configurable: true })
    })

    it("is pending when the member leaves Google's check with a token still provisioning", async () => {
      sdk.googlePay.push.mockRejectedValue(
        Object.assign(new Error("closed"), { code: "OPERATION_CANCELLED_BY_USER" }),
      )
      sdk.googlePay.checkWalletForCardSuffix.mockResolvedValue([
        { tokenState: "TOKEN_STATE_PENDING" },
      ])

      await expect(addCardToWallet(card, askedInFront)).resolves.toBe(
        WalletAddResult.Pending,
      )
      expect(sdk.googlePay.push).toHaveBeenCalledTimes(1)
      expect(mockConfirm).not.toHaveBeenCalled()
    })
  })
})

describe("addCardToWallet once the screen that asked is no longer in front", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFetchProvisioningData.mockResolvedValue(provisioning)
    mockConfirm.mockResolvedValue(undefined)
  })

  it("opens no wallet sheet and records nothing", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    const pending = deferredProvisioning()
    mockFetchProvisioningData.mockReturnValueOnce(pending.promise)
    let isInFront = true

    const add = addCardToWallet(
      card,
      askedBy(() => isInFront),
    )
    isInFront = false
    pending.resolve(provisioning)

    await expect(add).resolves.toBe(WalletAddResult.Stale)
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it("still opens the sheet for another screen that joined and is in front", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    const pending = deferredProvisioning()
    mockFetchProvisioningData.mockReturnValueOnce(pending.promise)
    let isFirstInFront = true

    const first = addCardToWallet(
      card,
      askedBy(() => isFirstInFront),
    )
    const second = addCardToWallet(card, askedInFront)
    isFirstInFront = false
    pending.resolve(provisioning)

    await expect(Promise.all([first, second])).resolves.toEqual([
      WalletAddResult.Added,
      WalletAddResult.Added,
    ])
    expect(sdk.applePay.showAddPaymentPassView).toHaveBeenCalledTimes(1)
    expect(mockConfirm).toHaveBeenCalledTimes(1)
  })

  it("is not kept coming by a record that joined it", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    const pending = deferredProvisioning()
    mockFetchProvisioningData.mockReturnValueOnce(pending.promise)
    let isInFront = true

    const add = addCardToWallet(
      card,
      askedBy(() => isInFront),
    )
    const record = confirmCardInWallet(card, confirm)
    isInFront = false
    pending.resolve(provisioning)

    await expect(Promise.all([add, record])).resolves.toEqual([
      WalletAddResult.Stale,
      WalletAddResult.Stale,
    ])
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
    expect(mockConfirm).not.toHaveBeenCalled()
  })
})

describe("confirmCardInWallet", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockFetchProvisioningData.mockResolvedValue(provisioning)
    mockConfirm.mockResolvedValue(undefined)
  })

  it("records a card the wallet holds without pushing it to the wallet again", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(confirmCardInWallet(card, confirm)).resolves.toBe(WalletAddResult.Added)
    expect(mockConfirm).toHaveBeenCalledWith("card-1")
    expect(mockFetchProvisioningData).not.toHaveBeenCalled()
    expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
  })

  it("stays unconfirmed when the record fails again", async () => {
    mockConfirm.mockRejectedValue(new Error("blink-card unreachable"))

    await expect(confirmCardInWallet(card, confirm)).resolves.toBe(
      WalletAddResult.Unconfirmed,
    )
  })

  it("joins an add running for the same card instead of recording twice", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    const pending = deferredProvisioning()
    mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

    const add = addCardToWallet(card, askedInFront)
    const record = confirmCardInWallet(card, confirm)
    pending.resolve(provisioning)

    await expect(record).resolves.toBe(WalletAddResult.Added)
    await expect(add).resolves.toBe(WalletAddResult.Added)
    expect(mockConfirm).toHaveBeenCalledTimes(1)
  })

  it("is turned away as busy while another card is being added", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    const pending = deferredProvisioning()
    mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

    const add = addCardToWallet(otherCard, askedInFront)

    await expect(confirmCardInWallet(card, confirm)).resolves.toBe(WalletAddResult.Busy)
    pending.resolve(provisioning)
    await add
  })
})
