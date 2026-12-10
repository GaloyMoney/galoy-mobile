import React from "react"
import { it } from "@jest/globals"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CardActivationStep, CardStatus, CardType } from "@app/graphql/generated"
import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { CardWalletOfferScreen } from "@app/screens/card-screen/activation/wallet-offer-screen"
import { WalletAddResult } from "@app/screens/card-screen/types"

import { ContextForScreen } from "../../helper"

jest.mock("@react-native-community/blur", () => ({
  BlurView: "BlurView",
}))

jest.mock("react-native-linear-gradient", () => ({
  LinearGradient: "LinearGradient",
}))

type CardRow = { id: string; lastFour: string; cardType: CardType; status: CardStatus }
const physicalCard: CardRow = {
  id: "card-physical",
  lastFour: "4242",
  cardType: CardType.Physical,
  status: CardStatus.Active,
}
/** The cards blink-card lists, newest first, read through the app's own card hook;
 *  undefined until the query answers, or when it fails. */
let mockCards: CardRow[] | undefined = [physicalCard]
/** A first read of the cards that failed, with nothing read before it. */
let mockCardReadError: Error | undefined
const cardQueryData = (cards: CardRow[] | undefined) =>
  cards && {
    me: {
      id: "user-1",
      defaultAccount: { id: "acct-1", cards, cardConsumerApplications: [] },
    },
  }
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardQuery: () => ({
    data: cardQueryData(mockCards),
    loading: mockCards === undefined && mockCardReadError === undefined,
    error: mockCardReadError,
  }),
}))

const mockMoveOn = jest.fn()
const mockUseCardActivation = jest.fn()
let mockIsPending = true
jest.mock("@app/hooks/use-card-activation", () => ({
  useCardActivation: (options: Record<string, unknown>) => {
    mockUseCardActivation(options)
    /** A new function on every draw, as the hook's own changes whenever the facts do. */
    return {
      isPending: mockIsPending,
      moveOn: (...args: readonly unknown[]) => mockMoveOn(...args),
    }
  },
}))

type WalletState = {
  canAddToWallet: boolean
  isWalletUnavailable: boolean
  isWalletSettling: boolean
  isAdding: boolean
}
const walletReady: WalletState = {
  canAddToWallet: true,
  isWalletUnavailable: false,
  isWalletSettling: false,
  isAdding: false,
}
let mockWallet: WalletState = walletReady
const mockAddToWallet = jest.fn()
const mockUseAddToWallet = jest.fn()
jest.mock("@app/screens/card-screen/hooks/use-add-to-wallet", () => ({
  useAddToWallet: (cardId?: string, lastFour?: string) => {
    mockUseAddToWallet(cardId, lastFour)
    return { ...mockWallet, addToWallet: mockAddToWallet }
  },
}))

const renderScreen = async () => {
  const screen = render(
    <ContextForScreen>
      <CardWalletOfferScreen />
    </ContextForScreen>,
  )
  await act(async () => {})
  return screen
}

describe("CardWalletOfferScreen", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockCards = [physicalCard]
    mockCardReadError = undefined
    mockIsPending = true
    mockWallet = walletReady
  })

  it("stands for the activation's offer of the other way", async () => {
    await renderScreen()

    expect(mockUseCardActivation).toHaveBeenCalledWith({
      step: CardActivationStep.OfferOtherWay,
    })
  })

  it("offers the card the app shows to the wallet", async () => {
    const { getByText, getByLabelText } = await renderScreen()

    expect(mockUseAddToWallet).toHaveBeenCalledWith("card-physical", "4242")
    expect(getByText("Add your card")).toBeTruthy()
    expect(
      getByText(i18nObject("en").CardFlow.AddToMobileWallet.addYourCardDescription()),
    ).toBeTruthy()
    expect(getByLabelText("Add to Apple Wallet")).toBeTruthy()
  })

  it.each([CardStatus.Failed, CardStatus.Canceled])(
    "offers the live card beneath a newest one that is %s, and goes on with it",
    async (givenUpStatus) => {
      const givenUpCard: CardRow = {
        id: "card-given-up",
        lastFour: "9999",
        cardType: CardType.Physical,
        status: givenUpStatus,
      }
      mockCards = [givenUpCard, physicalCard]
      mockAddToWallet.mockResolvedValue(WalletAddResult.Added)
      const { getByLabelText } = await renderScreen()

      await act(async () => {
        fireEvent.press(getByLabelText("Add to Apple Wallet"))
      })

      expect(mockUseAddToWallet).toHaveBeenCalledWith("card-physical", "4242")
      expect(mockUseAddToWallet).not.toHaveBeenCalledWith("card-given-up", "9999")
      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay, {
        isWalletAdded: true,
      })
    },
  )

  it("goes on once the wallet takes the card", async () => {
    mockAddToWallet.mockResolvedValue(WalletAddResult.Added)
    const { getByLabelText } = await renderScreen()

    await act(async () => {
      fireEvent.press(getByLabelText("Add to Apple Wallet"))
    })

    expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay, {
      isWalletAdded: true,
    })
  })

  it.each([
    WalletAddResult.Cancelled,
    WalletAddResult.Pending,
    WalletAddResult.Busy,
    WalletAddResult.Unconfirmed,
    WalletAddResult.Stale,
    undefined,
  ])(
    "stays unless blink-card recorded the card in the wallet (%s)",
    async (walletAnswer) => {
      mockAddToWallet.mockResolvedValue(walletAnswer)
      const { getByLabelText } = await renderScreen()

      await act(async () => {
        fireEvent.press(getByLabelText("Add to Apple Wallet"))
      })

      expect(mockMoveOn).not.toHaveBeenCalled()
    },
  )

  it("moves the activation on when the member skips for now", async () => {
    const { getByText } = await renderScreen()

    await act(async () => {
      fireEvent.press(getByText("Skip for now"))
    })

    expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
  })

  describe("a phone whose wallet cannot take the card", () => {
    beforeEach(() => {
      mockWallet = { ...walletReady, canAddToWallet: false, isWalletUnavailable: true }
    })

    it("passes over the offer, as if the member skipped it", async () => {
      await renderScreen()

      expect(mockMoveOn).toHaveBeenCalledTimes(1)
      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
    })

    it("passes over once, however often the screen draws", async () => {
      const screen = await renderScreen()

      screen.rerender(
        <ContextForScreen>
          <CardWalletOfferScreen />
        </ContextForScreen>,
      )
      await act(async () => {})

      expect(mockMoveOn).toHaveBeenCalledTimes(1)
    })

    it("waits for the activation before passing over", async () => {
      mockIsPending = false

      await renderScreen()

      expect(mockMoveOn).not.toHaveBeenCalled()
    })
  })

  /** A failed wallet check says nothing about the wallet, so the member gets the button
   *  to try again, or skips the offer themselves. */
  it("keeps the offer, and the way to try again, after a failed wallet check", async () => {
    mockWallet = walletReady

    const { getByText, getByLabelText } = await renderScreen()

    expect(mockMoveOn).not.toHaveBeenCalled()
    expect(getByLabelText("Add to Apple Wallet")).toBeTruthy()
    expect(getByText("Skip for now")).toBeTruthy()
  })

  /** While the wallet is asked about the card, while Google is still provisioning it, or
   *  while its record is under way, the member waits rather than skipping past a card
   *  that may land in the wallet. */
  describe("while where the card stands is settling", () => {
    beforeEach(() => {
      mockWallet = { ...walletReady, canAddToWallet: false, isWalletSettling: true }
    })

    it("holds Skip and offers no add, without passing over the offer", async () => {
      const { getByText, queryByLabelText } = await renderScreen()

      await act(async () => {
        fireEvent.press(getByText("Skip for now"))
      })

      expect(queryByLabelText("Add to Apple Wallet")).toBeNull()
      expect(mockMoveOn).not.toHaveBeenCalled()
    })

    it("gives Skip back once the wallet settles", async () => {
      const screen = await renderScreen()

      mockWallet = { ...walletReady, canAddToWallet: false }
      screen.rerender(
        <ContextForScreen>
          <CardWalletOfferScreen />
        </ContextForScreen>,
      )
      await act(async () => {
        fireEvent.press(screen.getByText("Skip for now"))
      })

      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
    })
  })

  it("draws no frozen card while the card is still loading", async () => {
    mockCards = undefined

    const { getByText } = await renderScreen()

    expect(mockUseAddToWallet).toHaveBeenCalledWith(undefined, undefined)
    expect(getByText("Skip for now")).toBeTruthy()
  })

  /** Until the cards are first read, the card whose wallet must settle is not known, so
   *  the member waits rather than skipping past a card that may land in the wallet. */
  describe("before the cards are first read", () => {
    beforeEach(() => {
      mockCards = undefined
      mockWallet = { ...walletReady, canAddToWallet: false }
    })

    const pressSkip = async () => {
      const screen = await renderScreen()
      await act(async () => {
        fireEvent.press(screen.getByText("Skip for now"))
      })
      return screen
    }

    it("holds Skip", async () => {
      await pressSkip()

      expect(mockMoveOn).not.toHaveBeenCalled()
    })

    it("gives Skip back once the read finds the card and its wallet settles", async () => {
      const screen = await pressSkip()

      mockCards = [physicalCard]
      screen.rerender(
        <ContextForScreen>
          <CardWalletOfferScreen />
        </ContextForScreen>,
      )
      await act(async () => {
        fireEvent.press(screen.getByText("Skip for now"))
      })

      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
    })

    it("lets the member go on when the read fails", async () => {
      mockCardReadError = new Error("blink-card unreachable")

      await pressSkip()

      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
    })

    it("lets the member go on when the read finds no card", async () => {
      mockCards = []

      await pressSkip()

      expect(mockUseAddToWallet).toHaveBeenCalledWith(undefined, undefined)
      expect(mockMoveOn).toHaveBeenCalledWith(CardActivationStep.OfferOtherWay)
    })
  })
})
