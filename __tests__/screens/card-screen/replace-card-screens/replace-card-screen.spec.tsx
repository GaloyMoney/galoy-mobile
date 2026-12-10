import React from "react"
import { it } from "@jest/globals"
import { Pressable, Text } from "react-native"
import { render, fireEvent, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import { ReplaceCardScreen } from "@app/screens/card-screen/replace-card-screens/replace-card-screen"
import * as SteppedCardLayoutModule from "@app/screens/card-screen/stepped-card-layout"
import { toastShow } from "@app/utils/toast"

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

jest.mock("@app/utils/helper", () => ({
  isIos: false,
}))

jest.mock("@app/utils/toast", () => ({
  toastShow: jest.fn(),
}))

/** The device is in the US unless a test says otherwise, so the draft address starts
 *  there. */
const mockDeviceCountry = jest.fn(() => "US")

jest.mock("@app/hooks/use-device-location", () => ({
  __esModule: true,
  default: () => ({ countryCode: mockDeviceCountry() }),
}))

const mockCardReplace = jest.fn()
const mockLockCard = jest.fn()
const mockUnlockCard = jest.fn()

const PHYSICAL_CARD = { id: "card-123", cardType: "PHYSICAL" }
const VIRTUAL_CARD = { id: "card-123", cardType: "VIRTUAL" }
const mockUseCardData = jest.fn()

jest.mock("@app/hooks/use-card-data", () => ({
  useCardData: () => mockUseCardData(),
}))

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

const PHONE = "+15555550100"
const mockUseShippingAddressData = jest.fn()

jest.mock("@app/screens/card-screen/card-shipping-address-screen/hooks", () => ({
  useShippingAddressData: () => mockUseShippingAddressData(),
}))

const mockUseReplaceCardFlow = jest.fn()

jest.mock("@app/screens/card-screen/replace-card-screens/hooks", () => ({
  ...jest.requireActual("@app/screens/card-screen/replace-card-screens/hooks"),
  useReplaceCard: () => ({ replaceCard: mockCardReplace, loading: false }),
  useLockCard: () => ({
    lockCard: mockLockCard,
    unlockCard: mockUnlockCard,
    loading: false,
  }),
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

type Rendered = ReturnType<typeof render>

/** The address a member types on the delivery step, with an accent Rain does not take.
 *  One field at a time, as the form spreads the address it last rendered. */
const fillAddress = async ({ getByLabelText }: Rendered) => {
  const fields: [string, string][] = [
    ["Address line 1", "12 Rue Hélène"],
    ["City", "New York"],
    ["ZIP code", "10001"],
  ]
  for (const [label, text] of fields) {
    await act(async () => {
      fireEvent.changeText(getByLabelText(label), text)
    })
  }
}

/** The defaults every test starts from. */
const resetMocks = () => {
  loadLocale("en")
  jest.clearAllMocks()
  mockDeviceCountry.mockReturnValue("US")
  mockAddListener.mockReturnValue(jest.fn())
  mockCardReplace.mockResolvedValue("requested")
  mockLockCard.mockResolvedValue(true)
  mockUnlockCard.mockResolvedValue(true)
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

      expect(getByText("Snail mail delivery")).toBeTruthy()
      expect(getByText("Courier delivery")).toBeTruthy()
    })

    /** A new address, never the one on file, under the tip (D42, D123). */
    it("shows the privacy tip and an empty address form", async () => {
      const { getByText, queryByText } = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(getByText)

      expect(getByText("Privacy tip")).toBeTruthy()
      expect(getByText("Address line 1")).toBeTruthy()
      expect(queryByText("123 Main Street")).toBeNull()
    })

    /** blink-card refuses an incomplete address, so the step waits for a complete one. */
    it("holds Continue until the address is complete", async () => {
      const rendered = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )

      await flushEffects()

      await advanceToStep2(rendered.getByText)

      await act(async () => {
        fireEvent.press(rendered.getByText("Continue"))
      })
      expect(rendered.queryByText("Confirm replacement")).toBeNull()

      await fillAddress(rendered)
      await act(async () => {
        fireEvent.press(rendered.getByText("Continue"))
      })
      expect(rendered.getByText("Confirm replacement")).toBeTruthy()
    })
  })

  describe("step 3 - confirm", () => {
    const advanceToStep3 = async (rendered: Rendered, reason = "Damaged card") => {
      await act(async () => {
        fireEvent.press(rendered.getByText(reason))
      })

      await act(async () => {
        fireEvent.press(rendered.getByText("Continue"))
      })

      await fillAddress(rendered)

      await act(async () => {
        fireEvent.press(rendered.getByText("Continue"))
      })
    }

    const renderAtConfirm = async (reason?: string) => {
      const rendered = render(
        <ContextForScreen>
          <ReplaceCardScreen />
        </ContextForScreen>,
      )
      await flushEffects()
      await advanceToStep3(rendered, reason)
      return rendered
    }

    it("displays confirm content after completing flow", async () => {
      const { getByText } = await renderAtConfirm()

      expect(getByText("Confirm replacement")).toBeTruthy()
      expect(getByText("Request summary")).toBeTruthy()
    })

    it("shows the address as it is sent, without the accent", async () => {
      const { getByText, queryByText } = await renderAtConfirm()

      expect(getByText("Shipping address")).toBeTruthy()
      expect(getByText("12 Rue Helene")).toBeTruthy()
      expect(queryByText("Satoshi Nakamoto")).toBeNull()
    })

    it("sends the reason, the romanized address and the account's phone", async () => {
      const { getByText } = await renderAtConfirm()

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue: "damaged",
        shippingAddress: {
          line1: "12 Rue Helene",
          line2: "",
          city: "New York",
          region: "NY",
          postalCode: "10001",
          countryCode: "US",
          phoneNumber: "+15555550100",
        },
      })
    })

    /** The new card does not exist yet: blink-card keeps the request and creates it
     *  later, so there is no card to show or add to a wallet. */
    it("confirms the request without a card or a wallet", async () => {
      const { getByText } = await renderAtConfirm()

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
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
      mockCardReplace.mockResolvedValueOnce("failed")

      const { getByText } = await renderAtConfirm()

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockReplace).not.toHaveBeenCalled()
      expect(toastShow).not.toHaveBeenCalled()
    })

    it("says the card stays locked when a lost card's request fails", async () => {
      mockCardReplace.mockResolvedValueOnce("failed")

      const { getByText } = await renderAtConfirm("Lost card")

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockReplace).not.toHaveBeenCalled()
      expect(toastShow).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "Your card was locked but the replacement failed. Please contact support for assistance.",
        }),
      )
    })

    /** The open request stands, so the card is being replaced: no failure to report. */
    it("stays on screen without the locked warning when a request is already open", async () => {
      mockCardReplace.mockResolvedValueOnce("alreadyRequested")

      const { getByText } = await renderAtConfirm("Stolen card")

      await act(async () => {
        fireEvent.press(getByText("Submit request"))
      })

      expect(mockReplace).not.toHaveBeenCalled()
      expect(toastShow).not.toHaveBeenCalled()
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

    it("sends the request without an address, since there is nothing to ship", async () => {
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
        shippingAddress: undefined,
      })
    })
  })
})

/** The address typed one field at a time, as the form spreads the address it last rendered. */
const typeAddress = async (
  { getByLabelText }: Rendered,
  { line1, postalCode }: { line1: string; postalCode: string },
) => {
  const fields: [string, string][] = [
    ["Address line 1", line1],
    ["City", "New York"],
    ["ZIP code", postalCode],
  ]
  for (const [label, text] of fields) {
    await act(async () => {
      fireEvent.changeText(getByLabelText(label), text)
    })
  }
}

const pressText = async ({ getByText }: Rendered, label: string) => {
  await act(async () => {
    fireEvent.press(getByText(label))
  })
}

const renderReplaceScreen = async () => {
  const rendered = render(
    <ContextForScreen>
      <ReplaceCardScreen />
    </ContextForScreen>,
  )
  await flushEffects()
  return rendered
}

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

/** The back gesture or button, which the flow turns into the previous step. */
const goBack = async () => {
  const listeners = mockAddListener.mock.calls.filter(
    ([event]) => event === "beforeRemove",
  )
  const [, onBeforeRemove] = listeners[listeners.length - 1]
  await act(async () => {
    onBeforeRemove({ preventDefault: jest.fn() })
  })
}

/** The flow on Confirm with damaged picked while its own lock still holds, and the KYC
 *  address chosen. */
const flowOnConfirmForDamagedWhileLocked = (...args: unknown[]) => {
  const flow = flowOnConfirmForDamaged(...args)
  return { ...flow, state: { ...flow.state, isLockedByFlow: true, useKycAddress: true } }
}

/** From the first step to Submit, with the address typed. */
const submitFromDelivery = async (rendered: Rendered) => {
  await typeAddress(rendered, { line1: "12 Rue Hélène", postalCode: "10001" })
  await pressText(rendered, "Continue")
  await pressText(rendered, "Submit request")
}

const ROMANIZED_ADDRESS = {
  line1: "12 Rue Helene",
  line2: "",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

/** Every input the request carries, swept one case at a time. */
describe("ReplaceCardScreen request inputs", () => {
  beforeEach(resetMocks)

  afterEach(async () => {
    jest.restoreAllMocks()
    await flushEffects()
  })

  it("follows a card type that arrives after the first render", async () => {
    mockUseCardData
      .mockReturnValueOnce({ card: undefined, cards: undefined, loading: true })
      .mockReturnValue({ card: VIRTUAL_CARD, cards: [VIRTUAL_CARD], loading: false })

    const rendered = render(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
    rendered.rerender(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
    await flushEffects()

    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Submit request")

    expect(rendered.queryByText("Courier delivery")).toBeNull()
    expect(mockCardReplace).toHaveBeenCalledWith({
      cardId: "card-123",
      issue: "damaged",
      shippingAddress: undefined,
    })
  })

  it("reads the type of the card being replaced, not the account's first card", async () => {
    const virtualCard = { id: "card-999", cardType: "VIRTUAL" }
    mockUseCardData.mockReturnValue({
      card: virtualCard,
      cards: [virtualCard, PHYSICAL_CARD],
      loading: false,
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")

    expect(rendered.getByText("Courier delivery")).toBeTruthy()
  })

  it.each([
    { name: "a PO box", line1: "PO Box 123", postalCode: "10001" },
    { name: "an invalid ZIP", line1: "12 Main Street", postalCode: "ABCDE" },
  ])("keeps Continue off for $name", async ({ line1, postalCode }) => {
    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await typeAddress(rendered, { line1, postalCode })
    await pressText(rendered, "Continue")

    expect(rendered.queryByText("Confirm replacement")).toBeNull()
  })

  /** blink-card refuses a physical shipment without a street, a city, a region and a
   *  postal code, even where the country's format leaves one out. */
  it.each([
    { countryCode: "SV", missing: "Postal code", value: "1101" },
    { countryCode: "JP", missing: "City", value: "Shibuya" },
    { countryCode: "GB", missing: "Region", value: "England" },
  ])(
    "holds Continue in $countryCode until the $missing is typed",
    async ({ countryCode, missing, value }) => {
      mockDeviceCountry.mockReturnValue(countryCode)
      const address: Record<string, Record<string, string>> = {
        SV: { City: "San Salvador", Region: "San Salvador" },
        JP: { "Region": "Tokyo", "Postal code": "150-0002" },
        GB: { "City": "London", "Postal code": "SW1A 1AA" },
      }
      const rendered = await renderReplaceScreen()
      await pressText(rendered, "Damaged card")
      await pressText(rendered, "Continue")
      const typed = { "Address line 1": "12 Main Street", ...address[countryCode] }
      for (const [label, text] of Object.entries(typed)) {
        await act(async () => {
          fireEvent.changeText(rendered.getByLabelText(label), text)
        })
      }

      await pressText(rendered, "Continue")
      expect(rendered.queryByText("Confirm replacement")).toBeNull()

      await act(async () => {
        fireEvent.changeText(rendered.getByLabelText(missing), value)
      })
      await pressText(rendered, "Continue")
      expect(rendered.getByText("Confirm replacement")).toBeTruthy()
    },
  )

  it("sends nothing for an address not yet typed, even when Submit is pressed", async () => {
    mockUseReplaceCardFlow.mockImplementation(flowOnConfirmForDamaged)
    forcePressLayout()

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Force submit")

    expect(mockCardReplace).not.toHaveBeenCalled()
  })

  it("requests nothing while no issue is picked", async () => {
    mockUseReplaceCardFlow.mockImplementation((...args: unknown[]) => ({
      ...actualUseReplaceCardFlow(...args),
      currentStep: "Confirm",
    }))
    forcePressLayout()

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Force submit")

    expect(mockCardReplace).not.toHaveBeenCalled()
  })

  /** blink-card takes the phone Rain keeps for the cardholder when the account has none. */
  it("sends the address without a phone when the account has none", async () => {
    mockUseShippingAddressData.mockReturnValue({
      initialAddress: ADDRESS_ON_FILE,
      kycAddress: null,
      phone: "",
      loading: false,
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await typeAddress(rendered, { line1: "12 Rue Hélène", postalCode: "10001" })
    await pressText(rendered, "Continue")
    await pressText(rendered, "Submit request")

    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ shippingAddress: ROMANIZED_ADDRESS }),
    )
  })

  it.each([
    { label: "Lost card", issue: "lost", locks: true },
    { label: "Stolen card", issue: "stolen", locks: true },
    { label: "Damaged card", issue: "damaged", locks: false },
  ])(
    "requests $label by courier with the typed address",
    async ({ label, issue, locks }) => {
      const rendered = await renderReplaceScreen()
      await pressText(rendered, label)
      await pressText(rendered, "Continue")
      await typeAddress(rendered, { line1: "12 Rue Hélène", postalCode: "10001" })
      await pressText(rendered, "Continue")
      await pressText(rendered, "Submit request")

      expect(mockLockCard).toHaveBeenCalledTimes(locks ? 1 : 0)
      expect(mockCardReplace).toHaveBeenCalledWith({
        cardId: "card-123",
        issue,
        shippingAddress: { ...ROMANIZED_ADDRESS, phoneNumber: PHONE },
      })
    },
  )

  /** The damaged reason keeps the card working until the new one arrives, so going back
   *  from lost to damaged unlocks what the flow locked. */
  it("unlocks the card and asks for a damaged one when the member goes back from lost", async () => {
    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await submitFromDelivery(rendered)

    expect(mockLockCard).toHaveBeenCalledTimes(1)
    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
    expect(mockUnlockCard).toHaveBeenCalledWith("card-123")
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "damaged" }),
    )
  })

  it("doesn't say the card stays locked once going back to damaged unlocked it", async () => {
    mockCardReplace.mockResolvedValueOnce("failed")

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await submitFromDelivery(rendered)

    expect(mockCardReplace).toHaveBeenCalled()
    expect(toastShow).not.toHaveBeenCalled()
  })

  it("stays on the first step, still locked, when the unlock fails", async () => {
    mockUnlockCard.mockResolvedValueOnce(false)

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")

    expect(rendered.getByText("Report card Issue")).toBeTruthy()
    expect(rendered.queryByText("Delivery options")).toBeNull()
  })

  it("locks once when the member goes back from lost to stolen", async () => {
    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Stolen card")
    await pressText(rendered, "Continue")
    await submitFromDelivery(rendered)

    expect(mockLockCard).toHaveBeenCalledTimes(1)
    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "stolen" }),
    )
  })

  /** The member's own freeze isn't the flow's to undo. */
  it("neither locks again nor unlocks a card the member froze before", async () => {
    const frozenCard = { ...PHYSICAL_CARD, status: "LOCKED" }
    mockUseCardData.mockReturnValue({
      card: frozenCard,
      cards: [frozenCard],
      loading: false,
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")

    expect(mockLockCard).not.toHaveBeenCalled()
    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(rendered.getByText("Delivery options")).toBeTruthy()
  })

  it("says the card stays locked when the request fails while the flow's lock holds", async () => {
    mockUseReplaceCardFlow.mockImplementation(flowOnConfirmForDamagedWhileLocked)
    mockUseShippingAddressData.mockReturnValue({
      initialAddress: ADDRESS_ON_FILE,
      kycAddress: ADDRESS_ON_FILE,
      phone: PHONE,
      loading: false,
    })
    mockCardReplace.mockResolvedValueOnce("failed")
    forcePressLayout()

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Force submit")

    expect(mockCardReplace).toHaveBeenCalled()
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          "Your card was locked but the replacement failed. Please contact support for assistance.",
      }),
    )
  })

  /** The options stay tappable while the card is locked or unlocked: what was done
   *  decides the reason. */
  it("asks for the lost card it locked when damaged is tapped while the lock is on its way", async () => {
    let finishLock: (locked: boolean) => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishLock = resolve
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Damaged card")
    await act(async () => finishLock(true))
    await submitFromDelivery(rendered)

    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "lost" }),
    )
  })

  it("asks for the damaged card it unlocked when lost is tapped while the unlock is on its way", async () => {
    let finishUnlock: (unlocked: boolean) => void = () => {}
    mockUnlockCard.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishUnlock = resolve
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Lost card")
    await act(async () => finishUnlock(true))
    await submitFromDelivery(rendered)

    expect(mockLockCard).toHaveBeenCalledTimes(1)
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "damaged" }),
    )
  })

  it("locks once and stops at delivery for a double tap on Continue", async () => {
    let finishLock: (locked: boolean) => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishLock = resolve
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await act(async () => {
      fireEvent.press(rendered.getByText("Continue"))
      fireEvent.press(rendered.getByText("Continue"))
    })
    await act(async () => finishLock(true))

    expect(mockLockCard).toHaveBeenCalledTimes(1)
    expect(rendered.getByText("Delivery options")).toBeTruthy()
    expect(rendered.queryByText("Confirm replacement")).toBeNull()
  })

  it("sends one request for a double tap on Submit", async () => {
    let finish: (outcome: string) => void = () => {}
    mockCardReplace.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await typeAddress(rendered, { line1: "12 Rue Hélène", postalCode: "10001" })
    await pressText(rendered, "Continue")
    await act(async () => {
      fireEvent.press(rendered.getByText("Submit request"))
      fireEvent.press(rendered.getByText("Submit request"))
    })
    await act(async () => finish("requested"))

    expect(mockCardReplace).toHaveBeenCalledTimes(1)
    expect(mockReplace).toHaveBeenCalledTimes(1)
  })
})
