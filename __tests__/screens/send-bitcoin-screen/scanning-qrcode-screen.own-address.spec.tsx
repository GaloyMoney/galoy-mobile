import React from "react"
import { Alert } from "react-native"
import { Network as mockSparkNetwork } from "@breeztech/breez-sdk-spark-react-native"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { Network } from "@app/graphql/generated"
import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { ScanningQRCodeScreen } from "@app/screens/send-bitcoin-screen/scanning-qrcode-screen"
import { saveIssuedOnchainAddress } from "@app/self-custodial/storage/onchain-address"
import { recordIssuedOnchainAddress } from "@app/self-custodial/storage/onchain-address-history"

import { ContextForScreen } from "../helper"

/**
 * The scanner with the real destination resolver, reading the record the Receive screen
 * keeps. It catches a scanner that stops handing the connected account to the resolver,
 * which lets the wallet's own address through to the amount step.
 */

let lastReadCode: ((event: { nativeEvent: { codeStringValue: string } }) => void) | null =
  null

jest.mock("react-native-camera-kit", () => {
  const React = jest.requireActual("react")
  return {
    Camera: (props: {
      onReadCode?: (event: { nativeEvent: { codeStringValue: string } }) => void
    }) => {
      lastReadCode = props.onReadCode ?? null
      return React.createElement("Camera")
    },
    CameraType: { Back: "back" },
  }
})

jest.mock("react-native-permissions", () => ({
  check: jest.fn().mockResolvedValue("granted"),
  request: jest.fn().mockResolvedValue("granted"),
  PERMISSIONS: { IOS: { CAMERA: "ios-camera" }, ANDROID: { CAMERA: "android-camera" } },
  RESULTS: { GRANTED: "granted", UNAVAILABLE: "unavailable" },
}))

jest.mock("@app/self-custodial/hooks/use-spark-network", () => ({
  useSparkNetwork: () => mockSparkNetwork.Mainnet,
}))

const mockReplace = jest.fn()
jest.mock("@react-navigation/native", () => {
  const actual = jest.requireActual("@react-navigation/native")
  return {
    ...actual,
    useNavigation: () => ({
      navigate: jest.fn(),
      replace: mockReplace,
      reset: jest.fn(),
      goBack: jest.fn(),
    }),
    useIsFocused: () => true,
  }
})

jest.mock("@app/hooks/use-scan-context", () => ({
  useScanContext: () => ({
    myWalletIds: ["wallet-1"],
    bitcoinNetwork: Network.Mainnet,
    lnurlDomains: [],
  }),
}))

const ACCOUNT_ID = "sc-account-1"
const mockSelfCustodialWallet = jest.fn()
jest.mock("@app/self-custodial/providers/wallet", () => ({
  useSelfCustodialWallet: () => mockSelfCustodialWallet(),
}))

jest.mock("@react-native-clipboard/clipboard", () => ({
  __esModule: true,
  default: { getString: jest.fn().mockResolvedValue("") },
}))

const mockDetect = jest.fn()
jest.mock("rn-qr-generator", () => ({
  __esModule: true,
  default: { detect: (...args: unknown[]) => mockDetect(...args) },
}))

const mockLaunchImageLibrary = jest.fn()
jest.mock("react-native-image-picker", () => ({
  launchImageLibrary: (...args: unknown[]) => mockLaunchImageLibrary(...args),
}))

const mockStore = new Map<string, string>()
jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => mockStore.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStore.set(key, value)
    },
  },
}))

const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {})

/** Synthetic taproot addresses (x-only keys G, 2G and 3G), not anyone's wallet. */
const CURRENT_ADDRESS = "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"
const PREVIOUS_ADDRESS = "bc1pccz8l9zpa47k6vz9gphftsrumpw80rjt3nhnefat4symjhrsnmjsj88cv0"
const EXTERNAL_ADDRESS = "bc1plycg5qvjtrp3qjf5f7zl382j9x6nrjz9sdhenvyxq8c3808qxmusegupjc"

const renderScreen = async () => {
  const screen = render(
    <ContextForScreen>
      <ScanningQRCodeScreen />
    </ContextForScreen>,
  )
  await waitFor(() => expect(lastReadCode).not.toBeNull())
  return screen
}

const fireScan = async (qrPayload: string) => {
  await act(async () => {
    lastReadCode?.({ nativeEvent: { codeStringValue: qrPayload } })
  })
}

describe("ScanningQRCodeScreen: the wallet's own on-chain address", () => {
  let LL: ReturnType<typeof i18nObject>

  beforeAll(() => {
    loadLocale("en")
    LL = i18nObject("en")
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    lastReadCode = null
    mockStore.clear()
    mockSelfCustodialWallet.mockReturnValue({
      sdk: { parse: jest.fn() },
      connectedAccountId: ACCOUNT_ID,
    })
    await recordIssuedOnchainAddress(ACCOUNT_ID, PREVIOUS_ADDRESS)
    await recordIssuedOnchainAddress(ACCOUNT_ID, CURRENT_ADDRESS)
    await saveIssuedOnchainAddress(ACCOUNT_ID, {
      address: CURRENT_ADDRESS,
      depositMarker: null,
    })
  })

  const expectSelfPaymentAlert = () =>
    waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        LL.ScanningQRCodeScreen.invalidTitle(),
        LL.SendBitcoinDestinationScreen.ownOnchainAddress(),
        expect.anything(),
      ),
    )

  it("stops a scanned QR of the current address, written in upper case", async () => {
    await renderScreen()
    await fireScan(`bitcoin:${CURRENT_ADDRESS.toUpperCase()}`)

    await expectSelfPaymentAlert()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it("stops an address Receive handed out before, picked from the gallery", async () => {
    mockLaunchImageLibrary.mockResolvedValue({ assets: [{ uri: "file:///own.png" }] })
    mockDetect.mockResolvedValue({ values: [PREVIOUS_ADDRESS] })

    const screen = await renderScreen()
    await act(async () => {
      fireEvent.press(screen.getByTestId("open-gallery"))
    })

    await expectSelfPaymentAlert()
    expect(mockReplace).not.toHaveBeenCalled()
  })

  it("lets an address that isn't the wallet's through to the amount step", async () => {
    await renderScreen()
    await fireScan(EXTERNAL_ADDRESS)

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("sendBitcoinDetails", {
        paymentDestination: expect.objectContaining({ valid: true }),
      }),
    )
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it("lets the address through while the SDK has no account to read it under", async () => {
    mockSelfCustodialWallet.mockReturnValue({
      sdk: { parse: jest.fn() },
      connectedAccountId: null,
    })

    await renderScreen()
    await fireScan(CURRENT_ADDRESS)

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("sendBitcoinDetails", expect.anything()),
    )
  })
})
