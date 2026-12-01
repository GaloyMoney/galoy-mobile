import React from "react"
import {
  BackHandler,
  Dimensions,
  Modal,
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { getAnimatedStyle } from "react-native-reanimated"
import {
  fireGestureHandler,
  getByGestureTestId,
} from "react-native-gesture-handler/jest-utils"
import type { PanGesture } from "react-native-gesture-handler"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"

import {
  BOTTOM_OVERHANG,
  BottomSheet,
  CLOSE_DURATION_MS,
  PAN_TEST_ID,
  SCRIM_TEST_ID,
} from "@app/components/bottom-sheet"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { light } from "@app/rne-theme/colors"

import { animatedHeightOf, translateYOf } from "../../helpers/bottom-sheet"
import { ContextForScreen } from "../../screens/helper"

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))

// `useScrollViewOffset` measures a real scroll view through an animated ref,
// which never resolves under jest — every run logs "animatedRef is not
// initialized" and the value stays 0, so the pan's scroll-versus-drag guard is
// unreachable without standing in for it. Only that one hook is replaced; the
// rest of reanimated is the real thing, since gesture-handler is built on it.
//
// The guard reads the offset once per drag update, so a test lists one reading
// per update and the last one holds for everything after.
let mockScrollReads: number[] = [0]
const mockScrollOffset = {
  get value() {
    return (
      (mockScrollReads.length > 1 ? mockScrollReads.shift() : mockScrollReads[0]) ?? 0
    )
  },
}
const scrollReads = (...values: number[]) => {
  mockScrollReads = values
}

/**
 * Long enough for a dismissal to have finished. `onClose` is called from the
 * slide-out's completion rather than from the release, so "it did not close"
 * only means anything once the slide-out has had its time.
 */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, CLOSE_DURATION_MS + 100)
    })
  })

/**
 * On a device a flag written from JS reaches the UI thread first: a read in the
 * same tick still returns the old value. Under jest a shared value is a plain
 * box, so a test that needs that lag turns this on and gets boolean shared
 * values whose writes land a microtask later.
 */
let mockLagFlags = false
jest.mock("react-native-reanimated", () => {
  const actual = jest.requireActual("react-native-reanimated")
  const { useRef } = jest.requireActual("react")
  return {
    __esModule: true,
    ...actual,
    useScrollViewOffset: () => mockScrollOffset,
    useSharedValue: (initial: unknown) => {
      const real = actual.useSharedValue(initial)
      const lagged = useRef(null)
      if (!mockLagFlags || typeof initial !== "boolean") return real
      if (!lagged.current) {
        let seen = initial
        lagged.current = {
          get value() {
            return seen
          },
          set value(next: boolean) {
            Promise.resolve().then(() => {
              seen = next
            })
          },
        }
      }
      return lagged.current
    },
  }
})

const SHEET_TEST_ID = "sheet"

type SheetProps = React.ComponentProps<typeof BottomSheet>

const sheetElement = (props: Partial<SheetProps> = {}) => {
  // `heightRatio` belongs to the modal presentation alone — inline the layout
  // gives the sheet its height — and the props are a union on `presentation`,
  // so it is only defaulted where it means something. The cast is what a
  // spread of a `Partial` over a discriminated union costs; the two shapes
  // above it are the real ones.
  const base = { testID: SHEET_TEST_ID, isVisible: true, onClose: jest.fn() }
  const withDefaults = (
    props.presentation === "inline"
      ? { ...base, ...props }
      : { ...base, heightRatio: 0.6, ...props }
  ) as SheetProps

  return (
    <ContextForScreen>
      <BottomSheet {...withDefaults}>
        <Text>content</Text>
      </BottomSheet>
    </ContextForScreen>
  )
}

const renderSheet = (props: Partial<SheetProps> = {}) => render(sheetElement(props))

const dragAway = () =>
  act(async () => {
    fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
      { translationY: 0, velocityY: 0 },
      { translationY: 200, velocityY: 0 },
      { state: 5, translationY: 200, velocityY: 0 },
    ])
  })

beforeEach(() => {
  jest.clearAllMocks()
  loadLocale("en")
  // At the top of its list, which is where every test that does not say
  // otherwise expects to find it.
  scrollReads(0)
})

describe("BottomSheet", () => {
  it("draws what it was given", async () => {
    const { getByText } = renderSheet()

    await waitFor(() => expect(getByText("content")).toBeTruthy())
  })

  it("holds the header above the scroll, so it stays put as the content moves", async () => {
    const { getByTestId, getByText } = renderSheet({
      header: <Text>title</Text>,
      headerTestID: "sheet-header",
    })

    await waitFor(() => expect(getByText("title")).toBeTruthy())
    // Inside the header region rather than loose among the children.
    expect(getByTestId("sheet-header")).toBeTruthy()
  })

  it("renders nothing where the header would be when it has none", async () => {
    const { queryByTestId, getByText } = renderSheet({ headerTestID: "sheet-header" })

    await waitFor(() => expect(getByText("content")).toBeTruthy())
    expect(queryByTestId("sheet-header")).toBeNull()
  })

  it("closes when the scrim behind it is pressed", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    // Hidden from screen readers, which close the sheet with their escape gesture.
    const scrim = () => getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true })
    await waitFor(() => expect(scrim()).toBeTruthy())
    fireEvent.press(scrim())

    expect(onClose).toHaveBeenCalled()
  })

  // Each platform reads its own prop: VoiceOver skips `accessibilityElementsHidden`,
  // TalkBack skips `importantForAccessibility`. Either alone hides it in a test.
  it("hides the scrim from VoiceOver and TalkBack alike, as no control of its own", async () => {
    const { getByTestId } = renderSheet()

    const scrim = () => getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true })
    await waitFor(() => expect(scrim()).toBeTruthy())

    expect(scrim().props.accessibilityElementsHidden).toBe(true)
    expect(scrim().props.importantForAccessibility).toBe("no-hide-descendants")
    expect(scrim().props.accessibilityRole).toBeUndefined()
    expect(scrim().props.accessibilityLabel).toBeUndefined()
  })

  it("keeps a screen reader inside the sheet", async () => {
    const { getByTestId } = renderSheet()

    await waitFor(() => expect(getByTestId(SHEET_TEST_ID)).toBeTruthy())
    expect(getByTestId(SHEET_TEST_ID).props.accessibilityViewIsModal).toBe(true)
  })

  it("outlines the top and both sides unless told the top edge only", async () => {
    const { getByTestId } = renderSheet()

    await waitFor(() => expect(getByTestId(SHEET_TEST_ID)).toBeTruthy())
    const sheet = StyleSheet.flatten(getByTestId(SHEET_TEST_ID).props.style)
    expect(sheet.borderWidth).toBe(1)
    expect(sheet.borderLeftWidth).not.toBe(0)
    expect(sheet.borderRightWidth).not.toBe(0)
  })

  it("dims what is behind it with the scrim token", async () => {
    const { getByTestId } = renderSheet()

    const press = () => getByTestId(SCRIM_TEST_ID, { includeHiddenElements: true })
    await waitFor(() => expect(press()).toBeTruthy())
    // The pressable fills the scrim; the first ancestor with a fill is the scrim itself.
    let node = press().parent
    while (node && !StyleSheet.flatten(node.props.style)?.backgroundColor) {
      node = node.parent
    }

    expect(node).not.toBeNull()
    expect(StyleSheet.flatten(node?.props.style)?.backgroundColor).toBe(light.scrim)
  })

  it("draws its window under the status and navigation bars, so insets.bottom is counted once", async () => {
    const view = renderSheet()

    // On Android a modal window otherwise stops above the navigation bar, and a caller
    // padding by the root safe-area inset puts its call to action a whole bar too high.
    const modal = await waitFor(() => view.UNSAFE_getByType(Modal))
    expect(modal.props.statusBarTranslucent).toBe(true)
    expect(modal.props.navigationBarTranslucent).toBe(true)
  })

  /** React Native can't present a modal while another is still leaving (blink-wip#2357). */
  describe("once its window has gone", () => {
    it("reports it on iOS when the Modal's window is dismissed, not before", async () => {
      const onHidden = jest.fn()
      const view = renderSheet({ onHidden })
      view.rerender(sheetElement({ onHidden, isVisible: false }))
      expect(onHidden).not.toHaveBeenCalled()

      const modal = await waitFor(() => view.UNSAFE_getByType(Modal))
      act(() => modal.props.onDismiss())

      expect(onHidden).toHaveBeenCalledTimes(1)
    })

    it("reports it on Android once the close is committed, its window going with it", () => {
      jest.replaceProperty(Platform, "OS", "android")
      const onHidden = jest.fn()
      const view = renderSheet({ onHidden })
      expect(onHidden).not.toHaveBeenCalled()

      view.rerender(sheetElement({ onHidden, isVisible: false }))

      expect(onHidden).toHaveBeenCalledTimes(1)
      jest.restoreAllMocks()
    })

    it("reports nothing for a sheet that mounts hidden", () => {
      jest.replaceProperty(Platform, "OS", "android")
      const onHidden = jest.fn()
      renderSheet({ onHidden, isVisible: false })

      expect(onHidden).not.toHaveBeenCalled()
      jest.restoreAllMocks()
    })
  })

  it("closes when it is dragged down past the dismiss distance", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))

    // Far enough down to be a dismissal rather than a resize, and released
    // without any throw of its own so only the distance decides.
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: 200, velocityY: 0 },
        { state: 5, translationY: 200, velocityY: 0 },
      ])
    })

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    // And it left by sliding out rather than vanishing.
    expect(getAnimatedStyle(sheet)).toMatchObject({
      transform: [{ translateY: animatedHeightOf(sheet) }],
    })
  })

  it("stays open when the drag is too short to be a dismissal", async () => {
    const onClose = jest.fn()
    renderSheet({ onClose })

    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: 20, velocityY: 0 },
        { state: 5, translationY: 20, velocityY: 0 },
      ])
    })

    expect(onClose).not.toHaveBeenCalled()
  })

  it("rests at the header's bottom edge when it is asked to, not fully open", async () => {
    const { getByTestId } = renderSheet({
      restsOnHeader: true,
      header: <Text>title</Text>,
      headerTestID: "sheet-header",
    })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    const sheetHeight = animatedHeightOf(sheet)

    // Until the header has been measured it stays off-screen rather than
    // guessing where it should stop.
    expect(getAnimatedStyle(sheet)).toMatchObject({
      transform: [{ translateY: sheetHeight }],
    })

    await act(async () => {
      fireEvent(getByTestId("sheet-header"), "layout", {
        nativeEvent: { layout: { x: 0, y: 24, width: 300, height: 120 } },
      })
    })

    // y + height, since the handle above the header is inside the window too.
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({
        transform: [{ translateY: sheetHeight - (24 + 120) }],
      }),
    )
  })

  it("opens fully when it has no header to rest on", async () => {
    const { getByTestId } = renderSheet()

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({ transform: [{ translateY: 0 }] }),
    )
  })

  /** The race a sender met on Send's amount step (blink-wip#2357): a sheet that had
   *  closed came back with its flag still reading "on its way out", skipped its spring
   *  and stayed off the bottom of the screen. */
  it("comes back up when shown again after it has closed", async () => {
    mockLagFlags = true
    try {
      const onClose = jest.fn()
      const { getByTestId, rerender } = renderSheet({ onClose })
      await settle()

      rerender(sheetElement({ isVisible: false, onClose }))
      await settle()
      rerender(sheetElement({ isVisible: true, onClose }))

      const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
      await waitFor(() => expect(translateYOf(sheet)).toBeLessThan(1))
    } finally {
      mockLagFlags = false
    }
  })

  it("takes itself off the screen once it is no longer visible", async () => {
    const { queryByText, getByText, rerender } = renderSheet()
    await waitFor(() => expect(getByText("content")).toBeTruthy())

    rerender(
      <ContextForScreen>
        <BottomSheet
          testID={SHEET_TEST_ID}
          isVisible={false}
          onClose={jest.fn()}
          heightRatio={0.6}
        >
          <View />
        </BottomSheet>
      </ContextForScreen>,
    )

    // The modal window closes with it, so the slide-out plays against a hidden
    // window rather than on screen. That is how it behaved before the sheet was
    // shared and is left alone here; see the PR notes.
    await waitFor(() => expect(queryByText("content")).toBeNull())
  })
  it("holds a footer below the scroll, so a call to action stays on the sheet", async () => {
    const { getByText, getByTestId } = renderSheet({
      footer: <Text>Submit</Text>,
      scrollTestID: "sheet-scroll",
    })

    await waitFor(() => expect(getByText("Submit")).toBeTruthy())
    // Outside the scroll rather than at the end of it, so the content cannot
    // push it off the sheet.
    expect(within(getByTestId("sheet-scroll")).queryByText("Submit")).toBeNull()
  })

  it("covers the share of the window it was asked for", async () => {
    const { getByTestId } = renderSheet({ heightRatio: 0.6 })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    const { height: windowHeight } = Dimensions.get("window")

    // Short of the whole screen on every current caller: what the sheet is
    // about stays partly visible behind it.
    expect(animatedHeightOf(sheet)).toBe(Math.round(windowHeight * 0.6))
  })

  it("takes the whole window when it is not asked for a share of it", async () => {
    const { getByTestId } = renderSheet({ heightRatio: undefined })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    const { height: windowHeight } = Dimensions.get("window")

    expect(animatedHeightOf(sheet)).toBe(windowHeight)
  })

  it("does not dismiss on a flick that only sent the list back to the top", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({ transform: [{ translateY: 0 }] }),
    )

    // Read to the bottom of a long list, then flicked down to get back to the
    // top. The release velocity is an ordinary one for a flick, and on its own
    // it projects far past the dismiss distance — but the sheet never moved,
    // because the list took every frame of the drag.
    scrollReads(300)
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: 40, velocityY: 3000 },
        { state: 5, translationY: 40, velocityY: 3000 },
      ])
    })
    await settle()

    expect(onClose).not.toHaveBeenCalled()
    expect(getAnimatedStyle(sheet)).toMatchObject({ transform: [{ translateY: 0 }] })
  })

  it("picks the drag up where the list ran out rather than jumping it all at once", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({ transform: [{ translateY: 0 }] }),
    )

    // 150 of the drag scrolled the list back to its top and only the last 50
    // belong to the sheet. The whole 200 would be a dismissal; the 50 that are
    // actually the sheet's are not, so it stays.
    scrollReads(300, 0)
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: 150, velocityY: 0 },
        { translationY: 200, velocityY: 0 },
        { state: 5, translationY: 200, velocityY: 0 },
      ])
    })
    await settle()

    expect(onClose).not.toHaveBeenCalled()
    // And it sprang back home, rather than being carried off by the 150 that
    // were never its to travel.
    expect(Math.abs(translateYOf(sheet))).toBeLessThan(1)
  })

  it("dismisses on a short drag thrown hard enough to be going away", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    // Fully arrived first: dragged mid-entry the sheet is already far down the
    // screen, and the distance alone would carry the decision.
    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    await waitFor(() => expect(translateYOf(sheet)).toBe(0))

    // Twenty pixels is nowhere near the dismiss distance standing still — the
    // test above proves it stays — but thrown at 3,000 px/s it is on its way
    // out, and the sheet goes where it was thrown rather than where it stopped.
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: 20, velocityY: 3000 },
        { state: 5, translationY: 20, velocityY: 3000 },
      ])
    })

    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it("expands on a short drag thrown hard enough to be going up", async () => {
    const { getByTestId } = renderSheet({
      restsOnHeader: true,
      header: <Text>title</Text>,
      headerTestID: "sheet-header",
      scrollTestID: "sheet-scroll",
    })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    const sheetHeight = animatedHeightOf(sheet)

    await act(async () => {
      fireEvent(getByTestId("sheet-header"), "layout", {
        nativeEvent: { layout: { x: 0, y: 24, width: 300, height: 120 } },
      })
    })
    const restOffset = sheetHeight - (24 + 120)
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({
        transform: [{ translateY: restOffset }],
      }),
    )

    // Below full height the list is locked, since the sheet itself is taking
    // the drag.
    expect(getByTestId("sheet-scroll").props.scrollEnabled).toBe(false)

    // Twenty pixels of travel is not halfway to the top, so only the throw can
    // decide this one.
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: -20, velocityY: -3000 },
        { state: 5, translationY: -20, velocityY: -3000 },
      ])
    })

    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({ transform: [{ translateY: 0 }] }),
    )
    // And now that it is up, the list it holds is the thing that scrolls.
    expect(getByTestId("sheet-scroll").props.scrollEnabled).toBe(true)
  })

  it("stays at rest on a drag up when it is not expandable, however hard it is thrown", async () => {
    const { getByTestId } = renderSheet({
      restsOnHeader: true,
      expandable: false,
      header: <Text>title</Text>,
      headerTestID: "sheet-header",
      scrollTestID: "sheet-scroll",
    })

    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    const sheetHeight = animatedHeightOf(sheet)

    await act(async () => {
      fireEvent(getByTestId("sheet-header"), "layout", {
        nativeEvent: { layout: { x: 0, y: 24, width: 300, height: 120 } },
      })
    })
    const restOffset = sheetHeight - (24 + 120)
    await waitFor(() =>
      expect(getAnimatedStyle(sheet)).toMatchObject({
        transform: [{ translateY: restOffset }],
      }),
    )

    // The same throw that expands an expandable sheet, dragged well past halfway.
    await act(async () => {
      fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
        { translationY: 0, velocityY: 0 },
        { translationY: -200, velocityY: -3000 },
        { state: 5, translationY: -200, velocityY: -3000 },
      ])
    })
    await settle()

    expect(translateYOf(sheet)).toBeCloseTo(restOffset, 0)
    expect(getByTestId("sheet-scroll").props.scrollEnabled).toBe(false)
  })

  it("still dismisses on a drag down when it is not expandable", async () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({
      restsOnHeader: true,
      expandable: false,
      header: <Text>title</Text>,
      headerTestID: "sheet-header",
      onClose,
    })

    await waitFor(() => getByTestId(SHEET_TEST_ID))
    await act(async () => {
      fireEvent(getByTestId("sheet-header"), "layout", {
        nativeEvent: { layout: { x: 0, y: 24, width: 300, height: 120 } },
      })
    })

    await dragAway()
    await settle()

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("still closes when its parent re-renders during the slide-out", async () => {
    // The category filter hands the sheet a fresh `onClose` arrow on every
    // render of the map, and the map re-renders whenever places refresh or the
    // region settles. One of those landing inside the 200ms slide-out used to
    // re-spring the sheet open and swallow the dismissal.
    const onClose = jest.fn()
    const { getByTestId, rerender } = renderSheet({ onClose: () => onClose() })
    const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
    await waitFor(() => expect(translateYOf(sheet)).toBe(0))

    await dragAway()
    rerender(sheetElement({ onClose: () => onClose() }))
    await settle()

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(getAnimatedStyle(sheet)).toMatchObject({
      transform: [{ translateY: animatedHeightOf(sheet) }],
    })
  })

  it("closes on VoiceOver's escape, which a screen reader has instead of the drag", () => {
    const onClose = jest.fn()
    const { getByTestId } = renderSheet({ onClose })

    fireEvent(getByTestId(SHEET_TEST_ID), "accessibilityEscape")

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  describe("inline", () => {
    it("slides out on VoiceOver's escape and reports once it has gone", async () => {
      const onClose = jest.fn()
      const { getByTestId } = renderSheet({ presentation: "inline", onClose })
      await settle()

      fireEvent(getByTestId(SHEET_TEST_ID), "accessibilityEscape")
      // Slid out first, the way every other exit goes, then reported.
      expect(onClose).not.toHaveBeenCalled()
      // A second escape while it is leaving does not restart the exit.
      fireEvent(getByTestId(SHEET_TEST_ID), "accessibilityEscape")
      await settle()

      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it("puts up no scrim, so what it sits beside keeps its own touches", async () => {
      const { getByText, queryByTestId } = renderSheet({ presentation: "inline" })

      await waitFor(() => expect(getByText("content")).toBeTruthy())
      // The scrim is the only thing that presses to close, and it is what would
      // be swallowing the panning of the map this sits beside.
      expect(queryByTestId(SCRIM_TEST_ID, { includeHiddenElements: true })).toBeNull()
    })

    it("is still dragged away the same way the modal one is", async () => {
      const onClose = jest.fn()
      renderSheet({ presentation: "inline", onClose })

      await act(async () => {
        fireGestureHandler<PanGesture>(getByGestureTestId(PAN_TEST_ID), [
          { translationY: 0, velocityY: 0 },
          { translationY: 200, velocityY: 0 },
          { state: 5, translationY: 200, velocityY: 0 },
        ])
      })

      await waitFor(() => expect(onClose).toHaveBeenCalled())
    })

    // The map and its controls stay beside an inline sheet, so a screen reader must keep
    // reaching them too.
    it("leaves the screen around it to a screen reader", async () => {
      const { getByTestId } = renderSheet({ presentation: "inline" })

      const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
      expect(sheet.props.accessibilityViewIsModal).toBe(false)
    })

    it("takes no height of its own, so its parent decides the split", async () => {
      const { getByTestId } = renderSheet({ presentation: "inline" })

      const sheet = await waitFor(() => getByTestId(SHEET_TEST_ID))
      const style = StyleSheet.flatten(sheet.props.style)

      // A `flex` share rather than a measured height: the map above it shrinks
      // by exactly this, instead of being covered by it.
      expect(style.height).toBeUndefined()
      expect(style.flex).toBe(1)
      // And it overhangs the screen's edge by the same pixel the modal case
      // does, since the seam is the sheet's shape rather than its presentation.
      expect(style.marginBottom).toBe(-BOTTOM_OVERHANG)
    })

    it("closes on the Android back button, the way the modal one does", async () => {
      const onClose = jest.fn()
      const addListener = jest.spyOn(BackHandler, "addEventListener")
      renderSheet({ presentation: "inline", onClose })

      await waitFor(() => expect(addListener).toHaveBeenCalled())
      const [, handler] = addListener.mock.calls[0]

      // Back is the reflex for getting out of a form, and inline there is no
      // `Modal` to take it. Unhandled it leaves the tab instead, which
      // unmounts the sheet and throws away everything typed into it.
      await act(async () => {
        expect((handler as () => boolean)()).toBe(true)
      })

      // Through the same exit the drag and the X take: out first, reported
      // after, rather than the sheet going off in the frame back was pressed.
      await waitFor(() => expect(onClose).toHaveBeenCalled())

      addListener.mockRestore()
    })

    it("gives the back button up once it is no longer visible", async () => {
      const remove = jest.fn()
      const addListener = jest
        .spyOn(BackHandler, "addEventListener")
        .mockReturnValue({ remove } as ReturnType<typeof BackHandler.addEventListener>)
      const { rerender } = renderSheet({ presentation: "inline" })

      await waitFor(() => expect(addListener).toHaveBeenCalled())
      rerender(sheetElement({ presentation: "inline", isVisible: false }))
      await settle()

      // Hidden rather than unmounted: otherwise the map behind it keeps
      // answering back with a close.
      expect(remove).toHaveBeenCalled()
      addListener.mockRestore()
    })

    it("keeps answering back for as long as its slide-out is on screen", async () => {
      const onClose = jest.fn()
      const addListener = jest.spyOn(BackHandler, "addEventListener")
      const { rerender, getByText } = renderSheet({ presentation: "inline", onClose })
      await waitFor(() => expect(addListener).toHaveBeenCalled())

      // Closed from the X: `isVisible` goes, the sheet stays drawn while it
      // slides out, and a back press in that window must not reach the
      // navigator and leave the tab.
      rerender(sheetElement({ presentation: "inline", isVisible: false, onClose }))
      expect(getByText("content")).toBeTruthy()

      const [, handler] = addListener.mock.calls[addListener.mock.calls.length - 1]
      let handled = false
      await act(async () => {
        handled = (handler as () => boolean)()
      })
      await settle()

      expect(handled).toBe(true)
      // Swallowed rather than restarting the exit, so it reports the once.
      expect(onClose).toHaveBeenCalledTimes(1)
      addListener.mockRestore()
    })

    it("is a whole sheet again when shown during its own exit", async () => {
      const onClose = jest.fn()
      const addListener = jest.spyOn(BackHandler, "addEventListener")
      const { rerender } = renderSheet({ presentation: "inline", onClose })
      await waitFor(() => expect(addListener).toHaveBeenCalled())

      // Arrived first. Hidden while still off the bottom, the slide-out has no
      // distance to travel and completes on the spot, so there is no exit left
      // for the show below to land inside — the test then fails or passes on
      // how far the entry spring happened to have got.
      await settle()

      // Hidden and shown again before the slide-out can finish, which cancels
      // it — and with it the completion that would have reset the exit.
      rerender(sheetElement({ presentation: "inline", isVisible: false, onClose }))
      rerender(sheetElement({ presentation: "inline", isVisible: true, onClose }))
      await settle()
      expect(onClose).not.toHaveBeenCalled()

      // Still answering back with a close, rather than swallowing it as though
      // it were still on its way out.
      const [, handler] = addListener.mock.calls[addListener.mock.calls.length - 1]
      await act(async () => {
        ;(handler as () => boolean)()
      })
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
      addListener.mockRestore()
    })

    it("draws nothing at all when it is not visible", async () => {
      const { queryByText } = renderSheet({ presentation: "inline", isVisible: false })

      await waitFor(() => expect(queryByText("content")).toBeNull())
    })
  })
})
