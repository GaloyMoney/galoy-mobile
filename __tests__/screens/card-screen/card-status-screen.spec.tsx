import React from "react"
import { render, fireEvent, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloySecondaryButton } from "@app/components/atomic/galoy-secondary-button"
import { CardStatusScreen } from "@app/screens/card-screen/card-status-screen"
import { ContextForScreen } from "../helper"

jest.mock("@react-native-community/blur", () => ({
  BlurView: "BlurView",
}))

jest.mock("react-native-linear-gradient", () => ({
  LinearGradient: "LinearGradient",
}))

jest.mock("@app/utils/helper", () => ({
  ...jest.requireActual("@app/utils/helper"),
  isIos: false,
}))

jest.mock("@app/hooks/use-card-holder", () => ({
  useCardHolder: () => ({
    firstName: "TEST",
    lastName: "USER",
    fullName: "TEST USER",
    loading: false,
  }),
}))

const mockDispatch = jest.fn()
const mockUseRoute = jest.fn()

jest.mock("@react-navigation/native", () => {
  const actualNav = jest.requireActual("@react-navigation/native")
  return {
    ...actualNav,
    useRoute: () => mockUseRoute(),
    useNavigation: () => ({
      dispatch: mockDispatch,
    }),
    CommonActions: {
      navigate: (screen: string) => ({ type: "NAVIGATE", payload: { name: screen } }),
    },
  }
})

const cardApprovedParams = {
  title: "Congratulations!",
  subtitle: "Your Blink Card has been activated.",
  buttonLabel: "Order physical card",
  navigateTo: "cardDashboardScreen" as const,
  iconName: "approved" as const,
  lastFour: "1111",
  cardId: "card-123",
}

const physicalCardOrderedParams = {
  title: "Your physical card is on the way!",
  subtitle: "Order for delivery of your Blink Card has been submitted.",
  buttonLabel: "Create PIN",
  navigateTo: "cardDashboardScreen" as const,
  iconName: "delivery" as const,
  lastFour: "4242",
  cardId: "card-456",
}

const cardApprovedWithCustomColorParams = {
  ...cardApprovedParams,
  iconColor: "#FF5500",
}

const mockAddToWallet = jest.fn()
const mockUseAddToWallet = jest.fn()
jest.mock("@app/screens/card-screen/hooks/use-add-to-wallet", () => ({
  useAddToWallet: (cardId: string, lastFour: string) =>
    mockUseAddToWallet(cardId, lastFour),
}))

const walletState = (
  overrides: { canAddToWallet?: boolean; isAdding?: boolean } = {},
) => ({
  canAddToWallet: true,
  isAdding: false,
  addToWallet: mockAddToWallet,
  ...overrides,
})

beforeEach(() => {
  mockUseAddToWallet.mockReturnValue(walletState())
})

describe("CardStatusScreen - Card Approved variant", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({
      params: cardApprovedParams,
    })
  })

  it("renders without crashing", async () => {
    const { toJSON } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(toJSON()).toBeTruthy()
  })

  it("displays congratulations title", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Congratulations!")).toBeTruthy()
  })

  it("displays card activated subtitle", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Your Blink Card has been activated.")).toBeTruthy()
  })

  it("displays order physical card button", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Order physical card")).toBeTruthy()
  })

  it("displays the card holder name", async () => {
    const { getAllByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    const holderNames = getAllByText("TEST USER")
    expect(holderNames.length).toBeGreaterThanOrEqual(1)
  })

  it("displays the masked card number", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText(/•••• •••• •••• 1111/)).toBeTruthy()
  })

  it("displays add to wallet button", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Add to")).toBeTruthy()
  })

  it("adds the card to the wallet when the button is pressed", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    const button = getByText("Add to")
    await act(async () => {
      fireEvent.press(button)
    })

    expect(mockAddToWallet).toHaveBeenCalledTimes(1)
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it("checks the wallet with the card from the route", async () => {
    render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(mockUseAddToWallet).toHaveBeenCalledWith("card-123", "1111")
  })

  it("hides the add to wallet button when the wallet cannot take the card", async () => {
    mockUseAddToWallet.mockReturnValue(walletState({ canAddToWallet: false }))

    const { queryByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(queryByText("Add to")).toBeNull()
  })

  it("hides the add to wallet button when the route opts out of it", async () => {
    mockUseRoute.mockReturnValue({
      params: { ...cardApprovedParams, showAddToWallet: false },
    })

    const { queryByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(queryByText("Add to")).toBeNull()
  })

  it("disables the add to wallet button while the card is being added", async () => {
    mockUseAddToWallet.mockReturnValue(walletState({ isAdding: true }))

    const { getByLabelText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByLabelText("Add to Google Pay").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    )
  })

  it("navigates to correct screen when primary button is pressed", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    const button = getByText("Order physical card")
    await act(async () => {
      fireEvent.press(button)
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardDashboardScreen" },
    })
  })

  it("displays all screen sections", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Congratulations!")).toBeTruthy()
    expect(getByText("Your Blink Card has been activated.")).toBeTruthy()
    expect(getByText("Add to")).toBeTruthy()
    expect(getByText("Order physical card")).toBeTruthy()
  })

  it("add to wallet button has accessibility label", async () => {
    const { getByLabelText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByLabelText("Add to Google Pay")).toBeTruthy()
  })
})

describe("CardStatusScreen - Physical Card Ordered variant", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({
      params: physicalCardOrderedParams,
    })
  })

  it("renders without crashing", async () => {
    const { toJSON } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(toJSON()).toBeTruthy()
  })

  it("displays physical card on the way title", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Your physical card is on the way!")).toBeTruthy()
  })

  it("displays order submitted subtitle", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(
      getByText("Order for delivery of your Blink Card has been submitted."),
    ).toBeTruthy()
  })

  it("displays create PIN button", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(getByText("Create PIN")).toBeTruthy()
  })

  it("navigates to correct screen when create PIN button is pressed", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    const button = getByText("Create PIN")
    await act(async () => {
      fireEvent.press(button)
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardDashboardScreen" },
    })
  })
})

describe("CardStatusScreen - custom icon color", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({
      params: cardApprovedWithCustomColorParams,
    })
  })

  it("renders with custom icon color", async () => {
    const { toJSON } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(toJSON()).toBeTruthy()
  })
})

describe("CardStatusScreen - different navigation targets", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
  })

  it("navigates to settings screen when configured", async () => {
    mockUseRoute.mockReturnValue({
      params: {
        ...cardApprovedParams,
        navigateTo: "cardSettingsScreen",
      },
    })

    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    await act(async () => {
      fireEvent.press(getByText("Order physical card"))
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardSettingsScreen" },
    })
  })

  it("navigates to limits screen when configured", async () => {
    mockUseRoute.mockReturnValue({
      params: {
        ...cardApprovedParams,
        navigateTo: "cardLimitsScreen",
      },
    })

    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    await act(async () => {
      fireEvent.press(getByText("Order physical card"))
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardLimitsScreen" },
    })
  })
})

describe("CardStatusScreen - complete user flow", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({
      params: cardApprovedParams,
    })
  })

  it("user can press add to wallet button", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    await act(async () => {
      fireEvent.press(getByText("Add to"))
    })

    expect(mockAddToWallet).toHaveBeenCalledTimes(1)
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it("user can interact with primary action button", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    await act(async () => {
      fireEvent.press(getByText("Order physical card"))
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardDashboardScreen" },
    })
  })

  it("primary button dispatches navigation, add to wallet does not", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    await act(async () => {
      fireEvent.press(getByText("Add to"))
    })

    await act(async () => {
      fireEvent.press(getByText("Order physical card"))
    })

    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })
})

describe("CardStatusScreen - BlinkCard component", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({
      params: cardApprovedParams,
    })
  })

  it("renders BlinkCard with correct props", async () => {
    const { getAllByText, getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    const holderNames = getAllByText("TEST USER")
    expect(holderNames.length).toBeGreaterThanOrEqual(1)
    expect(getByText(/•••• •••• •••• 1111/)).toBeTruthy()
  })

  it("displays card in non-frozen state", async () => {
    const { toJSON } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(toJSON()).toBeTruthy()
  })
})

/** After an order or a replacement the wallet button is the screen's main action and the
 *  route's action sits under it as text. Without a wallet that can take the card, the
 *  action is the main button again, so the screen never ends on a lone text link. */
describe("CardStatusScreen - the wallet as the main action", () => {
  const walletFirstParams = { ...physicalCardOrderedParams, isWalletPrimary: true }

  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockUseRoute.mockReturnValue({ params: walletFirstParams })
  })

  it("puts the route's action under the wallet button as text", async () => {
    const rendered = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(rendered.UNSAFE_getByType(GaloySecondaryButton).props.title).toBe("Create PIN")
    expect(rendered.UNSAFE_queryByType(GaloyPrimaryButton)).toBeNull()
  })

  it("still navigates from the text action", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})
    await act(async () => {
      fireEvent.press(getByText("Create PIN"))
    })

    expect(mockDispatch).toHaveBeenCalledWith({
      type: "NAVIGATE",
      payload: { name: "cardDashboardScreen" },
    })
  })

  it("keeps the action as the main button when the wallet cannot take the card", async () => {
    mockUseAddToWallet.mockReturnValue(walletState({ canAddToWallet: false }))
    const rendered = render(
      <ContextForScreen>
        <CardStatusScreen />
      </ContextForScreen>,
    )

    await act(async () => {})

    expect(rendered.UNSAFE_getByType(GaloyPrimaryButton).props.title).toBe("Create PIN")
    expect(rendered.UNSAFE_queryByType(GaloySecondaryButton)).toBeNull()
  })
})
