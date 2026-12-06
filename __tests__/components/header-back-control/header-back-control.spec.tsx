import React from "react"
import { Image, Platform, StyleProp, StyleSheet, Text, ViewStyle } from "react-native"
import { fireEvent, render, waitFor } from "@testing-library/react-native"
import { HeaderHeightContext } from "@react-navigation/elements"
import { ThemeProvider } from "@rn-vui/themed"

import TypesafeI18n from "@app/i18n/i18n-react"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { fonts } from "@app/rne-theme/fonts"
import theme from "@app/rne-theme/theme"
import {
  HeaderBackExtentContext,
  headerBackControl,
  HeaderBackOverlay,
  InvisibleBackButton,
} from "@app/components/header-back-control/header-back-control"

import {
  DefaultTheme as navigationDefaultTheme,
  ThemeProvider as NavigationThemeProvider,
} from "@react-navigation/native"
import { NativeStackHeaderBackProps } from "@react-navigation/native-stack"

/* Guards the contract documented on headerBackControl: what `headerLeft` receives must
 * be a render function that calls no hooks of its own (#4176). */

const mockGoBack = jest.fn()

/* Everything but useNavigation stays real, which is what lets these tests render
 * react-navigation's own ThemeProvider. A jest.spyOn on the module would be narrower
 * still, but react-navigation v7 ships ESM only: its exports transpile to
 * non-configurable getters and spying on one throws "Cannot redefine property". */
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ goBack: mockGoBack }),
}))

/** The status bar's height, which the overlay pads its row below. */
const TOP_INSET = 24
const PORTRAIT_INSETS = { top: TOP_INSET, bottom: 0, left: 0, right: 0 }
let mockInsets = PORTRAIT_INSETS
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => mockInsets,
}))

loadLocale("en")

const BACK_BUTTON_LABEL = "Go back"

const originalPlatformOS = Platform.OS

const headerProps: NativeStackHeaderBackProps = { canGoBack: true }

const backButtonStyle = (button: { props: { style?: StyleProp<ViewStyle> } }) =>
  StyleSheet.flatten(button.props.style)

/* HeaderBackButton reads react-navigation's own theme, which normally comes from the
 * NavigationContainer the header lives in. */
const withProviders = (element: React.ReactNode) => (
  <NavigationThemeProvider value={navigationDefaultTheme}>
    <ThemeProvider theme={theme}>{element}</ThemeProvider>
  </NavigationThemeProvider>
)

const renderHeaderLeft = (element: React.ReactNode) => render(withProviders(element))

/* Stands in for native-stack's useHeaderConfigProps: it calls hooks of its own and then
 * invokes `headerLeft` inline in the same body, which is what makes a hook called by the
 * render function land on this fiber. */
const HeaderConfigHost = ({
  headerLeft,
}: {
  headerLeft: (props: NativeStackHeaderBackProps) => React.ReactNode
}) => {
  React.useState(0)

  return <>{headerLeft(headerProps)}</>
}

describe("headerBackControl", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    Object.defineProperty(Platform, "OS", {
      configurable: true,
      value: originalPlatformOS,
    })
  })

  it("returns an element instead of invoking the button component", () => {
    const element = headerBackControl()(headerProps)

    expect(React.isValidElement(element)).toBe(true)
  })

  it("goes back when the themed button is pressed", async () => {
    const { getByLabelText } = renderHeaderLeft(headerBackControl()(headerProps))

    fireEvent.press(getByLabelText(BACK_BUTTON_LABEL))

    // HeaderBackButton defers its onPress to the next frame.
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1))
  })

  it("runs the screen's own way out, instead of going back, when it hands one", async () => {
    const onPress = jest.fn()
    const { getByLabelText } = renderHeaderLeft(
      headerBackControl({ onPress })(headerProps),
    )

    fireEvent.press(getByLabelText(BACK_BUTTON_LABEL))

    await waitFor(() => expect(onPress).toHaveBeenCalledTimes(1))
    expect(mockGoBack).not.toHaveBeenCalled()
  })

  /* The crash #4176 fixed: the KYC webview (webview.tsx) and the account-delete flow
   * (delete.tsx) both hand `setOptions` a headerLeft that calls no hooks, so whatever this
   * control puts there first must not call any either. */
  it("survives a screen replacing the header with a hookless render", () => {
    const { rerender } = render(
      withProviders(<HeaderConfigHost headerLeft={headerBackControl()} />),
    )

    expect(() =>
      rerender(withProviders(<HeaderConfigHost headerLeft={() => null} />)),
    ).not.toThrow()
  })

  it("keeps going back allowed when the route carries no canGoBack param", () => {
    const { getByLabelText } = renderHeaderLeft(
      headerBackControl({ canGoBack: undefined })(headerProps),
    )

    expect(getByLabelText(BACK_BUTTON_LABEL)).toBeTruthy()
  })

  /* The onboarding screens flip this through setParams while the screen stays mounted
   * (root-navigator.tsx:993, :1001), so the header has to swap controls mid-life. */
  it("drops the back button when the route turns canGoBack off", () => {
    const { queryByLabelText, rerender } = render(
      withProviders(<HeaderConfigHost headerLeft={headerBackControl()} />),
    )

    rerender(
      withProviders(
        <HeaderConfigHost headerLeft={headerBackControl({ canGoBack: false })} />,
      ),
    )

    expect(queryByLabelText(BACK_BUTTON_LABEL)).toBeNull()
  })

  /* #4181: native-stack passes canGoBack false on the first screen of a stack with no
   * stack behind it, where goBack() has nowhere to go. */
  describe("on the first screen of a stack", () => {
    const rootHeaderProps: NativeStackHeaderBackProps = { canGoBack: false }

    it("renders the invisible placeholder instead of an arrow that does nothing", () => {
      const element = headerBackControl()(rootHeaderProps)

      expect((element as React.ReactElement).type).toBe(InvisibleBackButton)
    })

    it("keeps the arrow out of the accessibility tree", () => {
      const { queryByLabelText } = renderHeaderLeft(headerBackControl()(rootHeaderProps))

      expect(queryByLabelText(BACK_BUTTON_LABEL)).toBeNull()
    })

    it("keeps the arrow when the screen hands its own way out", async () => {
      const onPress = jest.fn()
      const { getByLabelText } = renderHeaderLeft(
        headerBackControl({ onPress })(rootHeaderProps),
      )

      fireEvent.press(getByLabelText(BACK_BUTTON_LABEL))

      await waitFor(() => expect(onPress).toHaveBeenCalledTimes(1))
    })

    it("still hides the arrow when the screen refuses a back press", () => {
      const element = headerBackControl({ canGoBack: false, onPress: jest.fn() })(
        rootHeaderProps,
      )

      expect((element as React.ReactElement).type).toBe(InvisibleBackButton)
    })
  })

  it("passes the header's own props through to the button", () => {
    const { getByLabelText } = renderHeaderLeft(
      headerBackControl()({ ...headerProps, label: "Settings" }),
    )

    // HeaderBackButton builds its accessibility label from the one the header supplies.
    expect(getByLabelText("Settings, back")).toBeTruthy()
  })

  /* With no tint from the header, HeaderBackButton passes an undefined tint to its icon,
   * which drops the icon's own default and draws the raw black glyph. */
  it("tints the arrow with the theme foreground when the header gives no tint", () => {
    const rendered = renderHeaderLeft(headerBackControl()(headerProps))

    expect(rendered.UNSAFE_getByType(Image).props.tintColor).toBe(
      theme.lightColors?.textOnBackground,
    )
  })

  it("keeps the tint a header supplies", () => {
    const rendered = renderHeaderLeft(
      headerBackControl()({ ...headerProps, tintColor: "#123456" }),
    )

    expect(rendered.UNSAFE_getByType(Image).props.tintColor).toBe("#123456")
  })

  /* headerBackTitleStyle only reaches the native back item, which this control replaces,
   * so the label HeaderBackButton draws has to name the face itself. It also renders
   * hidden copies to measure, so every one is checked. */
  it("draws the iOS back label in the regular face", () => {
    const { getAllByText } = renderHeaderLeft(
      headerBackControl()({ ...headerProps, label: "Settings" }),
    )

    const labels = getAllByText("Settings", { includeHiddenElements: true })
    expect(labels.length).toBeGreaterThan(0)
    labels.forEach((label) => {
      expect(StyleSheet.flatten(label.props.style)).toMatchObject({
        fontFamily: fonts.regular,
      })
    })
  })

  it("renders the invisible placeholder when going back is not allowed", () => {
    const element = headerBackControl({ canGoBack: false })(headerProps)

    expect((element as React.ReactElement).type).toBe(InvisibleBackButton)
  })

  it("keeps the placeholder out of the accessibility tree", () => {
    const { queryByLabelText } = renderHeaderLeft(
      headerBackControl({ canGoBack: false })(headerProps),
    )

    // It only holds the header slot, so a screen reader must never announce it.
    expect(queryByLabelText(BACK_BUTTON_LABEL)).toBeNull()
  })

  /** The query above passes on either platform's prop alone, so it can't tell that one is
   *  missing. Each screen reader reads only its own, so each is asserted by name. */
  it("hides the placeholder from VoiceOver and from TalkBack, each by its own prop", () => {
    const { getByLabelText } = renderHeaderLeft(
      headerBackControl({ canGoBack: false })(headerProps),
    )

    let placeholder = getByLabelText(BACK_BUTTON_LABEL, { includeHiddenElements: true })
    while (placeholder.props.pointerEvents !== "none" && placeholder.parent) {
      placeholder = placeholder.parent
    }

    expect(placeholder.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    })
  })

  /* Both cases assert the correction this component owns, not the final on-screen
   * position: HeaderBackButton's own platform styles are frozen when its module loads,
   * so they stay on the iOS branch whatever this test does to Platform. */
  it("adds no inset correction on iOS", () => {
    const { getByLabelText } = renderHeaderLeft(headerBackControl()(headerProps))

    expect(backButtonStyle(getByLabelText(BACK_BUTTON_LABEL))).toMatchObject({
      marginLeft: 0,
    })
  })

  it("pulls the button left on Android, where the native header adds its own inset", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })

    const { getByLabelText } = renderHeaderLeft(headerBackControl()(headerProps))

    // -10 for the native inset only: the touch box below grows right, never by a
    // negative margin, and the title follows it with no margin of its own.
    expect(backButtonStyle(getByLabelText(BACK_BUTTON_LABEL))).toMatchObject({
      marginLeft: -10,
      marginRight: 0,
    })
  })

  /** The Android press is a borderless 40dp ripple clipped to the button's box. In the
   *  default ~30dp box it showed as a rounded square; the 48dp header touch box shows
   *  the whole circle. */
  it("gives the Android button the header touch box, which the press ripple fits in", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })

    const { getByLabelText } = renderHeaderLeft(headerBackControl()(headerProps))

    expect(backButtonStyle(getByLabelText(BACK_BUTTON_LABEL))).toMatchObject({
      width: 48,
      height: 48,
    })
  })

  it("leaves the iOS button its own size, where the press is a fade, not a ripple", () => {
    const { getByLabelText } = renderHeaderLeft(headerBackControl()(headerProps))

    const style = backButtonStyle(getByLabelText(BACK_BUTTON_LABEL))
    expect(style.width).toBeUndefined()
    expect(style.height).toBeUndefined()
  })
})

/** Stands in for the default header on the send amount step, whose hero rises into the
 *  header's band (blink-wip#2354). */
describe("HeaderBackOverlay", () => {
  const SCREEN_TEST_ID = "screen-under-overlay"

  /** Reads back what the overlay hands the screen, as the details screen does. */
  const HeaderHeightReadout = () => (
    <Text testID={SCREEN_TEST_ID}>{React.useContext(HeaderHeightContext)}</Text>
  )

  const renderOverlay = () =>
    render(
      withProviders(
        <TypesafeI18n locale="en">
          <HeaderBackOverlay>
            <HeaderHeightReadout />
          </HeaderBackOverlay>
        </TypesafeI18n>,
      ),
    )

  const setPlatform = (os: typeof Platform.OS) =>
    Object.defineProperty(Platform, "OS", { configurable: true, value: os })

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    setPlatform(originalPlatformOS)
  })

  it("hands the screen the native header's height on Android: status bar plus 56", () => {
    setPlatform("android")
    const { getByTestId } = renderOverlay()

    expect(getByTestId(SCREEN_TEST_ID).props.children).toBe(TOP_INSET + 56)
  })

  it("hands the screen the native header's height on iOS: status bar plus 44", () => {
    setPlatform("ios")
    const { getByTestId } = renderOverlay()

    expect(getByTestId(SCREEN_TEST_ID).props.children).toBe(TOP_INSET + 44)
  })

  it("draws the default back control, which goes back when pressed", async () => {
    const { getByLabelText } = renderOverlay()

    fireEvent.press(getByLabelText(BACK_BUTTON_LABEL))

    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1))
  })

  /** native-stack hands headerLeft the back title, which iOS draws beside the arrow. */
  it("gives the iOS control the back label native-stack gives it", () => {
    setPlatform("ios")
    const { getAllByText } = renderOverlay()

    expect(getAllByText("Back").length).toBeGreaterThan(0)
  })

  it("puts the row on the native header's leading inset, under the status bar", () => {
    setPlatform("android")
    const { getByLabelText } = renderOverlay()

    const ancestors = []
    for (let at = getByLabelText(BACK_BUTTON_LABEL).parent; at; at = at.parent) {
      ancestors.push(StyleSheet.flatten(at.props.style) ?? {})
    }
    expect(ancestors).toContainEqual(
      expect.objectContaining({ height: 56, paddingStart: 16, alignItems: "center" }),
    )
    expect(ancestors).toContainEqual(
      expect.objectContaining({ position: "absolute", top: 0, paddingTop: TOP_INSET }),
    )
  })

  /** Turned on its side, a phone can put a cutout or its navigation bar at either side.
   *  The screen's content keeps inside both, so the row does as well. */
  it("keeps the row inside the side insets of a phone turned on its side", () => {
    mockInsets = { top: 0, bottom: 21, left: 32, right: 48 }
    try {
      const { getByLabelText } = renderOverlay()

      const ancestors = []
      for (let at = getByLabelText(BACK_BUTTON_LABEL).parent; at; at = at.parent) {
        ancestors.push(StyleSheet.flatten(at.props.style) ?? {})
      }
      expect(ancestors).toContainEqual(
        expect.objectContaining({
          position: "absolute",
          paddingLeft: 32,
          paddingRight: 48,
        }),
      )
    } finally {
      mockInsets = PORTRAIT_INSETS
    }
  })

  /** A native header takes every touch in its band; here only the arrow does. */
  it("lets every touch but the arrow's through to the screen", () => {
    const { getByLabelText } = renderOverlay()

    const passThrough = []
    for (let at = getByLabelText(BACK_BUTTON_LABEL).parent; at; at = at.parent) {
      const style = StyleSheet.flatten(at.props.style) ?? {}
      if (style.position === "absolute" || style.height === 44) {
        passThrough.push(at.props.pointerEvents)
      }
    }
    expect(passThrough.length).toBeGreaterThanOrEqual(2)
    expect(new Set(passThrough)).toEqual(new Set(["box-none"]))
  })

  /** Rendered before the screen, so a screen reader meets it first, as it does the native
   *  header; raised over it, so it draws on top. */
  it("comes before the screen in reading order and draws over it", () => {
    const { toJSON } = renderOverlay()

    const container = toJSON() as {
      children: { props: { style?: StyleProp<ViewStyle>; testID?: string } }[]
    }
    const [overlay, content] = container.children
    expect(StyleSheet.flatten(overlay.props.style)).toEqual(
      expect.objectContaining({ position: "absolute", zIndex: 1 }),
    )
    expect(content.props.testID).toBe(SCREEN_TEST_ID)
  })
})

/** On a short phone the send amount step's caption rises level with the arrow, so it has
 *  to know how far the control reaches (blink-wip#2354). */
describe("HeaderBackExtentContext", () => {
  const EXTENT_TEST_ID = "back-extent"

  const ExtentReadout = () => (
    <Text testID={EXTENT_TEST_ID}>{React.useContext(HeaderBackExtentContext)}</Text>
  )

  const renderOverlay = () =>
    render(
      withProviders(
        <TypesafeI18n locale="en">
          <HeaderBackOverlay>
            <ExtentReadout />
          </HeaderBackOverlay>
        </TypesafeI18n>,
      ),
    )

  /** The view the overlay measures: the nearest one above the control that listens for
   *  its layout. */
  const measuredBox = (
    button: ReturnType<ReturnType<typeof render>["getByLabelText"]>,
  ) => {
    for (let at = button.parent; at; at = at.parent) if (at.props.onLayout) return at
    throw new Error("no measured box above the back control")
  }

  const layOut = (
    view: ReturnType<ReturnType<typeof render>["getByLabelText"]>,
    width: number,
  ) =>
    fireEvent(view, "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width, height: 48 } },
    })

  afterEach(() => {
    Object.defineProperty(Platform, "OS", {
      configurable: true,
      value: originalPlatformOS,
    })
  })

  it("reads 0 outside an overlay", () => {
    const { getByTestId } = render(<ExtentReadout />)

    expect(getByTestId(EXTENT_TEST_ID).props.children).toBe(0)
  })

  it("reads 0 until the control has been laid out", () => {
    const { getByTestId } = renderOverlay()

    expect(getByTestId(EXTENT_TEST_ID).props.children).toBe(0)
  })

  /** The 48 touch box, less the -10 that pulls it onto the arrow's spot, past the
   *  toolbar's 16 inset: the far edge of the box sits 54 in. */
  it("reaches the far edge of the control past Android's 16 inset", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
    const { getByLabelText, getByTestId } = renderOverlay()

    layOut(measuredBox(getByLabelText(BACK_BUTTON_LABEL)), 48 - 10)

    expect(getByTestId(EXTENT_TEST_ID).props.children).toBe(54)
  })

  /** iOS draws the back label beside the arrow, so its reach follows the label's length. */
  it("takes in the iOS back label past the navigation bar's 8 inset", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "ios" })
    const { getByLabelText, getByTestId } = renderOverlay()

    layOut(measuredBox(getByLabelText(BACK_BUTTON_LABEL)), 70)

    expect(getByTestId(EXTENT_TEST_ID).props.children).toBe(78)
  })

  /** The reach counts from the safe area's edge, as the screen's side padding does, so a
   *  side inset moves the control and the content in step and leaves the reach as it is. */
  it("reaches as far past a side inset as it does without one", () => {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "android" })
    mockInsets = { top: 0, bottom: 21, left: 32, right: 0 }
    try {
      const { getByLabelText, getByTestId } = renderOverlay()

      layOut(measuredBox(getByLabelText(BACK_BUTTON_LABEL)), 48 - 10)

      expect(getByTestId(EXTENT_TEST_ID).props.children).toBe(54)
    } finally {
      mockInsets = PORTRAIT_INSETS
    }
  })

  it("lets touches past the measured box through as well", () => {
    const { getByLabelText } = renderOverlay()

    expect(measuredBox(getByLabelText(BACK_BUTTON_LABEL)).props.pointerEvents).toBe(
      "box-none",
    )
  })
})
