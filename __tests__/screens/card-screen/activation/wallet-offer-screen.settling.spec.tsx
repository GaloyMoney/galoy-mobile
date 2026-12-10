import React from "react"
import { it } from "@jest/globals"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CardStatus, CardType } from "@app/graphql/generated"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { CardWalletOfferScreen } from "@app/screens/card-screen/activation/wallet-offer-screen"
import { WalletEligibility } from "@app/screens/card-screen/types"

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
/** The cards blink-card lists, read through the app's own card hook; undefined while
 *  the first read is under way. */
let mockCards: CardRow[] | undefined
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardQuery: () => ({
    data: mockCards && {
      me: {
        id: "user-1",
        defaultAccount: { id: "acct-1", cards: mockCards, cardConsumerApplications: [] },
      },
    },
    loading: mockCards === undefined,
  }),
  useCardWalletAddConfirmMutation: () => [jest.fn()],
}))

const mockMoveOn = jest.fn()
jest.mock("@app/hooks/use-card-activation", () => ({
  useCardActivation: () => ({
    isPending: true,
    moveOn: (...args: readonly unknown[]) => mockMoveOn(...args),
  }),
}))

/** The wallet behind the app's own wallet hook, which the screen reads as it is. */
const mockCheckWalletEligibility = jest.fn()
jest.mock("@app/screens/card-screen/utils/wallet-provisioning", () => ({
  checkWalletEligibility: (...args: readonly unknown[]) =>
    mockCheckWalletEligibility(...args),
  addCardToWallet: jest.fn(),
  confirmCardInWallet: jest.fn(),
}))

const RECHECK_MS = 3000

const renderScreen = () => (
  <ContextForScreen>
    <CardWalletOfferScreen />
  </ContextForScreen>
)

describe("CardWalletOfferScreen with the wallet hook behind it", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockCards = undefined
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Pending)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** A slow first read of the cards, a press on Skip meanwhile, then a card Google is
   *  still provisioning: the member stays, and the card is watched. */
  it("holds Skip through a slow first card read, then watches a card Google is still provisioning", async () => {
    const screen = render(renderScreen())
    await act(async () => {})

    await act(async () => {
      fireEvent.press(screen.getByText("Skip for now"))
    })
    expect(mockMoveOn).not.toHaveBeenCalled()
    expect(mockCheckWalletEligibility).not.toHaveBeenCalled()

    mockCards = [physicalCard]
    screen.rerender(renderScreen())
    await act(async () => {})
    await act(async () => {
      fireEvent.press(screen.getByText("Skip for now"))
    })
    expect(mockMoveOn).not.toHaveBeenCalled()
    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(1)
    expect(mockCheckWalletEligibility).toHaveBeenCalledWith({
      cardId: "card-physical",
      lastFour: "4242",
    })

    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(2)

    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Eligible)
    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
    await act(async () => {
      fireEvent.press(screen.getByText("Skip for now"))
    })

    expect(mockMoveOn).toHaveBeenCalledTimes(1)
  })
})
