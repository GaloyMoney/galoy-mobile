import React from "react"
import { it } from "@jest/globals"
import { StyleSheet, TouchableOpacity, View } from "react-native"
import { fireEvent, render, screen } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"

import { dark, light } from "@app/rne-theme/colors"
import theme from "@app/rne-theme/theme"
import { SettingsButton } from "@app/screens/settings-screen/button"

const wrap = (children: React.ReactNode, mode: "light" | "dark" = "light") => (
  <ThemeProvider theme={{ ...theme, mode }}>{children}</ThemeProvider>
)

/** The fill sits on RNE's inner View, not on the touchable that carries the testID. */
const fillOf = (title: string) => {
  // Cast: a second copy of @types/react in node_modules makes View's class type clash
  const [inner] = screen.getByTestId(title).findAllByType(View as never)
  return StyleSheet.flatten(inner.props.style).backgroundColor
}

const labelColorOf = (title: string) =>
  StyleSheet.flatten(screen.getByText(title).props.style).color

const activeOpacityOf = () =>
  screen.UNSAFE_getByType(TouchableOpacity as never).props.activeOpacity

describe("SettingsButton", () => {
  it.each([
    ["light", light],
    ["dark", dark],
  ] as const)(
    "rests the critical button on errorBackground and turns it error while pressed, with a readable label (%s)",
    (mode, colors) => {
      render(
        wrap(
          <SettingsButton title="Close account" variant="critical" onPress={jest.fn()} />,
          mode,
        ),
      )

      expect(fillOf("Close account")).toBe(colors.errorBackground)
      expect(labelColorOf("Close account")).toBe(colors.textOnBackground)

      fireEvent(screen.getByTestId("Close account"), "pressIn")
      expect(fillOf("Close account")).toBe(colors.error)
      expect(labelColorOf("Close account")).toBe(colors.textOnBackground)

      fireEvent(screen.getByTestId("Close account"), "pressOut")
      expect(fillOf("Close account")).toBe(colors.errorBackground)
    },
  )

  it("doesn't fade the critical button on press", () => {
    render(
      wrap(
        <SettingsButton title="Close account" variant="critical" onPress={jest.fn()} />,
      ),
    )

    expect(activeOpacityOf()).toBe(1)
  })

  it("keeps the warning button on surfaceInteractive with RNE's default fade when pressed", () => {
    render(wrap(<SettingsButton title="Log out" variant="warning" onPress={jest.fn()} />))

    expect(activeOpacityOf()).toBe(0.3)

    fireEvent(screen.getByTestId("Log out"), "pressIn")
    expect(fillOf("Log out")).toBe(light.surfaceInteractive)
    expect(labelColorOf("Log out")).toBe(light.accent)
  })
})
