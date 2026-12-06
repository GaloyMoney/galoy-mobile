import { it } from "@jest/globals"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { PhoneCodeChannelType } from "@app/graphql/generated"
import {
  ErrorType,
  RequestPhoneCodeStatus,
  useRequestPhoneCodeRegistration,
} from "@app/screens/phone-auth-screen/request-phone-code-registration"

type MockDeviceLocation = { countryCode: string | undefined; loading: boolean }
let mockDeviceLocation: MockDeviceLocation = { countryCode: undefined, loading: false }
const mockUseDeviceLocation = jest.fn<MockDeviceLocation, [unknown]>(
  () => mockDeviceLocation,
)
jest.mock("@app/hooks/use-device-location", () => ({
  __esModule: true,
  default: (options?: unknown) => mockUseDeviceLocation(options),
}))

const mockRegisterPhone = jest.fn(async (_options: unknown) => ({
  data: { userPhoneRegistrationInitiate: { errors: [] } },
}))
jest.mock("@app/graphql/generated", () => ({
  PhoneCodeChannelType: { Sms: "SMS", Whatsapp: "WHATSAPP", Telegram: "TELEGRAM" },
  useUserPhoneRegistrationInitiateMutation: () => [mockRegisterPhone],
  useSupportedCountriesQuery: () => ({
    data: {
      globals: {
        supportedCountries: [
          { id: "SV", supportedAuthChannels: ["SMS"] },
          { id: "US", supportedAuthChannels: ["SMS", "WHATSAPP"] },
          { id: "GM", supportedAuthChannels: ["SMS", "WHATSAPP"] },
        ],
      },
    },
    loading: false,
  }),
}))

jest.mock("@app/hooks", () => ({
  useAppConfig: () => ({
    appConfig: { galoyInstance: { authUrl: "https://auth.test" } },
    saveToken: jest.fn(),
  }),
}))

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: jest.fn() }),
}))

describe("useRequestPhoneCodeRegistration — country detection settle", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDeviceLocation = { countryCode: undefined, loading: false }
  })

  it("stays loading while detection is in flight", () => {
    mockDeviceLocation = { countryCode: undefined, loading: true }

    const { result } = renderHook(() => useRequestPhoneCodeRegistration())

    expect(result.current.status).toBe(RequestPhoneCodeStatus.LoadingCountryCode)
  })

  it("seeds the detected country and advances to input", async () => {
    mockDeviceLocation = { countryCode: "US", loading: false }

    const { result } = renderHook(() => useRequestPhoneCodeRegistration())

    await waitFor(() => {
      expect(result.current.status).toBe(RequestPhoneCodeStatus.InputtingPhoneNumber)
    })
    expect(result.current.phoneInputInfo?.countryCode).toBe("US")
  })

  it("detects as a custodial flow so an active Anon account does not block it", () => {
    renderHook(() => useRequestPhoneCodeRegistration())

    expect(mockUseDeviceLocation).toHaveBeenCalledWith({ isCustodialFlow: true })
  })

  it("still advances to input when detection settles without a country", async () => {
    mockDeviceLocation = { countryCode: undefined, loading: false }

    const { result } = renderHook(() => useRequestPhoneCodeRegistration())

    await waitFor(() => {
      expect(result.current.status).toBe(RequestPhoneCodeStatus.InputtingPhoneNumber)
    })
  })

  it("does not drag a later flow status back to input when detection re-settles", async () => {
    mockDeviceLocation = { countryCode: "SV", loading: false }

    const { result, rerender } = renderHook(() => useRequestPhoneCodeRegistration())

    await waitFor(() => {
      expect(result.current.status).toBe(RequestPhoneCodeStatus.InputtingPhoneNumber)
    })

    act(() => {
      result.current.setStatus(RequestPhoneCodeStatus.RequestingCode)
    })
    mockDeviceLocation = { countryCode: "US", loading: false }
    rerender({})

    expect(result.current.status).toBe(RequestPhoneCodeStatus.RequestingCode)
    expect(result.current.phoneInputInfo?.countryCode).toBe("SV")
  })
})

// Gambia moved mobile numbers from 7 to 9 digits on 2026-09-04 by putting an
// operator prefix (Africell 87, QCell 83, Comium 86) in front of the old number.
// Both forms run in parallel for now.
describe("useRequestPhoneCodeRegistration — Gambian (+220) numbers", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockDeviceLocation = { countryCode: "GM", loading: false }
  })

  const submit = async (phoneNumber: string) => {
    const { result } = renderHook(() => useRequestPhoneCodeRegistration())
    await waitFor(() => {
      expect(result.current.status).toBe(RequestPhoneCodeStatus.InputtingPhoneNumber)
    })
    act(() => {
      result.current.setPhoneNumber(phoneNumber)
    })
    await act(async () => {
      await result.current.userSubmitPhoneNumber(PhoneCodeChannelType.Whatsapp)
    })
    return result
  }

  it.each([
    ["877012345", "+220877012345"],
    ["833012345", "+220833012345"],
    ["866012345", "+220866012345"],
    ["7012345", "+2207012345"],
  ])("requests a code for %s as %s", async (input, expected) => {
    const result = await submit(input)

    expect(result.current.error).toBeUndefined()
    expect(result.current.validatedPhoneNumber).toBe(expected)
    expect(mockRegisterPhone).toHaveBeenCalledWith({
      variables: { input: { phone: expected, channel: PhoneCodeChannelType.Whatsapp } },
    })
  })

  it("still rejects a +220 number that is too short", async () => {
    const result = await submit("70123")

    expect(result.current.error).toBe(ErrorType.InvalidPhoneNumberError)
    expect(mockRegisterPhone).not.toHaveBeenCalled()
  })
})
