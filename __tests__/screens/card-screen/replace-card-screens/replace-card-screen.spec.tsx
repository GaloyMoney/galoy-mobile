import React from "react"
import { it } from "@jest/globals"
import { Pressable, Text } from "react-native"
import { render, fireEvent, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import { ReplaceCardScreen } from "@app/screens/card-screen/replace-card-screens/replace-card-screen"
import * as SteppedCardLayoutModule from "@app/screens/card-screen/stepped-card-layout"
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
      standard: { minDays: 7, maxDays: 10, priceUsd: 0 },
      express: { minDays: 1, maxDays: 2, priceUsd: 15 },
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
  addressToLines: jest.requireActual<typeof import("../helpers/mock-address-utils")>(
    "../helpers/mock-address-utils",
  ).mockAddressToLines,
  isAddressValid: jest.requireActual("@app/screens/card-screen/utils/address")
    .isAddressValid,
}))

/** The form itself is covered by its own spec; here it only hands back a changed address. */
jest.mock("@app/components/card-screen", () => {
  const actual = jest.requireActual("@app/components/card-screen")
  const { Pressable, Text: RNText, View: RNView } = jest.requireActual("react-native")
  return {
    ...actual,
    ShippingAddressForm: ({
      address,
      onAddressChange,
    }: {
      address: Record<string, string>
      onAddressChange: (address: Record<string, string>) => void
    }) => (
      <RNView>
        <Pressable
          onPress={() =>
            onAddressChange({
              ...address,
              line1: "500 Market Street",
              line2: "",
              city: "San Francisco",
              region: "CA",
              postalCode: "94105",
              countryCode: "US",
            })
          }
        >
          <RNText>Type another address</RNText>
        </Pressable>
        <Pressable onPress={() => onAddressChange({ ...address, city: "" })}>
          <RNText>Clear the city</RNText>
        </Pressable>
        <Pressable
          onPress={() =>
            onAddressChange({
              ...address,
              line1: "PO Box 123",
              city: "San Francisco",
              region: "CA",
              postalCode: "94105",
              countryCode: "US",
            })
          }
        >
          <RNText>Type a PO box</RNText>
        </Pressable>
        <Pressable
          onPress={() =>
            onAddressChange({
              ...address,
              line1: "500 Market Street",
              city: "San Francisco",
              region: "CA",
              postalCode: "ABCDE",
              countryCode: "US",
            })
          }
        >
          <RNText>Type a bad ZIP</RNText>
        </Pressable>
      </RNView>
    ),
  }
})

jest.mock("@app/utils/helper", () => ({
  isIos: false,
}))

const mockCardReplace = jest.fn()
const mockLockCard = jest.fn()

const PHYSICAL_CARD = { id: "card-123", cardType: "PHYSICAL" }
const mockUseCardData = jest.fn()

jest.mock("@app/hooks/use-card-data", () => ({
  useCardData: () => mockUseCardData(),
}))

const mockToastShow = jest.fn()
jest.mock("@app/utils/toast", () => ({
  toastShow: (...args: unknown[]) => mockToastShow(...args),
}))

const REGISTERED_ADDRESS = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "Apt 4B",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

const TYPED_ADDRESS = {
  line1: "500 Market Street",
  line2: "",
  city: "San Francisco",
  region: "CA",
  postalCode: "94105",
  countryCode: "US",
}

const PHONE = "+15555550123"

const mockUseShippingAddressData = jest.fn()

jest.mock("@app/screens/card-screen/card-shipping-address-screen/hooks", () => ({
  useShippingAddressData: () => mockUseShippingAddressData(),
}))

const mockUseReplaceCardFlow = jest.fn()

jest.mock("@app/screens/card-screen/replace-card-screens/hooks", () => ({
  ...jest.requireActual("@app/screens/card-screen/replace-card-screens/hooks"),
  useReplaceCard: () => ({ replaceCard: mockCardReplace, loading: false }),
  useLockCard: () => ({ lockCard: mockLockCard, loading: false }),
  useReplaceCardFlow: (...args: unknown[]) => mockUseReplaceCardFlow(...args),
}))

const { useReplaceCardFlow: actualUseReplaceCardFlow } = jest.requireActual(
  "@app/screens/card-screen/replace-card-screens/hooks",
)

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  CardType: { Virtual: "VIRTUAL", Physical: "PHYSICAL" },
}))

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
      addListener: mockAddListener,
    }),
    useRoute: () => ({ params: { cardId: "card-123" } }),
  }
})

/** The defaults every test starts from. */
const resetMocks = () => {
  loadLocale("en")
  jest.clearAllMocks()
  mockAddListener.mockReturnValue(jest.fn())
  mockCardReplace.mockResolvedValue(true)
  mockLockCard.mockResolvedValue(true)
  mockUseReplaceCardFlow.mockImplementation(actualUseReplaceCardFlow)
  mockUseCardData.mockReturnValue({
    card: PHYSICAL_CARD,
    cards: [PHYSICAL_CARD],
    loading: false,
  })
  mockUseShippingAddressData.mockReturnValue({
    initialAddress: REGISTERED_ADDRESS,
    phone: PHONE,
    loading: false,
  })
}

describe("ReplaceCardScreen", () => {
  beforeEach(resetMocks)

  afterEach(async () => {
    await flushEffects()
  })

  describe("rendering", () => {
    it("renders without crashing", async () => {
      const { toJSON } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(toJSON()).toBeTruthy()
    })

    it("renders at step 1 with report issue content", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Report card Issue")).toBeTruthy()
    })

    it("displays continue button", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Continue")).toBeTruthy()
    })
  })

  describe("step 1 - report issue", () => {
    it("displays issue options", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Lost card")).toBeTruthy()
      expect(getByText("Stolen card")).toBeTruthy()
      expect(getByText("Damaged card")).toBeTruthy()
    })

    it("selects Damaged and advances to step 2 (delivery for physical)", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(getByText("Delivery options")).toBeTruthy()
    })
  })

  describe("lock on lost/stolen", () => {
    it("calls lockCard when Lost selected and Continue pressed", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Lost card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(mockLockCard).toHaveBeenCalledWith("card-123")

      expect(getByText("Delivery options")).toBeTruthy()
    })

    it("calls lockCard when Stolen selected", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Stolen card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(mockLockCard).toHaveBeenCalledWith("card-123")

      expect(getByText("Delivery options")).toBeTruthy()
    })

    it("does NOT call lockCard when Damaged selected", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(mockLockCard).not.toHaveBeenCalled()
    })

    it("stays on step 1 when lock fails", async () => {
      mockLockCard.mockResolvedValueOnce(false)

      const { getByText, queryByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Lost card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(mockLockCard).toHaveBeenCalledWith("card-123")
      expect(queryByText("Delivery options")).toBeNull()
      expect(getByText("Report card Issue")).toBeTruthy()
    })
  })

  describe("step 2 - delivery (physical)", () => {
    const advanceToStep2 = async (getByText: ReturnType<typeof render>["getByText"]) => {
      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
    }

    it("displays delivery options after advancing from step 1", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      expect(getByText("Standard delivery")).toBeTruthy()
      expect(getByText("Express delivery")).toBeTruthy()
    })
  })

  describe("step 3 - confirm", () => {
    const advanceToStep3 = async (getByText: ReturnType<typeof render>["getByText"]) => {
      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      await act(async () => {
        fireEvent.press(getByText("Standard delivery"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
    }

    it("displays confirm content after completing flow", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep3(getByText)

      expect(getByText("Confirm replacement")).toBeTruthy()
      expect(getByText("Request summary")).toBeTruthy()
    })

    it("submits and navigates to status screen", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep3(getByText)

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue: "damaged",
        shippingAddress: REGISTERED_ADDRESS,
        phoneNumber: PHONE,
      })
      expect(mockReplace).toHaveBeenCalledWith("cardStatusScreen", {
        title: "Your new card is on the way!",
        subtitle: "Order for delivery of your Blink Card has been submitted.",
        buttonLabel: "Back to dashboard",
        navigateTo: "cardDashboardScreen",
        iconName: "delivery",
        iconColor: expect.any(String),
        showCard: false,
        showAddToWallet: false,
      })
    })

    it("ships to the address typed in once the registered one is unticked", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Standard delivery"))
      })
      await act(async () => {
        fireEvent.press(getByText("Use registered address as shipping address"))
      })
      await act(async () => {
        fireEvent.press(getByText("Type another address"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith(
        expect.objectContaining({
          shippingAddress: { ...REGISTERED_ADDRESS, ...TYPED_ADDRESS },
        }),
      )
    })

    it("keeps Continue off while the typed address misses a required field", async () => {
      const { getByText, queryByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Standard delivery"))
      })
      await act(async () => {
        fireEvent.press(getByText("Use registered address as shipping address"))
      })
      await act(async () => {
        fireEvent.press(getByText("Clear the city"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(queryByText("Confirm replacement")).toBeNull()
      expect(getByText("Delivery options")).toBeTruthy()
    })

    describe("with no registered address", () => {
      beforeEach(() => {
        mockUseShippingAddressData.mockReturnValue({
          initialAddress: null,
          phone: PHONE,
          loading: false,
        })
      })

      it("keeps Continue off until an address is typed", async () => {
        const { getByText, queryByText } = render(
          <ContextForScreen>
            <ReplaceCardScreen />
          </ContextForScreen>,
        )

        await flushEffects()

        await act(async () => {
          fireEvent.press(getByText("Damaged card"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })
        await act(async () => {
          fireEvent.press(getByText("Standard delivery"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })

        expect(queryByText("Use registered address as shipping address")).toBeNull()
        expect(queryByText("Confirm replacement")).toBeNull()
        expect(getByText("Delivery options")).toBeTruthy()
      })

      it("ships to the address typed in", async () => {
        const { getByText } = render(
          <ContextForScreen>
            <ReplaceCardScreen />
          </ContextForScreen>,
        )

        await flushEffects()

        await act(async () => {
          fireEvent.press(getByText("Damaged card"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })
        await act(async () => {
          fireEvent.press(getByText("Standard delivery"))
        })
        await act(async () => {
          fireEvent.press(getByText("Type another address"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })
        await act(async () => {
          fireEvent.press(getByText("Submit request"))
        })

        expect(mockCardReplace).toHaveBeenCalledWith(
          expect.objectContaining({
            shippingAddress: { firstName: "", lastName: "", ...TYPED_ADDRESS },
          }),
        )
      })
    })

    it("stays on screen when replace fails", async () => {
      mockCardReplace.mockResolvedValueOnce(false)

      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep3(getByText)

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledTimes(1)
      expect(mockReplace).not.toHaveBeenCalled()
    })

    describe("with no phone for the courier", () => {
      beforeEach(() => {
        mockUseShippingAddressData.mockReturnValue({
          initialAddress: REGISTERED_ADDRESS,
          phone: "",
          loading: false,
        })
      })

      afterEach(() => {
        jest.restoreAllMocks()
      })

      it("keeps Continue off even with a full address", async () => {
        const { getByText, queryByText } = render(
          <ContextForScreen>
            <ReplaceCardScreen />
          </ContextForScreen>,
        )

        await flushEffects()

        await act(async () => {
          fireEvent.press(getByText("Damaged card"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })
        await act(async () => {
          fireEvent.press(getByText("Standard delivery"))
        })
        await act(async () => {
          fireEvent.press(getByText("Continue"))
        })

        expect(queryByText("Confirm replacement")).toBeNull()
        expect(getByText("Delivery options")).toBeTruthy()
      })

      /** The button is forced past here, to prove the submit checks on its own. */
      it("sends nothing even when Submit is pressed", async () => {
        mockUseReplaceCardFlow.mockImplementation((...args: unknown[]) => {
          const flow = actualUseReplaceCardFlow(...args)
          return {
            ...flow,
            currentStep: "Confirm",
            state: { ...flow.state, selectedIssue: "damaged" },
          }
        })
        jest
          .spyOn(SteppedCardLayoutModule, "SteppedCardLayout")
          .mockImplementation(({ onButtonPress }) => (
            <Pressable onPress={onButtonPress}>
              <Text>Force submit</Text>
            </Pressable>
          ))

        const { getByText } = render(
          <ContextForScreen>
            <ReplaceCardScreen />
          </ContextForScreen>,
        )

        await flushEffects()

        await act(async () => {
          fireEvent.press(getByText("Force submit"))
        })

        expect(mockCardReplace).not.toHaveBeenCalled()
      })
    })

    /** The flow starts while the registered address still loads. */
    it("ships to the registered address that arrived after the flow started", async () => {
      mockUseShippingAddressData.mockReturnValueOnce({
        initialAddress: null,
        phone: "",
        loading: true,
      })

      const { getByText, rerender } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      rerender(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep3(getByText)
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith(
        expect.objectContaining({ shippingAddress: REGISTERED_ADDRESS }),
      )
    })

    it("requests nothing while no issue is picked", async () => {
      mockUseReplaceCardFlow.mockImplementation((...args: unknown[]) => ({
        ...actualUseReplaceCardFlow(...args),
        currentStep: "Confirm",
      }))

      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).not.toHaveBeenCalled()
    })
  })

  describe("virtual card flow", () => {
    beforeEach(() => {
      jest
        .spyOn(
          jest.requireMock("@app/hooks/use-card-data") as {
            useCardData: () => { card: { id: string; cardType: string } }
          },
          "useCardData",
        )
        .mockReturnValue({ card: { id: "card-123", cardType: "VIRTUAL" } })
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    it("skips delivery step: ReportIssue then Confirm directly", async () => {
      const { getByText, queryByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      expect(getByText("Report card Issue")).toBeTruthy()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })

      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })

      expect(queryByText("Delivery options")).toBeNull()
      expect(getByText("Confirm replacement")).toBeTruthy()
    })

    it("sends the registered address, as blink-card takes one even with nothing to ship", async () => {
      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue: "damaged",
        shippingAddress: REGISTERED_ADDRESS,
        phoneNumber: PHONE,
      })
    })

    /** The flow takes its first address while the registered one still loads. */
    it("sends the registered address that arrived after the flow started", async () => {
      mockUseShippingAddressData.mockReturnValueOnce({
        initialAddress: null,
        phone: "",
        loading: true,
      })

      const { getByText, rerender } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      rerender(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith(
        expect.objectContaining({ shippingAddress: REGISTERED_ADDRESS }),
      )
    })

    it("requests nothing when there is no phone for the courier", async () => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: REGISTERED_ADDRESS,
        phone: "",
        loading: false,
      })

      const { getByText, getByRole } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(
        getByRole("button", { name: "Submit request" }).props.accessibilityState,
      ).toEqual(expect.objectContaining({ disabled: true }))
      expect(getByText("Confirm replacement")).toBeTruthy()
      expect(mockCardReplace).not.toHaveBeenCalled()
    })

    it("requests nothing when there is no registered address to send", async () => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: null,
        phone: PHONE,
        loading: false,
      })

      const { getByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await act(async () => {
        fireEvent.press(getByText("Damaged card"))
      })
      await act(async () => {
        fireEvent.press(getByText("Continue"))
      })
      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(getByText("Confirm replacement")).toBeTruthy()
      expect(mockCardReplace).not.toHaveBeenCalled()
    })
  })
})

/** Every input the request carries, swept one case at a time. */
describe("ReplaceCardScreen request inputs", () => {
  beforeEach(resetMocks)

  afterEach(async () => {
    await flushEffects()
  })

  const renderScreen = () =>
    render(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
  type GetByText = ReturnType<typeof render>["getByText"]
  const press = async (getByText: GetByText, label: string) => {
    await act(async () => {
      fireEvent.press(getByText(label))
    })
  }

  it("follows a card type that arrives after the first render", async () => {
    const virtualCard = { id: "card-123", cardType: "VIRTUAL" }
    mockUseCardData
      .mockReturnValueOnce({ card: undefined, cards: undefined, loading: true })
      .mockReturnValue({ card: virtualCard, cards: [virtualCard], loading: false })

    const { getByText, queryByText, rerender } = renderScreen()
    rerender(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
    await flushEffects()

    await press(getByText, "Damaged card")
    await press(getByText, "Continue")

    expect(queryByText("Delivery options")).toBeNull()
    await press(getByText, "Submit request")
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ shippingAddress: REGISTERED_ADDRESS }),
    )
  })

  it("reads the type of the card being replaced, not the account's first card", async () => {
    const virtualCard = { id: "card-999", cardType: "VIRTUAL" }
    mockUseCardData.mockReturnValue({
      card: virtualCard,
      cards: [virtualCard, PHYSICAL_CARD],
      loading: false,
    })

    const { getByText } = renderScreen()
    await flushEffects()

    await press(getByText, "Damaged card")
    await press(getByText, "Continue")

    expect(getByText("Delivery options")).toBeTruthy()
  })

  it.each(["Type a PO box", "Type a bad ZIP"])(
    "keeps Continue off for an address the form rejects (%s)",
    async (typeAddress) => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await press(getByText, "Damaged card")
      await press(getByText, "Continue")
      await press(getByText, "Standard delivery")
      await press(getByText, "Use registered address as shipping address")
      await press(getByText, typeAddress)
      await press(getByText, "Continue")

      expect(queryByText("Confirm replacement")).toBeNull()
    },
  )

  it("sends nothing when the address and phone failed to load", async () => {
    mockUseShippingAddressData.mockReturnValue({
      initialAddress: null,
      phone: "",
      loading: false,
    })

    const { getByText, queryByText } = renderScreen()
    await flushEffects()

    await press(getByText, "Damaged card")
    await press(getByText, "Continue")
    await press(getByText, "Standard delivery")
    await press(getByText, "Type another address")
    await press(getByText, "Continue")

    expect(queryByText("Confirm replacement")).toBeNull()
    expect(mockCardReplace).not.toHaveBeenCalled()
  })

  it("ships to the registered address again once it is ticked back", async () => {
    const { getByText } = renderScreen()
    await flushEffects()

    await press(getByText, "Damaged card")
    await press(getByText, "Continue")
    await press(getByText, "Standard delivery")
    await press(getByText, "Use registered address as shipping address")
    await press(getByText, "Type another address")
    await press(getByText, "Use registered address as shipping address")
    await press(getByText, "Continue")
    await press(getByText, "Submit request")

    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ shippingAddress: REGISTERED_ADDRESS }),
    )
  })

  const reasons = [
    { label: "Lost card", issue: "lost", locks: true },
    { label: "Stolen card", issue: "stolen", locks: true },
    { label: "Damaged card", issue: "damaged", locks: false },
  ]
  const deliveries = ["Standard delivery", "Express delivery"]
  const combinations = reasons.flatMap((reason) =>
    deliveries.map((delivery) => ({ ...reason, delivery })),
  )

  it.each(combinations)(
    "requests $label with $delivery, by courier, with the address and phone",
    async ({ label, issue, locks, delivery }) => {
      const { getByText } = renderScreen()
      await flushEffects()

      await press(getByText, label)
      await press(getByText, "Continue")
      await press(getByText, delivery)
      await press(getByText, "Continue")
      await press(getByText, "Submit request")

      expect(mockLockCard).toHaveBeenCalledTimes(locks ? 1 : 0)
      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue,
        shippingAddress: REGISTERED_ADDRESS,
        phoneNumber: PHONE,
      })
    },
  )

  it.each([
    ["Lost card", 1],
    ["Damaged card", 0],
  ] as const)(
    "says the card stayed locked only when it was locked (%s)",
    async (label, toasts) => {
      mockCardReplace.mockResolvedValueOnce(false)

      const { getByText } = renderScreen()
      await flushEffects()

      await press(getByText, label)
      await press(getByText, "Continue")
      await press(getByText, "Standard delivery")
      await press(getByText, "Continue")
      await press(getByText, "Submit request")

      expect(mockToastShow).toHaveBeenCalledTimes(toasts)
      expect(mockReplace).not.toHaveBeenCalled()
    },
  )

  it("sends one request for a double tap on Submit", async () => {
    let finish: (isRequested: boolean) => void = () => {}
    mockCardReplace.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )

    const { getByText } = renderScreen()
    await flushEffects()

    await press(getByText, "Damaged card")
    await press(getByText, "Continue")
    await press(getByText, "Standard delivery")
    await press(getByText, "Continue")
    await act(async () => {
      fireEvent.press(getByText("Submit request"))
      fireEvent.press(getByText("Submit request"))
    })
    await act(async () => finish(true))

    expect(mockCardReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })
})
