import React, { PropsWithChildren } from "react"
import { act, renderHook } from "@testing-library/react-native"

import { useAddToWallet } from "@app/screens/card-screen/hooks/use-add-to-wallet"
import {
  WalletAddResult,
  type CardProvisioningData,
} from "@app/screens/card-screen/types"
import type { MeaWalletSdk } from "@app/screens/card-screen/utils/meawallet-sdk"

/** Each screen reads its own focus, as react-navigation gives each screen its own. */
const mockNavigationContext = React.createContext<{ isFocused: () => boolean }>({
  isFocused: () => true,
})
jest.mock("@react-navigation/native", () => ({
  useNavigation: () => jest.requireActual("react").useContext(mockNavigationContext),
}))

jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useApolloClient: () => ({}),
}))

const mockConfirmMutation = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardWalletAddConfirmMutation: () => [mockConfirmMutation],
}))

const provisioning: CardProvisioningData = {
  processorCardId: "processor-1",
  cardSecret: "secret-1",
  displayName: "Blink Visa •• 4242",
}
const mockFetchCardProvisioningData = jest.fn()
jest.mock("@app/screens/card-screen/utils/card-provisioning-data", () => ({
  fetchCardProvisioningData: () => mockFetchCardProvisioningData(),
}))

const mockGetMeaWalletSdk = jest.fn()
jest.mock("@app/screens/card-screen/utils/meawallet-sdk", () => ({
  getMeaWalletSdk: () => mockGetMeaWalletSdk(),
}))

jest.mock("@app/utils/error-reporting", () => ({
  ...jest.requireActual("@app/utils/error-reporting"),
  recordAppError: jest.fn(),
}))

jest.mock("@app/utils/toast", () => ({ toastShow: jest.fn() }))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({ LL: { errors: { unexpectedError: () => "Unexpected" } } }),
}))

/** Apple Pay on an iPhone that takes the card until a pass for it is there. */
const fakeAppleSdk = () => {
  let isPassOnPhone = false
  const sdk = {
    applePay: {
      canAddPaymentPass: jest.fn().mockResolvedValue(true),
      canAddPaymentPassWithPrimaryAccountNumberSuffix: jest.fn(
        async () => !isPassOnPhone,
      ),
      initializeOemTokenization: jest
        .fn()
        .mockResolvedValue({ tokenizationReceipt: "r" }),
      showAddPaymentPassView: jest.fn(async () => {
        isPassOnPhone = true
        return "ACTIVATED"
      }),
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

const recorded = {
  data: { cardWalletAddConfirm: { id: "card-1", walletAddedAt: "2026-11-30" } },
}

const screenWith = (isFocused: boolean) => {
  const Screen = ({ children }: PropsWithChildren) => (
    <mockNavigationContext.Provider value={{ isFocused: () => isFocused }}>
      {children}
    </mockNavigationContext.Provider>
  )
  return Screen
}

/** A screen whose focus the test moves while an add is under way. */
const movableScreen = (focus: { isFocused: boolean }) => {
  const Screen = ({ children }: PropsWithChildren) => (
    <mockNavigationContext.Provider value={{ isFocused: () => focus.isFocused }}>
      {children}
    </mockNavigationContext.Provider>
  )
  return Screen
}

/** blink-card's wallet data for the card, answered by hand to keep an add under way. */
const deferredProvisioning = () => {
  let resolve: (data: CardProvisioningData) => void = () => undefined
  const promise = new Promise<CardProvisioningData>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const mountScreen = async (cardId: string, isFocused = true) => {
  const hook = renderHook(() => useAddToWallet(cardId, "4242"), {
    wrapper: screenWith(isFocused),
  })
  await act(async () => {})
  return hook
}

describe("useAddToWallet with the wallet and blink-card behind it", () => {
  let sdk: ReturnType<typeof fakeAppleSdk>

  beforeEach(() => {
    jest.clearAllMocks()
    sdk = fakeAppleSdk()
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    mockFetchCardProvisioningData.mockResolvedValue(provisioning)
  })

  it("records an add whose record failed once the app starts again, without a second add", async () => {
    mockConfirmMutation
      .mockRejectedValueOnce(new Error("blink-card timed out"))
      .mockResolvedValueOnce(recorded)

    const before = await mountScreen("card-recovered")
    let answer: WalletAddResult | undefined
    await act(async () => {
      answer = await before.result.current.addToWallet()
    })
    expect(answer).toBe(WalletAddResult.Unconfirmed)
    before.unmount()

    const after = await mountScreen("card-recovered")

    expect(mockConfirmMutation).toHaveBeenCalledTimes(2)
    expect(sdk.applePay.showAddPaymentPassView).toHaveBeenCalledTimes(1)
    expect(mockFetchCardProvisioningData).toHaveBeenCalledTimes(1)
    expect(after.result.current.canAddToWallet).toBe(false)
    expect(after.result.current.isWalletUnavailable).toBe(false)
  })

  it("adds and records once for two screens, and moves on only the one in front", async () => {
    mockConfirmMutation.mockResolvedValue(recorded)
    const inFront = await mountScreen("card-shared", true)
    const underneath = await mountScreen("card-shared", false)

    let answers: (WalletAddResult | undefined)[] = []
    await act(async () => {
      answers = await Promise.all([
        inFront.result.current.addToWallet(),
        underneath.result.current.addToWallet(),
      ])
    })

    expect(sdk.applePay.showAddPaymentPassView).toHaveBeenCalledTimes(1)
    expect(mockConfirmMutation).toHaveBeenCalledTimes(1)
    expect(answers).toEqual([WalletAddResult.Added, WalletAddResult.Stale])
  })

  describe("a screen that moves on while blink-card sends the card's wallet data", () => {
    const pressAddAndHoldData = async () => {
      const data = deferredProvisioning()
      mockFetchCardProvisioningData.mockReturnValueOnce(data.promise)
      const focus = { isFocused: true }
      const hook = renderHook(({ id }: { id: string }) => useAddToWallet(id, "4242"), {
        initialProps: { id: "card-moved-on" },
        wrapper: movableScreen(focus),
      })
      await act(async () => {})
      let press: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
      await act(async () => {
        press = hook.result.current.addToWallet()
      })
      const sendData = async () => {
        let answer: WalletAddResult | undefined
        await act(async () => {
          data.resolve(provisioning)
          answer = await press
        })
        return answer
      }
      return { ...hook, focus, sendData }
    }

    const expectNoSheetAndNoRecord = () => {
      expect(mockFetchCardProvisioningData).toHaveBeenCalledTimes(1)
      expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
      expect(mockConfirmMutation).not.toHaveBeenCalled()
    }

    it("opens no wallet sheet once the screen is left", async () => {
      const { focus, sendData } = await pressAddAndHoldData()
      focus.isFocused = false

      const answer = await sendData()

      expect(answer).toBe(WalletAddResult.Stale)
      expectNoSheetAndNoRecord()
    })

    it("opens no wallet sheet once the screen is gone", async () => {
      const { unmount, sendData } = await pressAddAndHoldData()
      unmount()

      await sendData()

      expectNoSheetAndNoRecord()
    })

    it("opens no wallet sheet once another card is switched in", async () => {
      const { rerender, result, sendData } = await pressAddAndHoldData()
      rerender({ id: "card-switched-in" })
      await act(async () => {})

      await sendData()

      expectNoSheetAndNoRecord()
      expect(result.current.canAddToWallet).toBe(true)
    })
  })
})
