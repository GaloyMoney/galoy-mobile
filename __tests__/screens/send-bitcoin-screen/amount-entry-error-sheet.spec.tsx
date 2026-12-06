import React from "react"
import { act, fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@rn-vui/themed"

import TypesafeI18n from "@app/i18n/i18n-react"
import theme from "@app/rne-theme/theme"
import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import {
  AmountEntryErrorSheet,
  LnurlInvoiceError,
} from "@app/screens/send-bitcoin-screen/amount-entry/amount-entry-error-sheet"

type SheetProps = {
  isVisible: boolean
  onClose: () => void
  title: string
  body: React.ReactNode
  primaryLabel: string
  onPrimaryPress: () => void
  onHidden?: () => void
}

/** What the sheet was last asked to show; its own behaviour has a spec of its own. */
let mockSheet: SheetProps
jest.mock("@app/components/error-msg-bottom-sheet", () => ({
  ErrorMsgBottomSheet: (props: SheetProps) => {
    mockSheet = props
    return null
  },
}))

const mockStartOver = jest.fn()
jest.mock("@app/screens/send-bitcoin-screen/hooks/use-review-exits", () => ({
  useReviewExits: () => ({ startOver: mockStartOver }),
}))

/** The contact options as last asked for; the modal has a spec of its own. */
let mockContact: { isVisible: boolean; toggleModal: () => void }
jest.mock("@app/components/contact-modal/contact-modal", () => ({
  __esModule: true,
  SupportChannels: { Faq: "faq", StatusPage: "statusPage", Email: "email" },
  default: (props: { isVisible: boolean; toggleModal: () => void }) => {
    mockContact = props
    return null
  },
}))

jest.mock("@app/hooks", () => ({
  useAppConfig: () => ({ appConfig: { galoyInstance: { name: "Blink" } } }),
}))

const mockNavigate = jest.fn()
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate }),
}))

loadLocale("en")
const LL = i18nObject("en")

type Props = React.ComponentProps<typeof AmountEntryErrorSheet>

const noErrors: Props = {
  lnurlError: undefined,
  limitMessage: undefined,
  limitLink: undefined,
  selfPaymentMessage: undefined,
  feeError: undefined,
  canSetAmount: true,
  reopenRequest: 0,
  onRetryLimits: undefined,
  onRetry: undefined,
  onChangeAmount: jest.fn(),
}

const wrap = (children: React.ReactNode) => (
  <ThemeProvider theme={theme}>
    <TypesafeI18n locale="en">{children}</TypesafeI18n>
  </ThemeProvider>
)

const renderSheet = (props: Partial<Props> = {}) => {
  const ui = (next: Partial<Props>) =>
    wrap(<AmountEntryErrorSheet {...noErrors} {...next} />)
  const { rerender } = render(ui(props))
  return { rerender: (next: Partial<Props>) => rerender(ui(next)) }
}

const press = () => act(() => mockSheet.onPrimaryPress())

/** The body as the sheet draws it, for one that carries a link. */
const renderBody = () => render(wrap(mockSheet.body))

const unreachable: LnurlInvoiceError = {
  title: "Couldn't reach the recipient",
  message: "Their wallet did not answer.",
  canRetry: true,
}

describe("AmountEntryErrorSheet", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("stays hidden while nothing has failed", () => {
    renderSheet()

    expect(mockSheet.isVisible).toBe(false)
  })

  describe("over the daily limit (A3)", () => {
    const limitMessage = "Over by $100.00. To increase your limit, <link>Upgrade</link>"

    it("opens on its own with Change amount", () => {
      renderSheet({ limitMessage })

      expect(mockSheet).toMatchObject({
        isVisible: true,
        title: LL.SendBitcoinScreen.problemSheetTitle(),
        primaryLabel: LL.SendBitcoinConfirmationScreen.changeAmount(),
      })
      expect(renderBody().getByText("Upgrade")).toBeTruthy()
    })

    /** blink-wip#2357, Figma 17226:68092: Level Zero and One raise the limit by upgrading. */
    it("closes and opens Account settings on Upgrade", () => {
      const onChangeAmount = jest.fn()
      renderSheet({ limitMessage, limitLink: "upgrade", onChangeAmount })

      fireEvent.press(renderBody().getByRole("link", { name: "Upgrade" }))
      act(() => mockSheet.onHidden?.())

      expect(mockNavigate).toHaveBeenCalledWith("accountScreen")
      expect(mockContact.isVisible).toBe(false)
      expect(mockSheet.isVisible).toBe(false)
      expect(onChangeAmount).not.toHaveBeenCalled()
    })

    /** blink-wip#2357: Level Two and Three have no upgrade left, so support raises it. */
    it("closes and opens the contact options on Contact support", () => {
      const onChangeAmount = jest.fn()
      renderSheet({
        limitMessage:
          "Over by $100.00. To increase your limit, <link>Contact support</link>",
        limitLink: "support",
        onChangeAmount,
      })
      expect(mockContact.isVisible).toBe(false)

      fireEvent.press(renderBody().getByRole("link", { name: "Contact support" }))

      // Not alongside the close: only once the sheet's window has gone.
      expect(mockContact.isVisible).toBe(false)
      expect(mockSheet.isVisible).toBe(false)
      act(() => mockSheet.onHidden?.())

      expect(mockContact.isVisible).toBe(true)
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(onChangeAmount).not.toHaveBeenCalled()

      act(() => mockContact.toggleModal())
      expect(mockContact.isVisible).toBe(false)
    })

    it("offers Cancel, which starts the send over, when the payment carries its amount", () => {
      const onChangeAmount = jest.fn()
      renderSheet({ limitMessage, onChangeAmount, canSetAmount: false })

      expect(mockSheet.primaryLabel).toBe(LL.common.cancel())
      press()

      expect(mockStartOver).toHaveBeenCalledTimes(1)
      expect(onChangeAmount).not.toHaveBeenCalled()
      expect(mockSheet.isVisible).toBe(false)
    })

    it("closes and empties the amount on Change amount", () => {
      const onChangeAmount = jest.fn()
      renderSheet({ limitMessage, limitLink: "support", onChangeAmount })

      press()
      act(() => mockSheet.onHidden?.())
      expect(mockContact.isVisible).toBe(false)

      expect(onChangeAmount).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    it("stays closed while the amount stays over, and opens again on the next crossing", () => {
      const { rerender } = renderSheet({ limitMessage })
      act(() => mockSheet.onClose())

      rerender({ limitMessage })
      expect(mockSheet.isVisible).toBe(false)

      rerender({ limitMessage: undefined })
      rerender({ limitMessage })
      expect(mockSheet.isVisible).toBe(true)
    })
  })

  describe("an invoice request that failed on Next (L1–L3)", () => {
    it("shows the request's own title and message", () => {
      renderSheet({ lnurlError: unreachable, onRetry: jest.fn() })

      expect(mockSheet).toMatchObject({
        isVisible: true,
        title: unreachable.title,
        body: unreachable.message,
      })
    })

    it("repeats Next on Try again when retrying is safe", () => {
      const onRetry = jest.fn()
      renderSheet({ lnurlError: unreachable, onRetry })

      expect(mockSheet.primaryLabel).toBe(LL.SendBitcoinConfirmationScreen.tryAgain())
      press()

      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    /** L3: asking the same service again could only bring another wrong invoice. */
    it("starts the send over on Change destination when retrying is unsafe", () => {
      const onRetry = jest.fn()
      renderSheet({ lnurlError: { ...unreachable, canRetry: false }, onRetry })

      expect(mockSheet.primaryLabel).toBe(LL.SendBitcoinScreen.changeDestination())
      press()

      expect(onRetry).not.toHaveBeenCalled()
      expect(mockStartOver).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    it("offers Change destination when the screen has no retry to give", () => {
      renderSheet({ lnurlError: unreachable })

      expect(mockSheet.primaryLabel).toBe(LL.SendBitcoinScreen.changeDestination())
    })
  })

  describe("a daily limit that could not be read", () => {
    it("says so and reads it again on Try again", () => {
      const onRetryLimits = jest.fn()
      renderSheet({ onRetryLimits })

      expect(mockSheet).toMatchObject({
        isVisible: true,
        body: LL.SendBitcoinScreen.limitsUnavailable(),
        primaryLabel: LL.SendBitcoinConfirmationScreen.tryAgain(),
      })
      press()

      expect(onRetryLimits).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    it("opens again when the new read fails too", async () => {
      let answer: () => void = () => {}
      const onRetryLimits = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            answer = resolve
          }),
      )
      renderSheet({ onRetryLimits })

      press()
      expect(mockSheet.isVisible).toBe(false)

      await act(async () => answer())
      expect(mockSheet).toMatchObject({
        isVisible: true,
        body: LL.SendBitcoinScreen.limitsUnavailable(),
      })
    })

    it("opens again when the new read rejects", async () => {
      const onRetryLimits = jest.fn(() => Promise.reject(new Error("still unavailable")))
      renderSheet({ onRetryLimits })

      await act(async () => press())

      expect(mockSheet.isVisible).toBe(true)
    })
  })

  describe("an on-chain address of the sending wallet (#4261)", () => {
    const selfPaymentMessage = "This address belongs to this wallet."

    it("starts the send over on Change destination", () => {
      renderSheet({ selfPaymentMessage })

      expect(mockSheet.primaryLabel).toBe(LL.SendBitcoinScreen.changeDestination())
      press()

      expect(mockStartOver).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    it("stays closed when only the amount changes", () => {
      const { rerender } = renderSheet({ selfPaymentMessage })
      act(() => mockSheet.onClose())

      rerender({ selfPaymentMessage, onChangeAmount: jest.fn() })

      expect(mockSheet.isVisible).toBe(false)
    })
  })

  describe("a self-custodial fee quote that failed (blink-wip#2357)", () => {
    const networkError = {
      message: LL.SendBitcoinScreen.sdkNetworkError(),
      canRetry: true,
      attempt: 1,
    }
    const genericError = {
      message: LL.SendBitcoinScreen.sdkGenericError(),
      canRetry: false,
      attempt: 1,
    }

    it("repeats Next on Try again after a network error", () => {
      const onRetry = jest.fn()
      renderSheet({ feeError: networkError, onRetry })

      expect(mockSheet).toMatchObject({
        isVisible: true,
        body: networkError.message,
        primaryLabel: LL.SendBitcoinConfirmationScreen.tryAgain(),
      })
      press()

      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(mockSheet.isVisible).toBe(false)
    })

    it("empties the amount on Change amount after any other failure", () => {
      const onChangeAmount = jest.fn()
      renderSheet({ feeError: genericError, onRetry: jest.fn(), onChangeAmount })

      expect(mockSheet.primaryLabel).toBe(LL.SendBitcoinConfirmationScreen.changeAmount())
      press()

      expect(onChangeAmount).toHaveBeenCalledTimes(1)
    })

    it("offers Cancel instead when the payment carries its amount", () => {
      renderSheet({ feeError: genericError, canSetAmount: false })

      expect(mockSheet.primaryLabel).toBe(LL.common.cancel())
      press()

      expect(mockStartOver).toHaveBeenCalledTimes(1)
    })

    it("stays closed while the same failure stands, though it is passed in anew", () => {
      const { rerender } = renderSheet({ feeError: networkError })
      act(() => mockSheet.onClose())

      rerender({ feeError: { ...networkError } })

      expect(mockSheet.isVisible).toBe(false)
    })

    /** A fast failure can land in the same render as the retry: only its count tells it
     *  from the one that was closed. */
    it("opens again when a retry fails the same way, with nothing between them", () => {
      const { rerender } = renderSheet({ feeError: networkError, onRetry: jest.fn() })
      press()

      rerender({ feeError: { ...networkError, attempt: networkError.attempt + 1 } })

      expect(mockSheet.isVisible).toBe(true)
    })
  })

  describe("a tap on the line under the amount", () => {
    it("shows a closed sheet again", () => {
      const limitMessage = "Over the limit"
      const { rerender } = renderSheet({ limitMessage })
      act(() => mockSheet.onClose())
      expect(mockSheet.isVisible).toBe(false)

      rerender({ limitMessage, reopenRequest: 1 })

      expect(mockSheet.isVisible).toBe(true)
    })

    it("shows nothing once the error is gone", () => {
      const { rerender } = renderSheet({ limitMessage: "Over the limit" })
      act(() => mockSheet.onClose())

      rerender({ reopenRequest: 1 })

      expect(mockSheet.isVisible).toBe(false)
    })
  })

  describe("several errors at once", () => {
    const everything: Partial<Props> = {
      lnurlError: unreachable,
      onRetry: jest.fn(),
      onRetryLimits: jest.fn(),
      limitMessage: "Over the limit",
      selfPaymentMessage: "Your own address",
      feeError: { message: "Fee failed", canRetry: true, attempt: 1 },
    }

    it("leads with the failed invoice request", () => {
      renderSheet(everything)

      expect(mockSheet.body).toBe(unreachable.message)
    })

    it("then the unread limit, then the limit, then the address, then the fee", () => {
      const { rerender } = renderSheet({ ...everything, lnurlError: undefined })
      expect(mockSheet.body).toBe(LL.SendBitcoinScreen.limitsUnavailable())

      rerender({ ...everything, lnurlError: undefined, onRetryLimits: undefined })
      expect(renderBody().getByText("Over the limit")).toBeTruthy()

      rerender({ selfPaymentMessage: "Your own address", feeError: everything.feeError })
      expect(mockSheet.body).toBe("Your own address")

      rerender({ feeError: everything.feeError })
      expect(mockSheet.body).toBe("Fee failed")
    })
  })
})
