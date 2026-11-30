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

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).resolves.toBe(
      WalletAddResult.Added,
    )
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

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).resolves.toBe(
      WalletAddResult.Cancelled,
    )
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it("leaves the add unconfirmed, not failed, when blink-card does not record it", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(fakeSdk())
    mockConfirm.mockRejectedValue(new Error("blink-card unreachable"))

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).resolves.toBe(
      WalletAddResult.Unconfirmed,
    )
    expect(mockRecordAppError).toHaveBeenCalledWith(new Error("blink-card unreachable"))
  })

  it("adds the card with the data the backend provisions for it", async () => {
    const sdk = fakeSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).resolves.toBe(
      WalletAddResult.Added,
    )
    expect(mockFetchProvisioningData).toHaveBeenCalledWith("card-1")
    expect(sdk.cardWithSecret).toHaveBeenCalledWith("processor-1", "secret-1")
    expect(mockRecordAppError).not.toHaveBeenCalled()
  })

  it("fails and reports when the build carries no device wallet SDK", async () => {
    mockGetMeaWalletSdk.mockResolvedValue(null)

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).rejects.toThrow(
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

    await expect(addCardToWallet(card, fetchProvisioningData, confirm)).rejects.toThrow(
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

      const first = addCardToWallet(card, fetchProvisioningData, confirm)
      const second = addCardToWallet(card, fetchProvisioningData, confirm)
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

      const first = addCardToWallet(card, fetchProvisioningData, confirm)
      const second = addCardToWallet(card, fetchProvisioningData, confirm)
      expect(second).toBe(first)

      pending.reject(new Error("provisioning unavailable"))
      await expect(first).rejects.toThrow("provisioning unavailable")
      expect(mockRecordAppError).toHaveBeenCalledTimes(1)
    })

    it("turns an add for another card away as busy while one is running", async () => {
      const pending = deferredProvisioning()
      mockFetchProvisioningData.mockReturnValueOnce(pending.promise)

      const first = addCardToWallet(card, fetchProvisioningData, confirm)
      await expect(
        addCardToWallet(otherCard, fetchProvisioningData, confirm),
      ).resolves.toBe(WalletAddResult.Busy)

      pending.resolve(provisioning)
      await expect(first).resolves.toBe(WalletAddResult.Added)
    })

    it("starts a new add once the previous one settles", async () => {
      const first = addCardToWallet(card, fetchProvisioningData, confirm)
      await expect(first).resolves.toBe(WalletAddResult.Added)

      const second = addCardToWallet(otherCard, fetchProvisioningData, confirm)

      expect(second).not.toBe(first)
      await expect(second).resolves.toBe(WalletAddResult.Added)
    })

    it("starts a new add once the previous one fails", async () => {
      mockFetchProvisioningData.mockRejectedValueOnce(
        new Error("provisioning unavailable"),
      )
      const first = addCardToWallet(card, fetchProvisioningData, confirm)
      await expect(first).rejects.toThrow()

      await expect(
        addCardToWallet(otherCard, fetchProvisioningData, confirm),
      ).resolves.toBe(WalletAddResult.Added)
    })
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

    const add = addCardToWallet(card, fetchProvisioningData, confirm)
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

    const add = addCardToWallet(otherCard, fetchProvisioningData, confirm)

    await expect(confirmCardInWallet(card, confirm)).resolves.toBe(WalletAddResult.Busy)
    pending.resolve(provisioning)
    await add
  })
})
