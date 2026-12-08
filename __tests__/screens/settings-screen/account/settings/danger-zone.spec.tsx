import React from "react"
import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { fonts } from "@app/rne-theme/fonts"
import theme from "@app/rne-theme/theme"
import { DangerZoneSettings } from "@app/screens/settings-screen/account/settings/danger-zone"

jest.mock("@app/graphql/level-context", () => {
  const actual = jest.requireActual("@app/graphql/level-context")
  return {
    ...actual,
    useLevel: () => ({
      currentLevel: actual.AccountLevel.One,
      isAtLeastLevelOne: true,
      isAtLeastLevelZero: true,
    }),
  }
})

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ activeAccount: { id: "custodial", type: "custodial" } }),
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: { AccountScreen: { dangerZone: () => "Danger zone" } },
  }),
}))

jest.mock("@app/components/atomic/galoy-icon", () => ({ GaloyIcon: () => null }))
jest.mock("@app/screens/settings-screen/self-custodial/delete-account", () => ({
  DeleteAccount: () => null,
}))
jest.mock("@app/screens/settings-screen/account/settings/delete", () => ({
  Delete: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="close-account" />
  },
}))
jest.mock("@app/screens/settings-screen/account/settings/logout", () => ({
  LogOut: () => {
    const { View } = jest.requireActual("react-native")
    return <View testID="log-out" />
  },
}))

describe("DangerZoneSettings", () => {
  it("draws the Danger zone title in the regular face, as the design does", () => {
    const { getByText } = render(
      <ThemeProvider theme={theme}>
        <DangerZoneSettings />
      </ThemeProvider>,
    )

    expect(StyleSheet.flatten(getByText("Danger zone").props.style)).toMatchObject({
      fontFamily: fonts.regular,
    })
  })

  it("holds only Close account for a custodial account, with Log out moved out of it", () => {
    const { getByText, getByTestId, queryByTestId } = render(
      <ThemeProvider theme={theme}>
        <DangerZoneSettings />
      </ThemeProvider>,
    )

    fireEvent.press(getByText("Danger zone"))

    expect(getByTestId("close-account")).toBeTruthy()
    expect(queryByTestId("log-out")).toBeNull()
  })
})
