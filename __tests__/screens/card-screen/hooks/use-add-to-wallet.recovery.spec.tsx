import React, { PropsWithChildren } from "react"
import { Platform } from "react-native"
import { describe } from "@jest/globals"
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

/** A step of the add answered by hand, to keep the add under way. */
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((settle) => {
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

  /** Each wait before the wallet's sheet, held by hand while the screen moves on. */
  const heldSteps = [
    {
      step: "blink-card sends the card's wallet data",
      hold: () => {
        const data = deferred<CardProvisioningData>()
        mockFetchCardProvisioningData.mockReturnValueOnce(data.promise)
        return () => data.resolve(provisioning)
      },
    },
    {
      step: "Apple prepares the pass",
      hold: () => {
        const pass = deferred<{ tokenizationReceipt: string }>()
        sdk.applePay.initializeOemTokenization.mockReturnValueOnce(pass.promise)
        return () => pass.resolve({ tokenizationReceipt: "r" })
      },
    },
  ]

  describe.each(heldSteps)("a screen that moves on while $step", ({ hold }) => {
    const pressAddAndHold = async () => {
      const release = hold()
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
      const finishStep = async () => {
        let answer: WalletAddResult | undefined
        await act(async () => {
          release()
          answer = await press
        })
        return answer
      }
      return { ...hook, focus, finishStep }
    }

    const expectNoSheetAndNoRecord = () => {
      expect(sdk.applePay.showAddPaymentPassView).not.toHaveBeenCalled()
      expect(mockConfirmMutation).not.toHaveBeenCalled()
    }

    it("opens no wallet sheet once the screen is left", async () => {
      const { focus, finishStep } = await pressAddAndHold()
      focus.isFocused = false

      const answer = await finishStep()

      expect(answer).toBe(WalletAddResult.Stale)
      expectNoSheetAndNoRecord()
    })

    it("opens no wallet sheet once the screen is gone", async () => {
      const { unmount, finishStep } = await pressAddAndHold()
      unmount()

      await finishStep()

      expectNoSheetAndNoRecord()
    })

    it("opens no wallet sheet once another card is switched in", async () => {
      const { rerender, result, finishStep } = await pressAddAndHold()
      rerender({ id: "card-switched-in" })
      await act(async () => {})

      await finishStep()

      expectNoSheetAndNoRecord()
      expect(result.current.canAddToWallet).toBe(true)
    })
  })
})

/** Google Wallet on an Android phone, whose sheet the member closes once. */
const fakeGoogleSdk = (tokensOnPhone: () => readonly { tokenState: string }[]) => {
  const sdk = {
    applePay: {
      canAddPaymentPass: jest.fn(),
      canAddPaymentPassWithPrimaryAccountNumberSuffix: jest.fn(),
      initializeOemTokenization: jest.fn(),
      showAddPaymentPassView: jest.fn(),
    },
    googlePay: {
      isWalletAvailable: jest.fn().mockResolvedValue(true),
      checkWalletForCardSuffix: jest.fn(async () => tokensOnPhone()),
      push: jest.fn(),
    },
    cardWithSecret: jest.fn().mockReturnValue({ type: "SECRET" }),
  }
  return sdk satisfies MeaWalletSdk
}

describe("useAddToWallet with Google Wallet behind it", () => {
  const originalOs = Platform.OS
  const runOn = (os: typeof Platform.OS) => {
    Object.defineProperty(Platform, "OS", { get: () => os, configurable: true })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    runOn("android")
    mockFetchCardProvisioningData.mockResolvedValue(provisioning)
    mockConfirmMutation.mockResolvedValue(recorded)
  })

  afterEach(() => {
    jest.useRealTimers()
    runOn(originalOs)
  })

  it("watches the token a closed sheet left behind, and records it once it lands, pushing once", async () => {
    let tokens: { tokenState: string }[] = []
    const sdk = fakeGoogleSdk(() => tokens)
    sdk.googlePay.push.mockImplementation(async () => {
      tokens = [{ tokenState: "TOKEN_STATE_PENDING" }]
      throw Object.assign(new Error("closed"), { code: "OPERATION_CANCELLED_BY_USER" })
    })
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    const screen = await mountScreen("card-google")

    await act(async () => {
      await screen.result.current.addToWallet()
    })
    expect(screen.result.current.canAddToWallet).toBe(false)
    expect(screen.result.current.isWalletSettling).toBe(true)
    await act(async () => {
      await screen.result.current.addToWallet()
    })
    expect(sdk.googlePay.push).toHaveBeenCalledTimes(1)

    tokens = [{ tokenState: "TOKEN_STATE_ACTIVE" }]
    await act(async () => {
      jest.advanceTimersByTime(3000)
    })

    expect(mockConfirmMutation).toHaveBeenCalledTimes(1)
    expect(sdk.googlePay.push).toHaveBeenCalledTimes(1)
    expect(screen.result.current.isWalletSettling).toBe(false)
    expect(screen.result.current.canAddToWallet).toBe(false)
  })

  /** The wallet cannot be asked right after the member closes Google's sheet, nor on
   *  the next look, then the token lands: the card is watched throughout, Skip waits,
   *  and it is recorded once without a second push. */
  it("watches the card through failed checks after a closed sheet, and records it once it lands", async () => {
    let lookups = 0
    let tokens: { tokenState: string }[] = []
    const sdk = fakeGoogleSdk(() => tokens)
    sdk.googlePay.checkWalletForCardSuffix.mockImplementation(async () => {
      lookups += 1
      const isWalletUnreachable = lookups === 2 || lookups === 3
      if (isWalletUnreachable) throw new Error("wallet unreachable")
      return tokens
    })
    sdk.googlePay.push.mockRejectedValue(
      Object.assign(new Error("closed"), { code: "OPERATION_CANCELLED_BY_USER" }),
    )
    mockGetMeaWalletSdk.mockResolvedValue(sdk)
    const screen = await mountScreen("card-google-unreachable")

    let answer: WalletAddResult | undefined
    await act(async () => {
      answer = await screen.result.current.addToWallet()
    })
    expect(answer).toBe(WalletAddResult.Pending)
    expect(screen.result.current.isWalletSettling).toBe(true)
    expect(screen.result.current.canAddToWallet).toBe(false)
    await act(async () => {
      await screen.result.current.addToWallet()
    })

    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    expect(screen.result.current.isWalletSettling).toBe(true)
    expect(mockConfirmMutation).not.toHaveBeenCalled()

    tokens = [{ tokenState: "TOKEN_STATE_ACTIVE" }]
    await act(async () => {
      jest.advanceTimersByTime(3000)
    })

    expect(lookups).toBe(4)
    expect(mockConfirmMutation).toHaveBeenCalledTimes(1)
    expect(sdk.googlePay.push).toHaveBeenCalledTimes(1)
    expect(screen.result.current.isWalletSettling).toBe(false)
    expect(screen.result.current.canAddToWallet).toBe(false)
  })
})
