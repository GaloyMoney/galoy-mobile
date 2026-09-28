import React from "react"
import { render, screen, fireEvent } from "@testing-library/react-native"

import { MoveToNonCustodialSetting } from "@app/screens/settings-screen/settings/account-move-to-noncustodial"
import { AccountType } from "@app/types/wallet"

const mockNavigate = jest.fn()
const mockActiveAccount = jest.fn()

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate }),
}))

let mockFeatureFlags = {
  nonCustodialEnabled: true,
  remoteConfigReady: true,
  isNonCustodialFlagSettled: true,
}

jest.mock("@app/config/feature-flags-context", () => ({
  ...jest.requireActual("@app/config/feature-flags-context"),
  useFeatureFlags: () => mockFeatureFlags,
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ activeAccount: mockActiveAccount() }),
}))

jest.mock("@app/screens/account-migration/hooks", () => ({
  ...jest.requireActual("@app/screens/account-migration/hooks"),
}))

let mockMigrationCompleted = false
jest.mock("@app/screens/account-migration/hooks/use-migration-lock", () => ({
  useMigrationLock: () => ({ isCompleted: mockMigrationCompleted }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      AccountMigration: {
        moveToNonCustodial: () => "Move to self-custodial",
      },
    },
  }),
}))

jest.mock("@app/screens/settings-screen/row", () => ({
  SettingsRow: ({ title, action }: { title: string; action: () => void }) => {
    const { Text } = jest.requireActual("react-native")
    return (
      <Text testID="settings-row" onPress={action}>
        {title}
      </Text>
    )
  },
}))

describe("MoveToNonCustodialSetting", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockActiveAccount.mockReturnValue({ type: AccountType.Custodial })
    mockFeatureFlags = {
      nonCustodialEnabled: true,
      remoteConfigReady: true,
      isNonCustodialFlagSettled: true,
    }
    mockMigrationCompleted = false
  })

  it("renders for custodial accounts", () => {
    render(<MoveToNonCustodialSetting />)

    expect(screen.getByTestId("settings-row")).toBeTruthy()
  })

  it("does not render for self-custodial accounts", () => {
    mockActiveAccount.mockReturnValue({ type: AccountType.SelfCustodial })

    render(<MoveToNonCustodialSetting />)

    expect(screen.queryByTestId("settings-row")).toBeNull()
  })

  it("renders when no active account", () => {
    mockActiveAccount.mockReturnValue(undefined)

    render(<MoveToNonCustodialSetting />)

    expect(screen.getByTestId("settings-row")).toBeTruthy()
  })

  it("routes every entry through the migration dispatcher instead of deciding resume here", () => {
    render(<MoveToNonCustodialSetting />)

    fireEvent.press(screen.getByTestId("settings-row"))

    expect(mockNavigate).toHaveBeenCalledWith("accountMigrationEntry")
  })

  it("hides the entry while the self-custodial kill-switch is off", () => {
    mockFeatureFlags = {
      nonCustodialEnabled: false,
      remoteConfigReady: true,
      isNonCustodialFlagSettled: true,
    }

    render(<MoveToNonCustodialSetting />)

    expect(screen.queryByTestId("settings-row")).toBeNull()
  })

  /** Nothing is left to move once the migration completed: the row would only lead into a
   *  flow the server refuses to start again. */
  it("hides the entry once the migration completed", () => {
    mockMigrationCompleted = true

    render(<MoveToNonCustodialSetting />)

    expect(screen.queryByTestId("settings-row")).toBeNull()
  })
})
