import React from "react"
import { fireEvent, render } from "@testing-library/react-native"

import { QRView } from "@app/screens/receive-bitcoin-screen/qr-view"
import {
  Invoice,
  InvoiceType,
} from "@app/screens/receive-bitcoin-screen/payment/index.types"

/** Mocked at the module the index re-exports, rather than by spreading `react-native`
 *  itself: that spread pulls in the whole index eagerly and the dev-menu TurboModule
 *  throws under jest. */
const mockWindow = { width: 360, height: 800, scale: 2, fontScale: 1 }
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => mockWindow,
}))

jest.mock("@rn-vui/themed", () => ({
  makeStyles: () => () => ({
    container: {},
    errorContainer: {},
    error: {},
    qr: {},
    expiredInvoice: {},
    cantUsePayCode: {},
    cantUsePayCodeText: {},
    logoOverlay: {},
    logoCircle: {},
    logoImage: {},
  }),
  Text: ({ children, ...props }: { children: React.ReactNode; testID?: string }) =>
    React.createElement("Text", props, children),
  useTheme: () => ({
    theme: {
      colors: {
        accent: "#000",
        staticWhite: "#fff",
        surfaceInteractive: "#ccc",
        error: "red",
      },
    },
  }),
}))

jest.mock("react-native-qrcode-svg", () => "QRCode")

jest.mock("@app/assets/logo/blink-logo-icon.png", () => "mocked-logo")

jest.mock("@app/components/animations", () => ({
  usePressScale: () => ({
    scaleValue: { value: 1 },
    pressIn: jest.fn(),
    pressOut: jest.fn(),
  }),
}))

jest.mock("@app/components/atomic/galoy-icon", () => ({
  GaloyIcon: () => null,
}))

jest.mock("@app/components/atomic/galoy-tertiary-button", () => ({
  GaloyTertiaryButton: ({ title, onPress }: { title: string; onPress: () => void }) =>
    React.createElement("Button", { testID: "tertiary-button", onPress }, title),
}))

jest.mock("@app/components/success-animation", () => ({
  SuccessIconAnimation: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      ReceiveScreen: {
        invoiceHasExpired: () => "Invoice expired",
        regenerateInvoiceButtonTitle: () => "Regenerate",
        addressHasExpired: () => "Address expired",
        regenerateAddressButtonTitle: () => "Regenerate address",
        setUsernameToAcceptViaPaycode: () => "Set username to accept via paycode",
        setUsernameButtonTitle: () => "Set username",
        pleaseWaitForConversion: () => "Please wait for conversion",
      },
      common: {
        tryAgain: () => "Try Again",
      },
    },
  }),
}))

jest.mock("../../../app/utils/testProps", () => ({
  testProps: (id: string) => ({ testID: id }),
}))

jest.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Tap: () => ({
      onBegin: jest.fn().mockReturnThis(),
      onEnd: jest.fn().mockReturnThis(),
      onFinalize: jest.fn().mockReturnThis(),
    }),
    Manual: () => ({}),
  },
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}))

jest.mock("react-native-reanimated", () => ({
  runOnJS: (fn: () => void) => fn,
}))

const defaultProps = {
  type: Invoice.Lightning,
  getFullUri: jest.fn(() => "lnbc1test"),
  loading: false,
  completed: false,
  err: "",
  expired: false,
  regenerateInvoiceFn: jest.fn(),
  copyToClipboard: jest.fn(),
  isPayCode: false,
  canUsePayCode: false,
  toggleIsSetLightningAddressModalVisible: jest.fn(),
}

describe("QRView", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockWindow.width = 360
    mockWindow.height = 800
    mockWindow.scale = 2
  })

  /** The code is square, so the window's shorter edge is what it has to fit inside. Taking
   *  the width instead clipped it in landscape, and a clipped QR cannot be scanned. */
  describe("sizing against the window", () => {
    type RenderedNode = {
      type?: string
      props?: { size?: number }
      children?: RenderedNode[] | null
    }

    const findQrSize = (
      node: RenderedNode | RenderedNode[] | null,
    ): number | undefined => {
      if (!node) return undefined
      if (Array.isArray(node)) {
        return node.map(findQrSize).find((size) => size !== undefined)
      }
      if (node.type === "QRCode") return node.props?.size
      return findQrSize(node.children ?? null)
    }

    const renderedQrSize = (): number | undefined => {
      const { toJSON } = render(<QRView {...defaultProps} />)
      return findQrSize(toJSON() as RenderedNode | RenderedNode[] | null)
    }

    it("fills the width in portrait", () => {
      expect(renderedQrSize()).toBe(194)
    })

    it("keeps the portrait size in landscape rather than following the long edge", () => {
      const portrait = renderedQrSize()

      mockWindow.width = 800
      mockWindow.height = 360

      expect(renderedQrSize()).toBe(portrait)
    })

    it("never asks for more than the shorter edge leaves", () => {
      mockWindow.width = 800
      mockWindow.height = 360

      expect(renderedQrSize()).toBeLessThanOrEqual(360)
    })
  })

  it("renders QR code when ready with getFullUri", () => {
    const { getByTestId } = render(<QRView {...defaultProps} />)

    expect(getByTestId("QR-Code")).toBeTruthy()
  })

  it("renders success icon when completed", () => {
    const { getByTestId } = render(<QRView {...defaultProps} completed={true} />)

    expect(getByTestId("Success Icon")).toBeTruthy()
  })

  it("renders loading indicator when loading", () => {
    const { queryByTestId } = render(
      <QRView {...defaultProps} loading={true} getFullUri={undefined} />,
    )

    expect(queryByTestId("QR-Code")).toBeNull()
    expect(queryByTestId("Success Icon")).toBeNull()
  })

  it("renders error message when err is provided", () => {
    const { queryByTestId } = render(
      <QRView {...defaultProps} err="Something went wrong" loading={false} />,
    )

    expect(queryByTestId("QR-Code")).toBeNull()
  })

  describe("an error the request can try again", () => {
    it("offers to try again under the error", () => {
      const retry = jest.fn()
      const { getByText, getByTestId } = render(
        <QRView {...defaultProps} err="Could not load the address" retry={retry} />,
      )
      const button = getByTestId("tertiary-button")

      fireEvent.press(button)

      expect(getByText("Could not load the address")).toBeTruthy()
      expect(button.props.children).toBe("Try Again")
      expect(retry).toHaveBeenCalledTimes(1)
    })

    it("offers no retry while a payment shows over the error", () => {
      const { queryByTestId } = render(
        <QRView {...defaultProps} err="Error" retry={jest.fn()} converting={true} />,
      )

      expect(queryByTestId("tertiary-button")).toBeNull()
    })

    it("offers nothing more when the request can't try again", () => {
      const { queryByTestId } = render(<QRView {...defaultProps} err="Error" />)

      expect(queryByTestId("tertiary-button")).toBeNull()
    })
  })

  it("renders expired state with regenerate button", () => {
    const { getByTestId } = render(
      <QRView {...defaultProps} expired={true} getFullUri={undefined} />,
    )

    expect(getByTestId("tertiary-button")).toBeTruthy()
  })

  const expiredCases: Array<[InvoiceType, string, string]> = [
    [Invoice.Lightning, "Invoice expired", "Regenerate"],
    [Invoice.OnChain, "Address expired", "Regenerate address"],
  ]
  expiredCases.forEach(([type, message, title]) => {
    it(`names what expired on the ${type} page, and regenerates it`, () => {
      const regenerate = jest.fn()
      const { getByText, getByTestId } = render(
        <QRView
          {...defaultProps}
          type={type}
          expired={true}
          getFullUri={undefined}
          regenerateInvoiceFn={regenerate}
        />,
      )

      expect(getByText(message)).toBeTruthy()
      expect(getByTestId("tertiary-button").props.children).toBe(title)
      fireEvent.press(getByTestId("tertiary-button"))
      expect(regenerate).toHaveBeenCalledTimes(1)
    })
  })

  it("renders set username prompt for paycode without username", () => {
    const { getByTestId } = render(
      <QRView
        {...defaultProps}
        isPayCode={true}
        canUsePayCode={false}
        getFullUri={undefined}
      />,
    )

    expect(getByTestId("tertiary-button")).toBeTruthy()
  })

  it("renders QR code for paycode with canUsePayCode", () => {
    const { getByTestId } = render(
      <QRView
        {...defaultProps}
        type={Invoice.PayCode}
        isPayCode={true}
        canUsePayCode={true}
        getFullUri={jest.fn(() => "user@blink.sv")}
      />,
    )

    expect(getByTestId("QR-Code")).toBeTruthy()
  })

  it("calls getFullUri with uppercase true", () => {
    const getFullUri = jest.fn(() => "LNBC1TEST")
    render(<QRView {...defaultProps} getFullUri={getFullUri} />)

    expect(getFullUri).toHaveBeenCalledWith({ uppercase: true })
  })

  it("passes correct ecl config based on type", () => {
    const { rerender } = render(<QRView {...defaultProps} type={Invoice.Lightning} />)

    rerender(<QRView {...defaultProps} type={Invoice.OnChain} />)

    rerender(<QRView {...defaultProps} type={Invoice.PayCode} />)
  })

  it("renders without crashing for OnChain type", () => {
    const { getByTestId } = render(
      <QRView
        {...defaultProps}
        type={Invoice.OnChain}
        getFullUri={jest.fn(() => "bitcoin:bc1qtest")}
      />,
    )

    expect(getByTestId("QR-Code")).toBeTruthy()
  })

  describe("a request that still needs something", () => {
    it("asks for it where the QR goes", () => {
      const { getByText, queryByTestId } = render(
        <QRView {...defaultProps} prompt="Set an amount" />,
      )

      expect(getByText("Set an amount")).toBeTruthy()
      expect(queryByTestId("QR-Code")).toBeNull()
    })

    it("shows a payment as done over the prompt", () => {
      const { getByTestId, queryByText } = render(
        <QRView {...defaultProps} prompt="Set an amount" completed />,
      )

      expect(getByTestId("Success Icon")).toBeTruthy()
      expect(queryByText("Set an amount")).toBeNull()
    })
  })

  describe("a payment on its way", () => {
    it("names the wait in the request's own words", () => {
      const { getByText } = render(
        <QRView {...defaultProps} converting convertingMessage="Adding to your card" />,
      )

      expect(getByText("Adding to your card")).toBeTruthy()
    })

    it("speaks of a conversion when the request names nothing else", () => {
      const { getByText } = render(<QRView {...defaultProps} converting />)

      expect(getByText("Please wait for conversion")).toBeTruthy()
    })
  })
})
