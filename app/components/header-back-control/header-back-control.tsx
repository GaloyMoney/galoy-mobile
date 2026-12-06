import React, { useState } from "react"
import { Platform, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { HeaderBackButton, HeaderHeightContext } from "@react-navigation/elements"
import { useNavigation } from "@react-navigation/native"
import { NativeStackHeaderBackProps } from "@react-navigation/native-stack"
import { makeStyles, useTheme } from "@rn-vui/themed"

import { useI18nContext } from "@app/i18n/i18n-react"
import { fonts } from "@app/rne-theme/fonts"

import { headerIconTouchArea } from "../header-no-glass"

// native-stack wraps headerLeft in react-native-screens' ScreenStackHeaderLeftView,
// which applies its own standard leading inset (~16dp on Android). The elements
// HeaderBackButton was tuned for the old JS stack (no such inset), so it now sits
// ~10px too far right. Pull it back on Android to restore the previous position.
// (Migration to native-stack: PR #3840 / commit 4b6bff263.)
const ANDROID_BACK_BUTTON_INSET_CORRECTION = -10

// The elements HeaderButton presses with a borderless 20dp-radius ripple, drawn in the
// foreground and so clipped to the button's own box. That box is ~30dp wide, so the
// press showed as a rounded square. The header touch box (48dp) holds the whole 40dp
// ripple, which reads as a circle. The box can't grow left past the inset correction
// without a negative margin, so it grows right: the arrow sits ~10dp further in, and
// with no margin on the right the title moves ~10dp with it.
const ANDROID_BACK_BUTTON_CIRCLE = {
  ...headerIconTouchArea,
  marginRight: 0,
} as const

/** Hidden from both screen readers, each by its own prop: `importantForAccessibility` is
 *  Android only and `accessibilityElementsHidden` iOS only, and `accessible={false}` hides
 *  neither, it only stops the wrapper being one element. Without both, VoiceOver or
 *  TalkBack still focuses an inert "Go back" nobody can see. */
export const InvisibleBackButton = (): React.ReactNode => {
  const styles = useStyles()
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.container}
    >
      <HeaderBackButton style={styles.backButton} />
    </View>
  )
}

type HeaderBackControlParams = {
  canGoBack?: boolean
  /** Replaces the plain go back, for a screen whose way out does more than leave. */
  onPress?: () => void
}

type HeaderBackButtonWithThemeProps = React.ComponentProps<typeof HeaderBackButton> & {
  onBack?: () => void
}

/** Also rendered inside a headerless screen that draws its own header row (send review). */
export const HeaderBackButtonWithTheme = ({
  onBack,
  ...props
}: HeaderBackButtonWithThemeProps): React.ReactNode => {
  const navigation = useNavigation()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const handleBack = onBack ?? (() => navigation.goBack())
  return (
    <HeaderBackButton
      {...props}
      // HeaderBackButton hands its tint to the icon even when it is undefined, which
      // overrides the icon's theme default and leaves the raw black glyph: invisible on a
      // dark background. The native header passes headerTintColor; a bare render must not
      // depend on that.
      tintColor={props.tintColor ?? colors.textOnBackground}
      onPress={handleBack}
      pressColor={colors.surfaceInteractive}
      pressOpacity={1}
      style={styles.backButton}
      labelStyle={styles.backLabel}
    />
  )
}

/**
 * The render function handed to `headerLeft` must never call hooks itself, which is why
 * it returns an element instead of the button component: native-stack invokes
 * `headerLeft` inline while it computes the header config (useHeaderConfigProps, called
 * from SceneView, the per-screen child NativeStackView renders around each route), so
 * hooks called there land on that fiber rather than on the button's. Any screen that then
 * replaces `headerLeft` with a hookless render (the KYC webview, the account-delete flow)
 * leaves that fiber rendering fewer hooks than the previous pass, which throws "Rendered
 * fewer hooks than expected" and drops the whole navigation tree into the app-wide error
 * boundary (#4176).
 *
 * Two values decide whether the arrow shows, and both must agree (#4181): the screen's
 * `canGoBack` (a screen that refuses a back press) and the `canGoBack` native-stack passes
 * in `props`, which is false on the first screen of a stack with no stack behind it.
 * There `navigation.goBack()` has nowhere to go, so a default arrow would do nothing. A
 * screen that passes its own `onPress` keeps the arrow, since its exit does not rely on
 * going back.
 */
export const headerBackControl = ({
  canGoBack: screenAllowsBack = true,
  onPress,
}: HeaderBackControlParams = {}) => {
  const HeaderBack = (props: NativeStackHeaderBackProps): React.ReactNode =>
    screenAllowsBack && (onPress !== undefined || props.canGoBack) ? (
      <HeaderBackButtonWithTheme {...props} onBack={onPress} />
    ) : (
      <InvisibleBackButton />
    )

  return HeaderBack
}

/** Built once so every navigator hands `headerLeft` the same function. Calling the factory
 *  inside a navigator's screenOptions would mint a new identity on each render, which stays
 *  invisible only while native-stack invokes headerLeft instead of rendering it as an
 *  element; the day that changes, the back button would remount on every render. */
export const defaultHeaderBack = headerBackControl()

/** Same reasoning as `defaultHeaderBack`: built once so the screens that refuse a back
 *  press hand `headerLeft` a stable identity instead of minting one per render. A
 *  `headerLeft` returning null is not a substitute: with no left view, react-native-screens
 *  shows the platform's own back arrow, which pops the screen natively. */
export const suppressedHeaderBack = headerBackControl({ canGoBack: false })

/** The native header's height on a phone in portrait, under the status bar, and its
 *  leading inset (the toolbar's 16 on Android, the navigation bar's 8 on iOS). Read per
 *  call for the same reason the styles below read the platform per render. */
const nativeHeaderRowHeight = (): number => (Platform.OS === "android" ? 56 : 44)
const nativeHeaderLeadingInset = (): number => (Platform.OS === "android" ? 16 : 8)

/**
 * How far in from the safe area's leading edge the back control reaches, for content that
 * shares the header's band and has to keep clear of it. Counted from the same edge as the
 * screen's content, which sits inside the side insets too (a display cutout or the
 * navigation bar on a phone turned on its side). Measured, since iOS draws the back label
 * beside the arrow and its length follows the language. 0 outside an overlay.
 */
export const HeaderBackExtentContext = React.createContext(0)

/**
 * Stands in for the default header on a headerless route whose content rises into the
 * header's band (the send amount step). A native header, transparent or not, takes every
 * touch in its band, so content under it can't be pressed. Here only the arrow takes
 * touches.
 *
 * The arrow is the default header's own control, given the props native-stack gives it,
 * on a row of the native header's height and leading inset, so it sits exactly where the
 * native one does. The row keeps inside the side insets as the screen's content does, so
 * on a phone turned on its side the arrow stays clear of a cutout. It is drawn over whatever the route shows (the screen, its loading
 * states, the offline notice), first in screen-reader order as the native header is, and
 * it hands its height on through HeaderHeightContext as the native header does, and how
 * far the control reaches through HeaderBackExtentContext.
 */
export const HeaderBackOverlay = ({
  children,
}: {
  children: React.ReactNode
}): React.ReactNode => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const { top, left, right } = useSafeAreaInsets()
  const [backExtent, setBackExtent] = useState(0)
  return (
    <HeaderHeightContext.Provider value={top + nativeHeaderRowHeight()}>
      <HeaderBackExtentContext.Provider value={backExtent}>
        <View style={styles.overlayContainer}>
          <View
            style={[
              styles.overlay,
              { paddingTop: top, paddingLeft: left, paddingRight: right },
            ]}
            pointerEvents="box-none"
          >
            <View style={styles.overlayRow} pointerEvents="box-none">
              {/* Its width takes in the control's own margins, so the inset before it
                  is all that is added to reach the far edge of its touch box. */}
              <View
                pointerEvents="box-none"
                onLayout={({ nativeEvent: { layout } }) =>
                  setBackExtent(nativeHeaderLeadingInset() + layout.width)
                }
              >
                {defaultHeaderBack({
                  tintColor: colors.textOnBackground,
                  canGoBack: true,
                  label: LL.common.back(),
                })}
              </View>
            </View>
          </View>
          {children}
        </View>
      </HeaderBackExtentContext.Provider>
    </HeaderHeightContext.Provider>
  )
}

/** The platform check sits inside the factory rather than in a module constant so the
 *  spec can vary `Platform.OS` per case without re-importing the module. makeStyles
 *  memoizes per hook instance, so a fresh render always re-reads it. */
const useStyles = makeStyles(() => {
  const isAndroid = Platform.OS === "android"
  const backButtonInsetCorrection = isAndroid ? ANDROID_BACK_BUTTON_INSET_CORRECTION : 0

  return {
    container: {
      opacity: 0,
    },
    overlayContainer: {
      flex: 1,
    },
    /** Over the route's content, which it is rendered before. */
    overlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      zIndex: 1,
    },
    /** The native header's row. */
    overlayRow: {
      height: nativeHeaderRowHeight(),
      flexDirection: "row",
      alignItems: "center",
      paddingStart: nativeHeaderLeadingInset(),
    },
    backButton: {
      marginLeft: backButtonInsetCorrection,
      ...(isAndroid && ANDROID_BACK_BUTTON_CIRCLE),
    },
    // The iOS label ("Back" or the previous title). HeaderBackButton draws it in the
    // navigation theme's System font, and headerBackTitleStyle only reaches the native
    // back item this control replaces.
    backLabel: {
      fontFamily: fonts.regular,
    },
  }
})
