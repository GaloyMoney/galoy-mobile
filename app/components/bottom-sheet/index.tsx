import React from "react"
import {
  BackHandler,
  Modal,
  Platform,
  Pressable,
  StyleProp,
  View,
  ViewStyle,
  useWindowDimensions,
} from "react-native"
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler"
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollViewOffset,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated"

import { makeStyles } from "@rn-vui/themed"

// Dragged this much further down than the snap point it started from, the sheet
// is being dismissed rather than resized.
const DISMISS_DISTANCE = 80

// Where a flick would end up, so a fast short drag still snaps the way it was
// thrown rather than the way it happens to have stopped.
const VELOCITY_PROJECTION = 0.15

const SPRING = { damping: 20, stiffness: 220, mass: 0.6 }

/** @see `bottom-sheet.spec` — how long a test has to wait for the slide-out. */
export const CLOSE_DURATION_MS = 200

// The sheet's outer shape is a rounded path, so Android antialiases every edge
// of it — including the straight bottom one. The top and sides hide that under
// their 1px border; the bottom has no border to hide it under, and the half-lit
// pixel that is left reads as a hairline of scrim between the sheet and the
// screen. The sheet has no bottom edge worth showing anyway — it rests on the
// screen's — so it is drawn this much taller and pulled down by the same
// amount, which puts the seam off-screen without moving anything that is on it.
export const BOTTOM_OVERHANG = 1

/** @see `bottom-sheet.spec` — the drag is only reachable from a test by name. */
export const PAN_TEST_ID = "bottom-sheet-pan"
export const SCRIM_TEST_ID = "bottom-sheet-scrim"

type SharedProps = {
  isVisible: boolean
  onClose: () => void
  /**
   * Held above the scroll and below the handle, so it stays put while the
   * content moves under it.
   */
  header?: React.ReactNode
  headerStyle?: StyleProp<ViewStyle>
  headerTestID?: string
  /**
   * Held below the scroll, so a call to action stays on the sheet rather than
   * under whatever the content has pushed off it.
   */
  footer?: React.ReactNode
  footerStyle?: StyleProp<ViewStyle>
  children: React.ReactNode
  contentContainerStyle?: StyleProp<ViewStyle>
  scrollTestID?: string
  testID?: string
  /**
   * Which edges carry the 1px `neutral` outline. The app's sheets draw it on the
   * top and both sides; Send 3.0's sheets draw the top edge only.
   */
  outline?: "topAndSides" | "top"
}

/**
 * A sheet in the usual sense: its own window, a scrim, and every touch on the
 * screen belonging to it until it is dismissed.
 */
type ModalProps = SharedProps & {
  presentation?: "modal"
  /**
   * How much of the screen the sheet covers once fully open, as a fraction of
   * the window. Short of the whole thing on every current caller: what the
   * sheet is about stays partly visible behind it.
   */
  heightRatio?: number
  /**
   * Rest at the header's measured bottom edge rather than fully open, so
   * whatever the header turns out to be is exactly what shows when the sheet
   * arrives. Dragging up rests it at full height.
   *
   * Without it the sheet has one resting position, fully open, and the header
   * is simply a region that does not scroll.
   */
  restsOnHeader?: boolean
  /**
   * With `restsOnHeader`, whether dragging up takes the sheet to full height.
   * Off for a sheet whose header is all there is, like a short error message,
   * so it can only be dragged down.
   */
  expandable?: boolean
  /**
   * Called once the sheet's window has gone after a close. React Native can't
   * present a modal while another is still leaving, so a modal that follows
   * this sheet is opened from here rather than alongside the close.
   */
  onHidden?: () => void
}

/**
 * The same sheet drawn in the layout it is placed in, with no window and no
 * scrim, so what it sits beside keeps its own touches. Everything else is
 * unchanged — the entry, the spring, the drag-to-dismiss, the dismiss distance
 * and the hardware back — so the two read as one component.
 *
 * Its height is the slot its parent gives it, which is what lets the surface
 * above shrink by exactly the sheet's height instead of being covered by it.
 * That leaves `heightRatio` and `restsOnHeader` with nothing to mean here, so
 * neither is accepted rather than being quietly ignored: `restsOnHeader` in
 * particular would compute a rest offset against a flex-sized sheet and leave
 * a gap in the layout.
 */
type InlineProps = SharedProps & {
  presentation: "inline"
  heightRatio?: never
  restsOnHeader?: never
  expandable?: never
  onHidden?: never
}

type Props = ModalProps | InlineProps

/**
 * A sheet that rises from the bottom of the screen over what it is about.
 *
 * It owns the parts every bottom sheet in the app needs and none of them should
 * be spelling out for itself: the modal window and the gesture root Android
 * needs inside one, the scrim and its press-to-close, the pull handle, the
 * drag-to-dismiss, the hardware back, and the surface tokens.
 *
 * The silhouette in `useStyles` is the app's, not this component's invention —
 * a caller wanting a different one is a question for design rather than a prop.
 * The one design has asked for so far is `outline="top"`.
 *
 * Built here rather than taken from `@gorhom/bottom-sheet`, which is broken on
 * this stack — see the note in `amount-input-modal.tsx` for the issue links.
 * That component reaches for React Native's `Modal` for the same reason and
 * gives up drag-to-dismiss to do it; this is what it would use instead.
 *
 * A form that has to be filled in while what is behind it is still being
 * worked — the map's add-place form, whose pin is aimed by panning the map
 * above it as the fields are typed — wants `presentation="inline"`. It gets
 * the same entry, the same drag-to-dismiss and the same spring, and gives up
 * only the window and the scrim, which are the two things that would take the
 * panning away.
 */
export const BottomSheet: React.FC<Props> = ({
  isVisible,
  onClose,
  heightRatio,
  presentation = "modal",
  header,
  restsOnHeader = false,
  expandable = true,
  onHidden,
  headerStyle,
  headerTestID,
  footer,
  footerStyle,
  children,
  contentContainerStyle,
  scrollTestID,
  testID,
  outline = "topAndSides",
}) => {
  const styles = useStyles()
  const { height: windowHeight } = useWindowDimensions()

  const isInline = presentation === "inline"

  // Inline the sheet is given its height by the layout rather than taking a
  // share of the window, so it has to be measured. Until that lands the window
  // stands in for it, which only ever makes the entry start further below the
  // screen than it needs to — never on screen, which is what would be visible.
  const [measuredHeight, setMeasuredHeight] = React.useState(0)
  const sheetHeight = isInline
    ? measuredHeight || windowHeight
    : Math.round(windowHeight * (heightRatio ?? 1))

  // Offset from the sheet's own top: 0 is fully open, `sheetHeight` is off the
  // bottom of the screen.
  const offset = useSharedValue(sheetHeight)
  const dragStart = useSharedValue(0)
  // How much of the drag in progress the scroll view took before the sheet
  // started moving, and whether the scroll view still holds it. See the pan.
  const scrolledTravel = useSharedValue(0)
  const scrollTookDrag = useSharedValue(false)
  // The resting offset, once it has been measured. Until then the sheet stays
  // off-screen rather than guessing.
  const restOffset = useSharedValue(restsOnHeader ? sheetHeight : 0)
  // The header's bottom edge within the sheet (y + height), not its bare
  // height: the border, padding, and handle above it sit inside the visible
  // window too, and counting only the height clips their worth off the last row
  // the header shows.
  const [headerBottom, setHeaderBottom] = React.useState(0)
  const [isExpanded, setExpanded] = React.useState(false)
  // Inline there is no window to play the slide-out behind, so the sheet holds
  // itself in the layout until its own exit has finished. Without it a caller
  // that takes `isVisible` away gets two different exits from one surface:
  // dragged, it slides out; closed from a button, it vanishes in the same
  // frame and whatever it sat above snaps back to full height under it.
  const [isLeaving, setLeaving] = React.useState(false)
  // Set in the render `isVisible` goes false in, not from the effect that
  // starts the slide-out: effects run after the commit, so an effect-only flag
  // leaves one committed frame with no sheet in it — a blink of the map at
  // full height before the exit plays.
  const [renderedVisible, setRenderedVisible] = React.useState(isVisible)
  if (renderedVisible !== isVisible) {
    setRenderedVisible(isVisible)
    if (isInline && !isVisible) setLeaving(true)
  }
  // Only leaving from being open is an exit. Mounting hidden — which every
  // modal caller does — is not something to animate out of, or to report.
  const wasVisible = React.useRef(isVisible)
  // Set for the whole of a slide-out, whichever exit started it — including a
  // drag, which leaves `isVisible` true until the caller hears about it. A
  // shared value rather than state because the drag starts its exit on the UI
  // thread.
  const isDismissing = useSharedValue(false)

  // The caller's `onClose` is read through a ref rather than depended on. Most
  // callers pass a fresh arrow every render, and anything keyed on it — the
  // exit, the visibility effect, the pan — would be rebuilt with it: a parent
  // re-render landing inside the slide-out re-ran the visibility effect, whose
  // spring cancelled the exit before it could report, and the sheet came back
  // open under a user who had just dragged it away.
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  const reportClose = React.useCallback(() => onCloseRef.current(), [])

  // Read through a ref for the same reason as `onClose`.
  const onHiddenRef = React.useRef(onHidden)
  onHiddenRef.current = onHidden
  const reportHidden = React.useCallback(() => onHiddenRef.current?.(), [])
  // iOS reports through the Modal's `onDismiss` once its window has gone. Android's
  // window goes with the commit that takes `visible` away, so it is reported after it.
  const wasShown = React.useRef(isVisible)
  React.useEffect(() => {
    const hadBeenShown = wasShown.current
    wasShown.current = isVisible
    if (hadBeenShown && !isVisible && !isInline && Platform.OS !== "ios") reportHidden()
  }, [isVisible, isInline, reportHidden])

  const scrollRef = useAnimatedRef<Animated.ScrollView>()
  // Read straight off the scroll view, so the pan can tell a drag on a list
  // that is already at its top from one that is scrolling it back up.
  const scrollOffset = useScrollViewOffset(scrollRef)

  // Exactly the measured bottom edge. A caller clears the home indicator with
  // padding inside its header instead, so the strip above it belongs to the
  // header: resting any higher than this uncovers the top of the row behind it,
  // and a row sliced through its glyphs reads as a rendering fault.
  const restingOffset = restsOnHeader
    ? headerBottom
      ? Math.max(0, sheetHeight - headerBottom)
      : sheetHeight
    : 0

  React.useEffect(() => {
    restOffset.value = restingOffset
  }, [restingOffset, restOffset])

  // Reopening always starts low again, however it was left last time.
  React.useEffect(() => {
    if (isVisible) setExpanded(false)
  }, [isVisible])

  // The one exit, however it was asked for — a caller taking `isVisible` away,
  // the back button, a drag past the dismiss distance. It slides out first and
  // reports afterwards, so nothing disappears from the layout mid-animation.
  const leave = React.useCallback(() => {
    isDismissing.value = true
    // Only the inline return reads it; a modal's window hides itself.
    if (isInline) setLeaving(true)
    offset.value = withTiming(
      sheetHeight,
      { duration: CLOSE_DURATION_MS },
      (finished) => {
        if (!finished) return
        // Inline the caller has to take the sheet out of its own layout, so it
        // is told when there is nothing left on screen to take out. A modal
        // caller is the one that set `isVisible` false and its window hides
        // itself, so it is not told a second time.
        if (isInline) {
          runOnJS(setLeaving)(false)
          runOnJS(reportClose)()
        }
      },
    )
  }, [isDismissing, isInline, offset, reportClose, sheetHeight])

  React.useEffect(() => {
    const hadBeenVisible = wasVisible.current
    wasVisible.current = isVisible

    if (!isVisible) {
      if (hadBeenVisible) leave()
      return
    }
    // Shown again, possibly inside its own exit: the spring below cancels the
    // slide-out before its completion can clear these, so they are cleared here
    // or the sheet would stay held on screen through the next real close.
    if (!hadBeenVisible) {
      isDismissing.value = false
      setLeaving(false)
    }
    // On its way out, nothing that changed has anything to say about where the
    // sheet should rest. A sheet shown again just now isn't on its way out: the
    // flag cleared above still reads true until the UI thread has taken it.
    if (hadBeenVisible && isDismissing.value) return
    // Follow the measurement only while resting low. A header can grow after
    // the sheet has arrived — details landing on it — and a sheet the user has
    // already pulled up must not drop back down under them when that happens.
    if (!restsOnHeader || (headerBottom && !isExpanded)) {
      offset.value = withSpring(restingOffset, SPRING)
    }
  }, [
    isVisible,
    headerBottom,
    restingOffset,
    sheetHeight,
    isExpanded,
    offset,
    restsOnHeader,
    leave,
    isDismissing,
  ])

  // Android's hardware back is the reflex for getting out of a form, and it is
  // the only exit besides the X once the tab bar is gone. The modal
  // presentation hands it to `Modal`'s `onRequestClose`; inline there is no
  // window to hand it to, and without this the navigator takes it instead —
  // leaving the tab, unmounting the sheet, and throwing away whatever was
  // being filled in with no prompt. Registered here rather than by the caller
  // so the next inline sheet inherits it, and closing the same way the X does.
  //
  // Held for as long as the sheet is drawn, the slide-out included: released
  // at `isVisible` alone, a back press in those 200ms reached the navigator
  // and left the tab. A press while already leaving is swallowed rather than
  // restarting the exit from the top.
  //
  // Not `useHardwareBackGuard`: that one is scoped to the screen's focus, and
  // this to the sheet being drawn — the narrower of the two, since a sheet is
  // never on screen for a screen that is not.
  React.useEffect(() => {
    if (!isInline || !(isVisible || isLeaving)) return undefined
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!isDismissing.value) leave()
      return true
    })
    return () => subscription.remove()
  }, [isDismissing, isInline, isLeaving, isVisible, leave])

  const escape = React.useCallback(() => {
    if (!isInline) {
      onCloseRef.current()
      return
    }
    if (!isDismissing.value) leave()
  }, [isDismissing, isInline, leave])

  const pan = React.useMemo(
    () =>
      Gesture.Pan()
        // Named so the drag can be driven from a test — there is no other way
        // to reach a gesture handler from one.
        .withTestId(PAN_TEST_ID)
        // Small movements belong to whatever is underneath — a tap on a link
        // should not have to be perfectly still.
        .activeOffsetY([-12, 12])
        // So a downward drag at the top of the list can collapse the sheet
        // instead of the scroll view swallowing it. The cast is a types-only
        // gap: gesture-handler declares a ref to a component *type* here, and
        // reads the instance the animated ref actually holds.
        .simultaneousWithExternalGesture(
          scrollRef as unknown as React.RefObject<React.ComponentType>,
        )
        .onBegin(() => {
          dragStart.value = offset.value
          scrolledTravel.value = 0
          scrollTookDrag.value = false
        })
        .onUpdate((event) => {
          // Fully open with the list scrolled down, a downward drag is the list
          // being scrolled back up, not the sheet being pulled shut.
          if (dragStart.value === 0 && scrollOffset.value > 0 && event.translationY > 0) {
            // `translationY` keeps counting from where the finger went down,
            // list or no list. Remembering how much of it the list took is what
            // lets the sheet pick the drag up from where the finger was when
            // the list ran out, rather than jumping the whole accumulated
            // travel in the one frame the guard stops firing.
            scrolledTravel.value = event.translationY
            scrollTookDrag.value = true
            return
          }
          const next = Math.max(
            expandable ? 0 : restOffset.value,
            dragStart.value + event.translationY - scrolledTravel.value,
          )
          // The sheet has taken the drag over from the list only once it moves.
          if (next !== offset.value) scrollTookDrag.value = false
          offset.value = next
        })
        .onEnd((event) => {
          // A gesture the scroll view ate does not get to decide the sheet's
          // fate: a flick back to the top of a long list releases at an
          // ordinary 1,500-4,000 px/s, which projects far past the dismiss
          // distance while the sheet itself has not moved at all.
          const projected = scrollTookDrag.value
            ? offset.value
            : offset.value + event.velocityY * VELOCITY_PROJECTION

          if (projected > restOffset.value + DISMISS_DISTANCE) {
            isDismissing.value = true
            offset.value = withTiming(
              sheetHeight,
              { duration: CLOSE_DURATION_MS },
              (finished) => {
                if (finished) runOnJS(reportClose)()
              },
            )
            return
          }

          const toFull = expandable && projected < restOffset.value / 2
          offset.value = withSpring(toFull ? 0 : restOffset.value, SPRING)
          runOnJS(setExpanded)(toFull)
        }),
    [
      dragStart,
      expandable,
      offset,
      restOffset,
      scrollOffset,
      scrollRef,
      scrolledTravel,
      scrollTookDrag,
      sheetHeight,
      isDismissing,
      reportClose,
    ],
  )

  // Dependency arrays are passed explicitly rather than left to the Babel
  // plugin to infer, so these still work where it is not applied — the test
  // environment among them.
  const sheetStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: offset.value }] }),
    [offset],
  )

  const backdropStyle = useAnimatedStyle(
    () => ({
      opacity: interpolate(
        offset.value,
        [sheetHeight, restOffset.value],
        [0, 1],
        Extrapolation.CLAMP,
      ),
    }),
    [offset, restOffset, sheetHeight],
  )

  const sheet = (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.sheet,
          outline === "top" && styles.sheetTopOutline,
          isInline
            ? styles.sheetInline
            : { height: sheetHeight + BOTTOM_OVERHANG, marginBottom: -BOTTOM_OVERHANG },
          sheetStyle,
        ]}
        onLayout={
          isInline
            ? (event) => setMeasuredHeight(event.nativeEvent.layout.height)
            : undefined
        }
        testID={testID}
        // A screen reader stays inside a modal sheet, and its escape gesture closes it the
        // way the scrim and Android back do. An inline sheet leaves the screen around it
        // readable, as it does to touch.
        accessibilityViewIsModal={!isInline}
        onAccessibilityEscape={escape}
      >
        <View style={styles.handle} />

        {Boolean(header) && (
          <View
            testID={headerTestID}
            style={headerStyle}
            onLayout={(event) => {
              if (!restsOnHeader) return
              const { y, height } = event.nativeEvent.layout
              setHeaderBottom(y + height)
            }}
          >
            {header}
          </View>
        )}

        <Animated.ScrollView
          testID={scrollTestID}
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={contentContainerStyle}
          showsVerticalScrollIndicator={false}
          // Below full height the sheet itself takes the drag; a list that
          // cannot be seen has nothing to scroll.
          scrollEnabled={restsOnHeader ? isExpanded : true}
        >
          {children}
        </Animated.ScrollView>

        {Boolean(footer) && <View style={footerStyle}>{footer}</View>}
      </Animated.View>
    </GestureDetector>
  )

  // Inline there is no window to open and no scrim to press: the sheet is drawn
  // where it was placed, and everything around it keeps its own touches.
  if (isInline) return isVisible || isLeaving ? sheet : null

  return (
    // Drawn under the status and navigation bars on Android too, as on iOS. Without it the
    // window stops above the navigation bar, and a caller padding by the root safe-area
    // inset (`insets.bottom`, the app's convention) counts the bar twice.
    <Modal
      visible={isVisible}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onDismiss={reportHidden}
    >
      {/* Gestures inside a Modal need their own root on Android — the one in
          app.tsx does not reach into a separate window. */}
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          {/* Touch only: read first, a full-screen "Close" stood between a screen reader
              and the sheet's message. Its escape gesture closes the sheet instead. */}
          <Pressable
            style={styles.backdropPress}
            onPress={onClose}
            testID={SCRIM_TEST_ID}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </Animated.View>

        {sheet}
      </GestureHandlerRootView>
    </Modal>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrim,
  },
  backdropPress: {
    flex: 1,
  },
  // The app's one bottom-sheet silhouette, and not a new one: a 20 radius, a
  // 1px `grey4` outline with no bottom edge, and the handle below. It is what
  // `place-sheet` and `amount-input-modal` were each drawing for themselves
  // before there was one sheet to draw it once, and it is what Figma has. The
  // category filter is the only surface it changes — that one had no outline —
  // and it gains one deliberately rather than staying the odd one out.
  sheet: {
    backgroundColor: colors.backgroundDefault,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.neutral,
    paddingTop: 8,
  },
  sheetTopOutline: {
    borderLeftWidth: 0,
    borderRightWidth: 0,
  },
  // Fills the slot the layout gives it, so the surface above shrinks by exactly
  // this sheet's height rather than being covered by it.
  //
  // The seam is the modal case's too — see `BOTTOM_OVERHANG`. It is a property
  // of the sheet's shape rather than of its presentation, and inline the sheet
  // sits on the screen's bottom edge with the tab bar taken away, so there is
  // nothing beneath it to hide the half-lit pixel either. A negative bottom
  // margin overflows the slot by exactly that much, which is the same trick
  // the modal case plays with an explicit height.
  sheetInline: {
    flex: 1,
    marginBottom: -BOTTOM_OVERHANG,
  },
  handle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.textDisabled,
    marginBottom: 8,
  },
  scroll: {
    flex: 1,
  },
}))
