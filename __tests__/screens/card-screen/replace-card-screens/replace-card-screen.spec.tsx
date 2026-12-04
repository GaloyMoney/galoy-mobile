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

/** The form itself is covered by its own spec; here it shows the line it was given and
 *  hands back a changed address. */
jest.mock("@app/components/card-screen", () => {
  const actual = jest.requireActual("@app/components/card-screen")
  const { Pressable, Text: RNText, View: RNView } = jest.requireActual("react-native")
  const typed = {
    line1: "500 Market Street",
    line2: "",
    city: "San Francisco",
    region: "CA",
    postalCode: "94105",
    countryCode: "US",
  }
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
        <RNText>{`Form line 1: ${address.line1}`}</RNText>
        <Pressable onPress={() => onAddressChange({ ...address, ...typed })}>
          <RNText>Type another address</RNText>
        </Pressable>
        <Pressable onPress={() => onAddressChange({ ...address, city: "" })}>
          <RNText>Clear the city</RNText>
        </Pressable>
        <Pressable
          onPress={() => onAddressChange({ ...address, ...typed, line1: "PO Box 123" })}
        >
          <RNText>Type a PO box</RNText>
        </Pressable>
        <Pressable
          onPress={() => onAddressChange({ ...address, ...typed, postalCode: "ABCDE" })}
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

/** The address on file: the card's stored shipping address. */
const ADDRESS_ON_FILE = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "Apt 4B",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

const KYC_ADDRESS = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "9 Verified Lane",
  line2: "",
  city: "Miami",
  region: "FL",
  postalCode: "33101",
  countryCode: "US",
}

/** What the stub types, on a draft that keeps the cardholder's name. */
const TYPED_ADDRESS = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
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
    initialAddress: ADDRESS_ON_FILE,
    kycAddress: null,
    phone: PHONE,
    loading: false,
  })
}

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

/** Damaged needs no lock, so it reaches the Delivery step straight away. */
const toDelivery = async (getByText: GetByText) => {
  await press(getByText, "Damaged card")
  await press(getByText, "Continue")
}

const toConfirmWithTypedAddress = async (getByText: GetByText) => {
  await toDelivery(getByText)
  await press(getByText, "Type another address")
  await press(getByText, "Continue")
}

const VIRTUAL_CARD = { id: "card-123", cardType: "VIRTUAL" }

/** The flow already on Confirm with Damaged picked, whatever the screen allows. */
const flowOnConfirmForDamaged = (...args: unknown[]) => {
  const flow = actualUseReplaceCardFlow(...args)
  return {
    ...flow,
    currentStep: "Confirm",
    state: { ...flow.state, selectedIssue: "damaged" },
  }
}

/** A layout whose button always presses, to prove the submit checks on its own. */
const forcePressLayout = () =>
  jest
    .spyOn(SteppedCardLayoutModule, "SteppedCardLayout")
    .mockImplementation(({ onButtonPress }) => (
      <Pressable onPress={onButtonPress}>
        <Text>Force submit</Text>
      </Pressable>
    ))

describe("ReplaceCardScreen", () => {
  beforeEach(resetMocks)

  afterEach(async () => {
    await flushEffects()
  })

  describe("rendering", () => {
    it("renders at step 1 with report issue content and Continue", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      expect(getByText("Report card Issue")).toBeTruthy()
      expect(getByText("Continue")).toBeTruthy()
    })
  })

  describe("step 1 - report issue", () => {
    it("displays issue options", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      expect(getByText("Lost card")).toBeTruthy()
      expect(getByText("Stolen card")).toBeTruthy()
      expect(getByText("Damaged card")).toBeTruthy()
    })

    it("selects Damaged and advances to step 2 (delivery for physical)", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)

      expect(getByText("Courier delivery")).toBeTruthy()
    })
  })

  describe("lock on lost/stolen", () => {
    it.each(["Lost card", "Stolen card"])("locks the card for %s", async (label) => {
      const { getByText } = renderScreen()
      await flushEffects()

      await press(getByText, label)
      await press(getByText, "Continue")

      expect(mockLockCard).toHaveBeenCalledWith("card-123")
      expect(getByText("Courier delivery")).toBeTruthy()
    })

    it("does NOT call lockCard when Damaged selected", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)

      expect(mockLockCard).not.toHaveBeenCalled()
    })

    it("stays on step 1 when lock fails", async () => {
      mockLockCard.mockResolvedValueOnce(false)

      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await press(getByText, "Lost card")
      await press(getByText, "Continue")

      expect(mockLockCard).toHaveBeenCalledWith("card-123")
      expect(queryByText("Courier delivery")).toBeNull()
      expect(getByText("Report card Issue")).toBeTruthy()
    })
  })

  describe("step 2 - delivery (physical)", () => {
    it("offers the courier, with snail mail shown as not offered", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)

      expect(getByText("Snail mail delivery")).toBeTruthy()
      expect(getByText("Courier delivery")).toBeTruthy()
    })

    /** A new address, never the one on file, under the tip (D42, D123). */
    it("shows the privacy tip and an empty address form", async () => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)

      expect(getByText("Privacy tip")).toBeTruthy()
      expect(getByText("Form line 1:")).toBeTruthy()
      expect(queryByText("123 Main Street")).toBeNull()
    })

    it("keeps Continue off until an address is typed", async () => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Continue")

      expect(queryByText("Confirm replacement")).toBeNull()
    })

    it("keeps Continue off while the typed address misses a required field", async () => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Type another address")
      await press(getByText, "Clear the city")
      await press(getByText, "Continue")

      expect(queryByText("Confirm replacement")).toBeNull()
    })
  })

  describe("step 3 - confirm", () => {
    it("displays confirm content once an address is typed", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toConfirmWithTypedAddress(getByText)

      expect(getByText("Confirm replacement")).toBeTruthy()
      expect(getByText("Request summary")).toBeTruthy()
    })

    it("submits the typed address and phone, and shows the request with no card yet", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toConfirmWithTypedAddress(getByText)
      await press(getByText, "Submit request")

      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue: "damaged",
        shippingAddress: TYPED_ADDRESS,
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

    it("stays on screen when replace fails", async () => {
      mockCardReplace.mockResolvedValueOnce(false)

      const { getByText } = renderScreen()
      await flushEffects()

      await toConfirmWithTypedAddress(getByText)
      await press(getByText, "Submit request")

      expect(mockCardReplace).toHaveBeenCalledTimes(1)
      expect(mockReplace).not.toHaveBeenCalled()
    })

    it("requests nothing while no issue is picked", async () => {
      mockUseReplaceCardFlow.mockImplementation((...args: unknown[]) => ({
        ...actualUseReplaceCardFlow(...args),
        currentStep: "Confirm",
      }))
      mockUseCardData.mockReturnValue({
        card: VIRTUAL_CARD,
        cards: [VIRTUAL_CARD],
        loading: false,
      })

      const { getByText } = renderScreen()
      await flushEffects()

      await press(getByText, "Submit request")

      expect(mockCardReplace).not.toHaveBeenCalled()
    })

    describe("with no phone for the courier", () => {
      beforeEach(() => {
        mockUseShippingAddressData.mockReturnValue({
          initialAddress: ADDRESS_ON_FILE,
          kycAddress: null,
          phone: "",
          loading: false,
        })
      })

      afterEach(() => {
        jest.restoreAllMocks()
      })

      it("keeps Continue off even with a full address", async () => {
        const { getByText, queryByText } = renderScreen()
        await flushEffects()

        await toConfirmWithTypedAddress(getByText)

        expect(queryByText("Confirm replacement")).toBeNull()
      })

      /** The button is forced past here, to prove the submit checks on its own. */
      it("sends nothing even when Submit is pressed", async () => {
        mockUseReplaceCardFlow.mockImplementation(flowOnConfirmForDamaged)
        forcePressLayout()

        const { getByText } = renderScreen()
        await flushEffects()

        await press(getByText, "Force submit")

        expect(mockCardReplace).not.toHaveBeenCalled()
      })
    })
  })

  /** The KYC address is a choice, never the default (D42, D123). */
  describe("KYC address", () => {
    beforeEach(() => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: ADDRESS_ON_FILE,
        kycAddress: KYC_ADDRESS,
        phone: PHONE,
        loading: false,
      })
    })

    it("ships to the KYC address once it is picked", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Use KYC address as shipping address")
      await press(getByText, "Continue")
      await press(getByText, "Submit request")

      expect(mockCardReplace).toHaveBeenCalledWith(
        expect.objectContaining({ shippingAddress: KYC_ADDRESS }),
      )
    })

    it("needs a typed address again once it is unticked", async () => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Use KYC address as shipping address")
      await press(getByText, "Use KYC address as shipping address")
      await press(getByText, "Continue")

      expect(queryByText("Confirm replacement")).toBeNull()
    })
  })

  describe("virtual card flow", () => {
    beforeEach(() => {
      mockUseCardData.mockReturnValue({
        card: VIRTUAL_CARD,
        cards: [VIRTUAL_CARD],
        loading: false,
      })
    })

    it("skips delivery step: ReportIssue then Confirm directly", async () => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)

      expect(queryByText("Courier delivery")).toBeNull()
      expect(getByText("Confirm replacement")).toBeTruthy()
    })

    it("sends the address on file, as blink-card takes one even with nothing to ship", async () => {
      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Submit request")

      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue: "damaged",
        shippingAddress: ADDRESS_ON_FILE,
        phoneNumber: PHONE,
      })
    })

    /** The flow takes its first render while the address still loads. */
    it("sends the address on file that arrived after the flow started", async () => {
      mockUseShippingAddressData.mockReturnValueOnce({
        initialAddress: null,
        kycAddress: null,
        phone: "",
        loading: true,
      })

      const { getByText, rerender } = renderScreen()
      rerender(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Submit request")

      expect(mockCardReplace).toHaveBeenCalledWith(
        expect.objectContaining({ shippingAddress: ADDRESS_ON_FILE }),
      )
    })

    it("requests nothing when there is no phone for the courier", async () => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: ADDRESS_ON_FILE,
        kycAddress: null,
        phone: "",
        loading: false,
      })

      const { getByText, getByRole } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Submit request")

      expect(
        getByRole("button", { name: "Submit request" }).props.accessibilityState,
      ).toEqual(expect.objectContaining({ disabled: true }))
      expect(mockCardReplace).not.toHaveBeenCalled()
    })

    it("requests nothing when there is no address on file to send", async () => {
      mockUseShippingAddressData.mockReturnValue({
        initialAddress: null,
        kycAddress: null,
        phone: PHONE,
        loading: false,
      })

      const { getByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, "Submit request")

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

  it("follows a card type that arrives after the first render", async () => {
    mockUseCardData
      .mockReturnValueOnce({ card: undefined, cards: undefined, loading: true })
      .mockReturnValue({ card: VIRTUAL_CARD, cards: [VIRTUAL_CARD], loading: false })

    const { getByText, queryByText, rerender } = renderScreen()
    rerender(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
    await flushEffects()

    await toDelivery(getByText)

    expect(queryByText("Courier delivery")).toBeNull()
    await press(getByText, "Submit request")
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ shippingAddress: ADDRESS_ON_FILE }),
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

    await toDelivery(getByText)

    expect(getByText("Courier delivery")).toBeTruthy()
  })

  it.each(["Type a PO box", "Type a bad ZIP"])(
    "keeps Continue off for an address the form rejects (%s)",
    async (typeAddress) => {
      const { getByText, queryByText } = renderScreen()
      await flushEffects()

      await toDelivery(getByText)
      await press(getByText, typeAddress)
      await press(getByText, "Continue")

      expect(queryByText("Confirm replacement")).toBeNull()
    },
  )

  it("sends nothing when the address and phone failed to load", async () => {
    mockUseShippingAddressData.mockReturnValue({
      initialAddress: null,
      kycAddress: null,
      phone: "",
      loading: false,
    })

    const { getByText, queryByText } = renderScreen()
    await flushEffects()

    await toConfirmWithTypedAddress(getByText)

    expect(queryByText("Confirm replacement")).toBeNull()
    expect(mockCardReplace).not.toHaveBeenCalled()
  })

  it.each([
    { label: "Lost card", issue: "lost", locks: true },
    { label: "Stolen card", issue: "stolen", locks: true },
    { label: "Damaged card", issue: "damaged", locks: false },
  ])(
    "requests $label by courier with the address and phone",
    async ({ label, issue, locks }) => {
      const { getByText } = renderScreen()
      await flushEffects()

      await press(getByText, label)
      await press(getByText, "Continue")
      await press(getByText, "Type another address")
      await press(getByText, "Continue")
      await press(getByText, "Submit request")

      expect(mockLockCard).toHaveBeenCalledTimes(locks ? 1 : 0)
      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue,
        shippingAddress: TYPED_ADDRESS,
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
      await press(getByText, "Type another address")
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

    await toConfirmWithTypedAddress(getByText)
    await act(async () => {
      fireEvent.press(getByText("Submit request"))
      fireEvent.press(getByText("Submit request"))
    })
    await act(async () => finish(true))

    expect(mockCardReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })
})
