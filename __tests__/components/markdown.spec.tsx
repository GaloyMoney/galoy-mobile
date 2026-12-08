import React from "react"
import { it } from "@jest/globals"
import { Platform, StyleSheet, TextStyle, ViewStyle } from "react-native"

import { render, screen, within } from "@testing-library/react-native"
import { ThemeProvider } from "@rn-vui/themed"
import type { ReactTestInstance } from "react-test-renderer"

import { Markdown } from "@app/components/markdown"
import { light } from "@app/rne-theme/colors"
import { fonts } from "@app/rne-theme/fonts"
import theme from "@app/rne-theme/theme"

const renderMarkdown = (source: string) =>
  render(
    <ThemeProvider theme={theme}>
      <Markdown testID="markdown">{source}</Markdown>
    </ThemeProvider>,
  )

const styleOf = (text: string): TextStyle =>
  StyleSheet.flatten(screen.getByText(text).props.style)

describe("Markdown", () => {
  const originalOS = Platform.OS

  afterEach(() => {
    Platform.OS = originalOS
  })

  describe("headings", () => {
    it.each([
      ["# Heading", 20],
      ["## Heading", 18],
      ["### Heading", 16],
      ["#### Heading", 16],
    ])("%s draws bold at %ipx", (source, fontSize) => {
      renderMarkdown(source)

      expect(styleOf("Heading")).toMatchObject({
        fontSize,
        lineHeight: 24,
        fontFamily: fonts.bold,
      })
    })

    it("are announced as headers", () => {
      renderMarkdown("# Fees\n\nBody")

      expect(within(screen.getByRole("header")).getByText("Fees")).toBeTruthy()
    })
  })

  it("draws a paragraph in p2", () => {
    renderMarkdown("Body text")

    expect(styleOf("Body text")).toMatchObject({
      fontSize: 16,
      lineHeight: 24,
      fontFamily: fonts.regular,
      color: light.textOnBackground,
    })
  })

  describe("bold and italic", () => {
    beforeEach(() => {
      Platform.OS = "android"
    })

    it("name their face and, on Android, carry no weight or style", () => {
      renderMarkdown("A **bold**, *italic* and ***both*** word")

      expect(styleOf("bold")).toEqual({ fontFamily: fonts.bold })
      expect(styleOf("italic")).toEqual({ fontFamily: fonts.italic })
      expect(styleOf("both")).toEqual({ fontFamily: fonts.boldItalic })
    })

    it("add the italic style on iOS, and never a weight", () => {
      Platform.OS = "ios"
      renderMarkdown("A **bold**, *italic* and ***both*** word")

      expect(styleOf("bold")).toEqual({ fontFamily: fonts.bold })
      expect(styleOf("italic")).toEqual({ fontFamily: fonts.italic, fontStyle: "italic" })
      expect(styleOf("both")).toEqual({
        fontFamily: fonts.boldItalic,
        fontStyle: "italic",
      })
    })

    it("italic inside a heading draws bold italic", () => {
      renderMarkdown("# A *new* fee")

      expect(styleOf("new")).toEqual({ fontFamily: fonts.boldItalic })
    })

    it("leave no Markdown symbols on screen", () => {
      renderMarkdown("Send **all** of it, *today*.")

      expect(screen.getByText("Send all of it, today.")).toBeTruthy()
      expect(screen.queryByText(/\*/)).toBeNull()
    })
  })

  describe("lists", () => {
    it("number from the list's first number", () => {
      renderMarkdown("3. Three\n4. Four")

      expect(screen.getByText("3.")).toBeTruthy()
      expect(screen.getByText("4.")).toBeTruthy()
      expect(screen.getByText("Three")).toBeTruthy()
    })

    it("hang the text beside the marker", () => {
      renderMarkdown("- One\n- Two")

      let row = screen.getByText("One").parent
      while (row && StyleSheet.flatten(row.props.style)?.flexDirection !== "row") {
        row = row.parent
      }

      const [bullet] = within(row as ReactTestInstance).getAllByText("•", {
        includeHiddenElements: true,
      })
      expect(StyleSheet.flatten(bullet.props.style).width).toBe(20)
      expect(styleOf("One")).toMatchObject({ fontSize: 16, lineHeight: 24 })
    })

    it("hide the bullet from screen readers", () => {
      renderMarkdown("- One")

      const bullet = screen.getByText("•", { includeHiddenElements: true })
      expect(bullet.props.accessibilityElementsHidden).toBe(true)
      expect(bullet.props.importantForAccessibility).toBe("no")
    })

    it("mark a nested list with a hollow bullet", () => {
      renderMarkdown("- One\n  - Inner")

      expect(screen.getByText("◦", { includeHiddenElements: true })).toBeTruthy()
      expect(screen.getByText("Inner")).toBeTruthy()
    })

    it("widen the number column for two digits", () => {
      renderMarkdown("9. Nine\n10. Ten")

      expect(styleOf("9.").width).toBe(30)
      expect(styleOf("10.").width).toBe(30)
    })
  })

  describe("quotes", () => {
    it("draw their text in the secondary colour", () => {
      renderMarkdown("> Quoted")

      expect(styleOf("Quoted")).toMatchObject({
        color: light.textSecondary,
        fontSize: 16,
      })
    })

    it("sit behind an accent bar", () => {
      const { toJSON } = renderMarkdown("> Quoted")

      const bars = JSON.stringify(toJSON())
      expect(bars).toContain(`"backgroundColor":"${light.accent}"`)
    })
  })

  describe("links", () => {
    it("show their text only and are not tappable", () => {
      renderMarkdown("Read [the terms](https://blink.sv/terms).")

      const text = screen.getByText("Read the terms.")
      expect(text.props.onPress).toBeUndefined()
      expect(screen.queryByRole("link")).toBeNull()
      expect(screen.queryByText(/https/)).toBeNull()
    })
  })

  it("shows HTML as text", () => {
    renderMarkdown("<script>alert(1)</script>")

    expect(screen.getByText("<script>alert(1)</script>")).toBeTruthy()
  })

  it("spaces blocks one line of body text apart", () => {
    renderMarkdown("One\n\nTwo")

    const root = StyleSheet.flatten(
      screen.getByTestId("markdown").props.style,
    ) as ViewStyle
    expect(root.gap).toBe(24)
  })

  it("draws nothing for empty text", () => {
    renderMarkdown("")

    expect(screen.getByTestId("markdown").children).toHaveLength(0)
  })
})
