import React from "react"
import { it } from "@jest/globals"
import { Pressable, Text } from "react-native"
import { render, fireEvent, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"

import {
  forgetFlowLock,
  PREVIOUS_DECISION_WAIT_MS,
} from "@app/screens/card-screen/replace-card-screens/hooks/use-replace-card-flow"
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
/** The reader the screen hands the lock hook, to read a lost answer back. */
let mockLockCardReader: (cardId: string) => Promise<string | undefined> = async () =>
  undefined

const PHYSICAL_CARD = { id: "card-123", cardType: "PHYSICAL" }

/** The card's status as blink-card has it: the lock and the unlock change it, and the
 *  screen reads it from the cache and fresh from blink-card. */
let mockCardStatus = "ACTIVE"
let mockFreshCardStatus: string | null = null
const mockRefetchCards = jest.fn()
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
  useLockCard: (reader: typeof mockLockCardReader) => {
    mockLockCardReader = reader
    return {
      lockCard: mockLockCard,
      unlockCard: mockUnlockCard,
      loading: false,
    }
  },
  useReplaceCardFlow: (...args: unknown[]) => mockUseReplaceCardFlow(...args),
}))

const { useReplaceCardFlow: actualUseReplaceCardFlow } = jest.requireActual(
  "@app/screens/card-screen/replace-card-screens/hooks",
)

jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  CardType: { Virtual: "VIRTUAL", Physical: "PHYSICAL" },
}))

let mockRouteCardId = "card-123"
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
    useRoute: () => ({ params: { cardId: mockRouteCardId } }),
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
  mockRouteCardId = "card-123"
  /** What the flow knows of its lock outlives a screen, so each test starts clean. */
  forgetFlowLock(mockRouteCardId)
  mockCardStatus = "ACTIVE"
  mockFreshCardStatus = null
  mockLockCard.mockImplementation(async () => {
    mockCardStatus = "LOCKED"
    return "done"
  })
  mockUnlockCard.mockImplementation(async () => {
    mockCardStatus = "ACTIVE"
    return "done"
  })
  /** As Apollo does, a fresh read also writes what it reads into the cache. */
  mockRefetchCards.mockImplementation(async () => {
    mockCardStatus = mockFreshCardStatus ?? mockCardStatus
    return {
      data: {
        me: {
          defaultAccount: { cards: [{ id: mockRouteCardId, status: mockCardStatus }] },
        },
      },
    }
  })
  mockUseReplaceCardFlow.mockImplementation(actualUseReplaceCardFlow)
  mockUseCardData.mockImplementation(() => {
    const card = { ...PHYSICAL_CARD, status: mockCardStatus }
    return { card, cards: [card], loading: false, refetch: mockRefetchCards }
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
      mockLockCard.mockResolvedValueOnce("failed")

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
    mockUnlockCard.mockResolvedValueOnce("failed")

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
    mockRouteCardId = "card-frozen"
    mockCardStatus = "LOCKED"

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
    mockCardStatus = "LOCKED"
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

  /** The reasons are off while the card is locked or unlocked, and what was done
   *  decides the reason. */
  it("asks for the lost card it locked when damaged is tapped while the lock is on its way", async () => {
    let finishLock: () => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishLock = () => {
            mockCardStatus = "LOCKED"
            resolve("done")
          }
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Damaged card")
    await act(async () => finishLock())
    await submitFromDelivery(rendered)

    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "lost" }),
    )
  })

  it("asks for the damaged card it unlocked when lost is tapped while the unlock is on its way", async () => {
    let finishUnlock: () => void = () => {}
    mockUnlockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishUnlock = () => {
            mockCardStatus = "ACTIVE"
            resolve("done")
          }
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Lost card")
    await act(async () => finishUnlock())
    await submitFromDelivery(rendered)

    expect(mockLockCard).toHaveBeenCalledTimes(1)
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "damaged" }),
    )
  })

  /** A freeze made on another device after the screen loaded is read fresh before the
   *  lock, so the flow never takes it for its own. */
  it("leaves a card frozen elsewhere since the screen opened as the member left it", async () => {
    mockFreshCardStatus = "LOCKED"

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    mockCardStatus = "LOCKED"
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")

    expect(mockLockCard).not.toHaveBeenCalled()
    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(rendered.getByText("Delivery options")).toBeTruthy()
  })

  /** A card not activated yet isn't locked, so the flow never turns it on. */
  it("doesn't lock a card not activated yet", async () => {
    mockCardStatus = "NOT_ACTIVATED"

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")

    expect(mockLockCard).not.toHaveBeenCalled()
    expect(rendered.getByText("Delivery options")).toBeTruthy()
  })

  /** The lock hook reads a lost answer back with the status blink-card has now. */
  it("hands the lock hook a reader of the card's fresh status", async () => {
    mockFreshCardStatus = "LOCKED"

    await renderReplaceScreen()

    await expect(mockLockCardReader("card-123")).resolves.toBe("LOCKED")
  })

  it("reads no status when blink-card can't be reached", async () => {
    mockRefetchCards.mockRejectedValue(new Error("Network error"))

    await renderReplaceScreen()

    await expect(mockLockCardReader("card-123")).resolves.toBeUndefined()
  })

  /** A lost card whose status can't be read at all is still locked, never left usable. */
  it("locks a card whose status can't be read", async () => {
    mockUseCardData.mockImplementation(() => ({
      card: undefined,
      cards: undefined,
      loading: false,
      refetch: mockRefetchCards,
    }))
    mockRefetchCards.mockRejectedValue(new Error("Network error"))

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")

    expect(mockLockCard).toHaveBeenCalledWith("card-123")
  })

  /** A lock whose answer was lost and that couldn't be read back is found on the next try,
   *  and kept as the flow's, so damaged can still undo it. */
  it("takes a lock it couldn't confirm as its own once the card reads locked", async () => {
    mockLockCard.mockImplementationOnce(async () => {
      mockFreshCardStatus = "LOCKED"
      return "unconfirmed"
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    expect(rendered.queryByText("Delivery options")).toBeNull()

    await pressText(rendered, "Continue")
    expect(rendered.getByText("Delivery options")).toBeTruthy()
    expect(mockLockCard).toHaveBeenCalledTimes(1)

    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
  })

  /** The flow's lock counts only while the card reads locked: one unlocked since, here
   *  or elsewhere, has no lock of the flow's left to undo. */
  it("doesn't unlock a card that reads unlocked although the flow locked it earlier", async () => {
    mockRouteCardId = "card-unlocked-elsewhere"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    mockCardStatus = "ACTIVE"
    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")

    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** After a lock it couldn't confirm, the next try reads the card first, whatever reason
   *  it's for: a lock that landed is the flow's, so damaged undoes it. */
  it("unlocks a lock it couldn't confirm when the member then picks damaged", async () => {
    mockLockCard.mockImplementationOnce(async () => {
      mockFreshCardStatus = "LOCKED"
      return "unconfirmed"
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await submitFromDelivery(rendered)

    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
    expect(mockCardReplace).toHaveBeenCalledWith(
      expect.objectContaining({ issue: "damaged" }),
    )
  })

  /** An unlock it couldn't confirm that landed leaves no lock of the flow's, so lost locks
   *  the card again. */
  it("locks again after an unlock it couldn't confirm when the member picks lost", async () => {
    mockUnlockCard.mockImplementationOnce(async () => {
      mockFreshCardStatus = "ACTIVE"
      return "unconfirmed"
    })

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    await goBack()
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")

    expect(mockLockCard).toHaveBeenCalledTimes(2)
    expect(rendered.getByText("Delivery options")).toBeTruthy()
  })

  it("stays on the first step while a change it couldn't confirm still can't be read", async () => {
    mockRouteCardId = "card-unconfirmed-unread"
    mockLockCard.mockImplementationOnce(async () => "unconfirmed")

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")
    mockRefetchCards.mockRejectedValue(new Error("Network error"))
    await pressText(rendered, "Damaged card")
    await pressText(rendered, "Continue")

    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(rendered.getByText("Report card Issue")).toBeTruthy()
    expect(toastShow).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Could not update card status" }),
    )
  })
})

/** The flow's lock outlives the screen: leaving and coming back, a lock or unlock still on
 *  its way, a change it couldn't confirm, and taps while it's busy. */
describe("ReplaceCardScreen lock across visits", () => {
  beforeEach(resetMocks)

  afterEach(async () => {
    jest.restoreAllMocks()
    await flushEffects()
  })

  /** The cards are fetched fresh when the screen opens: while they load, the flow's lock
   *  from an earlier visit is kept, not taken for gone. */
  it("keeps its lock from an earlier visit while the cards load again", async () => {
    mockRouteCardId = "card-loading"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    let isLoading = true
    mockUseCardData.mockImplementation(() => {
      if (isLoading)
        return {
          card: undefined,
          cards: undefined,
          loading: true,
          refetch: mockRefetchCards,
        }
      const card = { ...PHYSICAL_CARD, status: mockCardStatus }
      return { card, cards: [card], loading: false, refetch: mockRefetchCards }
    })
    const second = await renderReplaceScreen()
    isLoading = false
    second.rerender(
      <ContextForScreen>
        <ReplaceCardScreen />
      </ContextForScreen>,
    )
    await flushEffects()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")

    expect(mockUnlockCard).toHaveBeenCalledWith("card-loading")
  })

  /** A lock of the flow's on a card unlocked since is gone: lost locks it again. */
  it("locks again a card unlocked since its earlier lock", async () => {
    mockRouteCardId = "card-relocked"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    mockCardStatus = "ACTIVE"
    const second = await renderReplaceScreen()
    await pressText(second, "Lost card")
    await pressText(second, "Continue")

    expect(mockLockCard).toHaveBeenCalledTimes(2)
  })

  /** A lock of the flow's that the member undid elsewhere is gone, so a later freeze of
   *  theirs is never unlocked. */
  it("forgets its lock once the card is seen unlocked", async () => {
    mockRouteCardId = "card-undone"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    mockCardStatus = "ACTIVE"
    const unlockedSince = await renderReplaceScreen()
    unlockedSince.unmount()

    mockCardStatus = "LOCKED"
    const frozenAgain = await renderReplaceScreen()
    await pressText(frozenAgain, "Damaged card")
    await pressText(frozenAgain, "Continue")

    expect(mockUnlockCard).not.toHaveBeenCalled()
  })

  /** Leaving the screen after the lock and coming back still knows the lock is the
   *  flow's, so damaged unlocks it. */
  it("unlocks its own lock after the screen is left and opened again", async () => {
    mockRouteCardId = "card-reopened"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")

    expect(mockUnlockCard).toHaveBeenCalledWith("card-reopened")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** A lock still on its way when the member leaves lands after they come back: the
   *  new screen waits for it, so damaged then finds the flow's lock and undoes it. */
  it("waits for a lock still on its way from a screen left since, and unlocks it for damaged", async () => {
    mockRouteCardId = "card-late-lock"
    let finishLock: () => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishLock = () => {
            mockCardStatus = "LOCKED"
            resolve("done")
          }
        }),
    )
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")
    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(second.queryByText("Delivery options")).toBeNull()

    await act(async () => finishLock())

    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
    expect(mockUnlockCard).toHaveBeenCalledWith("card-late-lock")
    expect(mockCardStatus).toBe("ACTIVE")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** The other way round: an unlock still on its way lands after the member comes back
   *  and picks lost, which then locks the card again. */
  it("waits for an unlock still on its way from a screen left since, and locks again for lost", async () => {
    mockRouteCardId = "card-late-unlock"
    let finishUnlock: () => void = () => {}
    mockUnlockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishUnlock = () => {
            mockCardStatus = "ACTIVE"
            resolve("done")
          }
        }),
    )
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    await goBack()
    await pressText(first, "Damaged card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Lost card")
    await pressText(second, "Continue")
    expect(mockLockCard).toHaveBeenCalledTimes(1)

    await act(async () => finishUnlock())

    expect(mockLockCard).toHaveBeenCalledTimes(2)
    expect(mockCardStatus).toBe("LOCKED")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** After an unlock that lands from a screen left since, the status read before it is
   *  out of date: a lost card that then can't be read is locked, never left usable. */
  it("locks a lost card that can't be read after an unlock lands from a screen left since", async () => {
    mockRouteCardId = "card-late-unlock-unread"
    let finishUnlock: () => void = () => {}
    mockUnlockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishUnlock = () => {
            mockCardStatus = "ACTIVE"
            resolve("done")
          }
        }),
    )
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    await goBack()
    await pressText(first, "Damaged card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Lost card")
    await pressText(second, "Continue")
    mockRefetchCards.mockRejectedValue(new Error("Network error"))
    await act(async () => finishUnlock())

    expect(mockLockCard).toHaveBeenCalledTimes(2)
    expect(mockCardStatus).toBe("LOCKED")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** The member froze the card on the dashboard while the flow's lock was on its way: the
   *  freeze is theirs, so damaged never unlocks it. */
  it("leaves a card the member froze while the flow's lock was on its way", async () => {
    mockRouteCardId = "card-frozen-meanwhile"
    let finishLock: () => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishLock = () => {
            mockCardStatus = "LOCKED"
            resolve("done")
          }
        }),
    )
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    forgetFlowLock("card-frozen-meanwhile")
    await act(async () => finishLock())

    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")

    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** A lock whose answer was lost and that couldn't be read back is still the flow's to
   *  check after the member leaves and comes back: the card reading locked then is the
   *  flow's lock, not a freeze of theirs, so damaged undoes it, once. */
  it("unlocks a lock it couldn't confirm after the screen is left and opened again", async () => {
    mockRouteCardId = "card-unconfirmed-reopened"
    mockLockCard.mockImplementationOnce(async () => {
      mockFreshCardStatus = "LOCKED"
      return "unconfirmed"
    })
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    expect(first.queryByText("Delivery options")).toBeNull()
    first.unmount()

    mockCardStatus = "LOCKED"
    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")

    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
    expect(mockUnlockCard).toHaveBeenCalledWith("card-unconfirmed-reopened")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  it("turns the reasons off while the card is being locked", async () => {
    let finishLock: () => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishLock = () => {
            mockCardStatus = "LOCKED"
            resolve("done")
          }
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await pressText(rendered, "Continue")

    const damaged = rendered.getByRole("radio", { name: /Damaged card/ })
    expect(damaged.props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    )

    await act(async () => finishLock())
  })

  it("locks once and stops at delivery for a double tap on Continue", async () => {
    let finishLock: () => void = () => {}
    mockLockCard.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishLock = () => {
            mockCardStatus = "LOCKED"
            resolve("done")
          }
        }),
    )

    const rendered = await renderReplaceScreen()
    await pressText(rendered, "Lost card")
    await act(async () => {
      fireEvent.press(rendered.getByText("Continue"))
      fireEvent.press(rendered.getByText("Continue"))
    })
    await act(async () => finishLock())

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

/** A lock, an unlock or a read the network never answers: the screen opened again goes
 *  on after the wait, reading the card fresh only when the stuck decision sent a change. */
describe("ReplaceCardScreen after a request that never answers", () => {
  beforeEach(() => {
    resetMocks()
    /** Only the wait is faked: rendering settles on the real immediates. */
    jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] })
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await flushEffects()
  })

  const waitOutThePreviousDecision = () =>
    act(async () => {
      jest.advanceTimersByTime(PREVIOUS_DECISION_WAIT_MS)
    })

  it("reads the card fresh after a lock that never answered, and unlocks it for damaged", async () => {
    mockRouteCardId = "card-hung-lock"
    mockLockCard.mockImplementationOnce(() => new Promise<string>(() => {}))
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    mockFreshCardStatus = "LOCKED"
    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")
    expect(mockUnlockCard).not.toHaveBeenCalled()
    await waitOutThePreviousDecision()

    expect(mockUnlockCard).toHaveBeenCalledTimes(1)
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  /** A fresh read that answers only when the test says so. */
  const holdNextRead = () => {
    let answer: (status: string) => void = () => {}
    mockRefetchCards.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = (status) =>
            resolve({
              data: {
                me: { defaultAccount: { cards: [{ id: mockRouteCardId, status }] } },
              },
            })
        }),
    )
    return (status: string) => act(async () => answer(status))
  }

  /** A decision the next one stopped waiting for sends nothing once its read answers: a
   *  late unlock would leave the lost card the member then reported usable. */
  it("sends no unlock from a damaged decision the next one stopped waiting for", async () => {
    mockRouteCardId = "card-overtaken-unlock"
    mockLockCard.mockImplementationOnce(async () => {
      mockCardStatus = "LOCKED"
      mockFreshCardStatus = "LOCKED"
      return "unconfirmed"
    })
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    const answerRead = holdNextRead()
    await pressText(first, "Damaged card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Lost card")
    await pressText(second, "Continue")
    await waitOutThePreviousDecision()
    expect(second.getByText("Delivery options")).toBeTruthy()
    await answerRead("LOCKED")

    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(mockCardStatus).toBe("LOCKED")
  })

  /** Nor a late lock, which would leave the card the member then reported damaged
   *  locked. */
  it("sends no lock from a lost decision the next one stopped waiting for", async () => {
    mockRouteCardId = "card-overtaken-lock"
    const answerRead = holdNextRead()
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")
    await waitOutThePreviousDecision()
    expect(second.getByText("Delivery options")).toBeTruthy()
    await answerRead("ACTIVE")

    expect(mockLockCard).not.toHaveBeenCalled()
    expect(mockCardStatus).toBe("ACTIVE")
  })

  /** The member froze the card on the dashboard while the flow's read was on its way: the
   *  card is theirs now, so the flow sends nothing. */
  it("sends no unlock once the member freezes the card during the flow's read", async () => {
    mockRouteCardId = "card-frozen-during-read"
    mockLockCard.mockImplementationOnce(async () => "unconfirmed")
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    const answerRead = holdNextRead()
    await pressText(first, "Damaged card")
    await pressText(first, "Continue")
    first.unmount()

    mockCardStatus = "LOCKED"
    forgetFlowLock("card-frozen-during-read")
    await answerRead("LOCKED")

    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(mockCardStatus).toBe("LOCKED")
  })

  /** An unlock that landed but never answered is read fresh, so lost locks the card again
   *  even while the screen still shows it locked. */
  it("reads the card fresh after an unlock that never answered, and locks it again for lost", async () => {
    mockRouteCardId = "card-hung-unlock"
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    await goBack()
    mockUnlockCard.mockImplementationOnce(() => {
      mockFreshCardStatus = "ACTIVE"
      return new Promise<string>(() => {})
    })
    await pressText(first, "Damaged card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Lost card")
    await pressText(second, "Continue")
    await waitOutThePreviousDecision()

    expect(mockLockCard).toHaveBeenCalledTimes(2)
    expect(mockCardStatus).toBe("LOCKED")
    expect(second.getByText("Delivery options")).toBeTruthy()
  })

  it("leaves a card the member froze when the stuck decision only read it", async () => {
    mockRouteCardId = "card-hung-read"
    mockCardStatus = "LOCKED"
    mockRefetchCards.mockImplementationOnce(() => new Promise(() => {}))
    const first = await renderReplaceScreen()
    await pressText(first, "Lost card")
    await pressText(first, "Continue")
    first.unmount()

    const second = await renderReplaceScreen()
    await pressText(second, "Damaged card")
    await pressText(second, "Continue")
    await waitOutThePreviousDecision()

    expect(mockLockCard).not.toHaveBeenCalled()
    expect(mockUnlockCard).not.toHaveBeenCalled()
    expect(second.getByText("Delivery options")).toBeTruthy()
  })
})
