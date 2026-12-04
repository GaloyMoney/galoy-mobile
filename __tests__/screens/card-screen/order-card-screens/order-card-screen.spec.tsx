import React from "react"
import { render, fireEvent, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import { OrderCardScreen } from "@app/screens/card-screen/order-card-screens/order-card-screen"
import { ContextForScreen } from "../../helper"
import { flushEffects } from "../../../helpers/flush-effects"

jest.mock("react-native-reanimated", () => {
  const RNView = jest.requireActual<typeof import("react-native")>("react-native").View
  return {
    __esModule: true,
    default: {
      View: RNView,
      createAnimatedComponent: (component: React.ComponentType) => component,
    },
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: () => ({}),
    withTiming: (value: number) => value,
    interpolateColor: () => "transparent",
  }
})

jest.mock("@app/config/feature-flags-context", () => ({
  useRemoteConfig: () => ({
    replaceCardDeliveryConfig: {
      courier: { minDays: 3, maxDays: 7, priceUsd: 0 },
    },
  }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    formatCurrency: ({
      amountInMajorUnits,
    }: {
      amountInMajorUnits: number
      currency: string
    }) => `$${amountInMajorUnits.toFixed(2)}`,
  }),
}))

jest.mock(
  "@app/utils/address-metadata",
  () =>
    jest.requireActual<typeof import("../helpers/mock-address-metadata")>(
      "../helpers/mock-address-metadata",
    ).mockAddressMetadata,
)

jest.mock("@app/screens/card-screen/utils", () => ({
  ...jest.requireActual("@app/screens/card-screen/utils"),
  addressToLines: jest.requireActual<typeof import("../helpers/mock-address-utils")>(
    "../helpers/mock-address-utils",
  ).mockAddressToLines,
}))

const mockTypedAddress = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "456 Office Park",
  line2: "Suite 9",
  city: "Austin",
  region: "TX",
  postalCode: "73301",
  countryCode: "US",
}

let mockIsFormValid = true

/** The form itself is covered by its own spec: here it reports its validity and lets a
 *  test type the whole address in one press. */
jest.mock("@app/components/card-screen/shipping-address-form", () => {
  const { Text: RNText, View: RNView } = jest.requireActual("react-native")
  return {
    ShippingAddressForm: ({
      address,
      onAddressChange,
      onValidityChange,
    }: {
      address: { line1: string }
      onAddressChange: (address: typeof mockTypedAddress) => void
      onValidityChange?: (isValid: boolean) => void
    }) => {
      React.useEffect(() => {
        onValidityChange?.(mockIsFormValid)
      }, [onValidityChange])
      return (
        <RNView testID="shipping-address-form">
          <RNText>{address.line1 || "empty address"}</RNText>
          <RNText onPress={() => onAddressChange(mockTypedAddress)}>type address</RNText>
        </RNView>
      )
    },
  }
})

jest.mock("@app/utils/helper", () => ({
  isIos: false,
}))

const mockCreateCard = jest.fn()
const mockGoBack = jest.fn()

const mockAddress = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "Apt 4B",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

const mockUseCardData = jest.fn()
jest.mock("@app/hooks/use-card-data", () => ({
  useCardData: () => mockUseCardData(),
}))

const mockShowOrderPlaced = jest.fn()
const mockUseCardActivation = jest.fn()
jest.mock("@app/hooks/use-card-activation", () => ({
  useCardActivation: (options?: Record<string, unknown>) =>
    mockUseCardActivation(options),
}))

const mockUseShippingAddressData = jest.fn()
jest.mock("@app/screens/card-screen/card-shipping-address-screen/hooks", () => ({
  useShippingAddressData: () => mockUseShippingAddressData(),
}))

jest.mock("@app/screens/card-screen/order-card-screens/hooks", () => {
  const actual = jest.requireActual("@app/screens/card-screen/order-card-screens/hooks")
  return {
    ...actual,
    useCreateCard: () => ({
      createCard: mockCreateCard,
      loading: false,
    }),
  }
})

const mockNavigate = jest.fn()
const mockReplace = jest.fn()
const mockAddListener = jest.fn().mockReturnValue(jest.fn())

jest.mock("@react-navigation/native", () => {
  const actualNav = jest.requireActual("@react-navigation/native")
  return {
    ...actualNav,
    useNavigation: () => ({
      navigate: mockNavigate,
      replace: mockReplace,
      goBack: mockGoBack,
      addListener: mockAddListener,
    }),
  }
})

describe("OrderCardScreen", () => {
  beforeEach(() => {
    loadLocale("en")
    jest.clearAllMocks()
    mockAddListener.mockReturnValue(jest.fn())
    mockCreateCard.mockResolvedValue({
      id: "new-card",
      lastFour: "1234",
      cardType: "PHYSICAL",
    })
    mockUseCardData.mockReturnValue({
      card: { id: "card-1" },
      hasPhysicalCard: false,
      applicationId: "app-123",
      loading: false,
      error: undefined,
      refetch: jest.fn(),
    })
    mockUseCardActivation.mockReturnValue({
      showOrderPlaced: mockShowOrderPlaced,
    })
    mockUseShippingAddressData.mockReturnValue({
      initialAddress: mockAddress,
      kycAddress: null,
      phone: "+1234567890",
      loading: false,
    })
    mockIsFormValid = true
  })

  afterEach(async () => {
    await flushEffects()
  })

  describe("rendering", () => {
    it("renders without crashing", async () => {
      const { toJSON } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(toJSON()).toBeTruthy()
    })

    it("renders at step 1 with shipping content", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Order your physical card")).toBeTruthy()
    })

    /** The design draws the shipping step with its title alone. */
    it("shows the shipping step without a subtitle", async () => {
      const { queryByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(queryByText(/delivered to your address/)).toBeNull()
    })

    it("displays continue button", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Continue")).toBeTruthy()
    })
  })

  describe("step 1 - shipping", () => {
    /** A new address, never the one on file, with the tip first (D42, D123). */
    it("opens with the privacy tip and an empty address form", async () => {
      const { getByText, queryByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Privacy tip")).toBeTruthy()
      expect(getByText("empty address")).toBeTruthy()
      expect(queryByText("123 Main Street")).toBeNull()
    })

    /** Until the API returns it (blink-wip#2279) there is no KYC address to offer. */
    it("offers no KYC address while there is none", async () => {
      const { queryByRole } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(
        queryByRole("checkbox", { name: "Use KYC address as shipping address" }),
      ).toBeNull()
    })

    it("keeps Continue disabled until the form is complete", async () => {
      mockIsFormValid = false
      const { getByText, queryByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(queryByText("Confirm your order")).toBeNull()
    })

    it("offers the courier", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Courier delivery")).toBeTruthy()
      expect(getByText("3-7 business days")).toBeTruthy()
    })

    it("advances to step 2 on continue press", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(getByText("Confirm your order")).toBeTruthy()
    })
  })

  describe("step 2 - confirm", () => {
    const advanceToStep2 = async (getByText: ReturnType<typeof render>["getByText"]) => {
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
    }

    it("displays confirm content", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      expect(getByText("Confirm your order")).toBeTruthy()
      expect(getByText("Order summary")).toBeTruthy()
    })

    it("displays place order button", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      expect(getByText("Place order")).toBeTruthy()
    })

    it("calls createCard and hands the confirmation to the card activation on submit", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()
      await act(async () => {
        fireEvent.press(getByText("type address"))
      })

      await advanceToStep2(getByText)

      await act(async () => {
        fireEvent.press(getByText("Place order"))
      })

      expect(mockCreateCard).toHaveBeenCalledWith({
        applicationId: "app-123",
        shippingAddress: { ...mockTypedAddress, phoneNumber: "+1234567890" },
      })

      expect(mockShowOrderPlaced).toHaveBeenCalledWith({
        title: "Your physical card is on the way!",
        subtitle: "Order for delivery of your Blink Card has been submitted.",
        buttonLabel: "Create PIN",
        navigateTo: "cardCreatePinScreen",
        iconName: "delivery",
        iconColor: expect.any(String),
        isWalletPrimary: true,
        lastFour: "1234",
        cardId: "new-card",
      })
      expect(mockReplace).not.toHaveBeenCalled()
    })

    it("hands the confirmation over while the activation's first read is out", async () => {
      mockUseCardActivation.mockReturnValue({
        isPending: false,
        isWaiting: true,
        showOrderPlaced: mockShowOrderPlaced,
      })
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      await act(async () => {
        fireEvent.press(getByText("Place order"))
      })

      expect(mockShowOrderPlaced).toHaveBeenCalledWith({
        title: "Your physical card is on the way!",
        subtitle: "Order for delivery of your Blink Card has been submitted.",
        buttonLabel: "Create PIN",
        navigateTo: "cardCreatePinScreen",
        iconName: "delivery",
        iconColor: expect.any(String),
        isWalletPrimary: true,
        lastFour: "1234",
        cardId: "new-card",
      })
      expect(mockReplace).not.toHaveBeenCalled()
      expect(mockUseCardActivation).toHaveBeenCalledWith(undefined)
    })

    it("places the order once while the confirmation waits for the activation's first read", async () => {
      let showConfirmation: () => void = () => undefined
      mockShowOrderPlaced.mockReturnValue(
        new Promise<void>((resolve) => {
          showConfirmation = resolve
        }),
      )
      mockUseCardActivation.mockReturnValue({
        isPending: false,
        isWaiting: true,
        showOrderPlaced: mockShowOrderPlaced,
      })
      const { getByText, getByRole } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()
      await advanceToStep2(getByText)
      const placeOrder = getByRole("button", { name: "Place order" })

      await act(async () => {
        fireEvent.press(placeOrder)
        fireEvent.press(placeOrder)
      })
      expect(placeOrder).toBeDisabled()
      await act(async () => {
        fireEvent.press(placeOrder)
      })

      expect(mockCreateCard).toHaveBeenCalledTimes(1)
      expect(mockShowOrderPlaced).toHaveBeenCalledTimes(1)

      await act(async () => {
        showConfirmation()
      })
    })

    it("does not navigate when createCard fails", async () => {
      mockCreateCard.mockResolvedValue(null)

      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      await act(async () => {
        fireEvent.press(getByText("Place order"))
      })

      expect(mockCreateCard).toHaveBeenCalled()
      expect(mockReplace).not.toHaveBeenCalled()
      expect(mockShowOrderPlaced).not.toHaveBeenCalled()
    })
  })

  describe("complete flow", () => {
    it("navigates through all steps and submits", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Order your physical card")).toBeTruthy()

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(getByText("Confirm your order")).toBeTruthy()

      await act(async () => {
        fireEvent.press(getByText("Place order"))
      })

      expect(mockShowOrderPlaced).toHaveBeenCalledTimes(1)
    })
  })

  describe("loading state", () => {
    it("shows spinner when card data is loading", async () => {
      mockUseCardData.mockReturnValue({
        card: undefined,
        hasPhysicalCard: false,
        applicationId: null,
        loading: true,
        error: undefined,
        refetch: jest.fn(),
      })

      const { getByTestId, queryByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByTestId("activity-indicator")).toBeTruthy()
      expect(queryByText("Order your physical card")).toBeNull()
    })

    it("shows spinner when address data is loading", async () => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: null,
        phone: "",
        loading: true,
      })

      const { getByTestId, queryByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByTestId("activity-indicator")).toBeTruthy()
      expect(queryByText("Order your physical card")).toBeNull()
    })
  })

  describe("error states", () => {
    it("navigates back when card query fails", async () => {
      mockUseCardData.mockReturnValue({
        card: undefined,
        hasPhysicalCard: false,
        applicationId: null,
        loading: false,
        error: new Error("Card query failed"),
        refetch: jest.fn(),
      })

      render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(mockGoBack).toHaveBeenCalled()
    })

    it("navigates back when applicationId is null", async () => {
      mockUseCardData.mockReturnValue({
        card: { id: "card-1" },
        hasPhysicalCard: false,
        applicationId: null,
        loading: false,
        error: undefined,
        refetch: jest.fn(),
      })

      render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(mockGoBack).toHaveBeenCalled()
    })
  })

  /** The KYC address, once the API returns it, is a choice the member can make. */
  describe("the KYC address", () => {
    beforeEach(() => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: mockAddress,
        kycAddress: mockAddress,
        phone: "+1234567890",
        loading: false,
      })
      mockIsFormValid = false
    })

    it("is offered unticked", async () => {
      const { getByRole } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(
        getByRole("checkbox", { name: "Use KYC address as shipping address" }).props
          .accessibilityState,
      ).toMatchObject({ checked: false })
    })

    it("is sent once chosen, with no form to fill in", async () => {
      const { getByRole, getByText } = render(
        <ContextForScreen>
          <OrderCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()
      await act(async () => {
        fireEvent.press(
          getByRole("checkbox", { name: "Use KYC address as shipping address" }),
        )
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Place order"))
      })

      expect(mockCreateCard).toHaveBeenCalledWith({
        applicationId: "app-123",
        shippingAddress: { ...mockAddress, phoneNumber: "+1234567890" },
      })
    })
  })
})
