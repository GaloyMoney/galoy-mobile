import React from "react"
import { StyleSheet, View } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { light as colors } from "@app/rne-theme/colors"
import theme from "@app/rne-theme/theme"
import { SettingsButton } from "@app/screens/settings-screen/button"

const wrap = (children: React.ReactNode) => (
  <ThemeProvider theme={theme}>{children}</ThemeProvider>
)

/** The fill sits on RNE's inner View, not on the touchable that carries the testID. */
const fillOf = (title: string) => {
  // Cast: a second copy of @types/react in node_modules makes View's class type clash
  const [inner] = screen.getByTestId(title).findAllByType(View as never)
  return StyleSheet.flatten(inner.props.style).backgroundColor
}

describe("SettingsButton", () => {
  it("rests the critical button on errorBackground and turns it error while pressed", () => {
    render(
      wrap(
        <SettingsButton title="Close account" variant="critical" onPress={jest.fn()} />,
      ),
    )

    expect(fillOf("Close account")).toBe(colors.errorBackground)

    fireEvent(screen.getByTestId("Close account"), "pressIn")
    expect(fillOf("Close account")).toBe(colors.error)

    fireEvent(screen.getByTestId("Close account"), "pressOut")
    expect(fillOf("Close account")).toBe(colors.errorBackground)
  })

  it("keeps the warning button on surfaceInteractive when pressed", () => {
    render(wrap(<SettingsButton title="Log out" variant="warning" onPress={jest.fn()} />))

    fireEvent(screen.getByTestId("Log out"), "pressIn")
    expect(fillOf("Log out")).toBe(colors.surfaceInteractive)
  })
})
