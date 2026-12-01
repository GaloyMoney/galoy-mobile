import React, { useContext, useEffect, useState } from "react"
import { Pressable, View } from "react-native"
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  runOnJS,
  SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import { makeStyles, useTheme } from "@rn-vui/themed"

import { useBounceInAnimation } from "@app/components/animations"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { HeaderBackExtentContext } from "@app/components/header-back-control/header-back-control"
import { IconHero } from "@app/components/icon-hero"
import { SUCCESS_BADGE_DURATION_MS, SuccessBadge } from "@app/components/success-badge"
import { useAccessibilityAnnouncement } from "@app/hooks/use-accessibility-announcement"
import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { useI18nContext } from "@app/i18n/i18n-react"
import { fonts } from "@app/rne-theme/fonts"
import { cappedFontScale, MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"

export const SEND_HERO_CAPTION_TEST_ID = "send-hero-caption"
export const SEND_HERO_PRIMARY_TEST_ID = "send-hero-amount-primary"
export const SEND_HERO_SECONDARY_TEST_ID = "send-hero-amount-secondary"
export const SEND_HERO_SECONDARY_FOLD_TEST_ID = "send-hero-amount-secondary-fold"

const ICON_SIZE = 32
/** How far in from each side both send screens lay the hero out (Figma's body padding). */
const SCREEN_SIDE_PADDING = 20
/** How long typing pauses before the screen reader speaks the new amount. */
const AMOUNT_ANNOUNCE_DELAY_MS = 600

/**
 * Amount entry and review show the amount alike, so it neither moves nor changes size as
 * the sender goes from one to the other: the primary on the entry scale below, the
 * secondary at 18/24. Only amount entry swaps the two.
 */
const SECONDARY_AMOUNT = { fontSize: 18, lineHeight: 24 } as const

/**
 * While the amount is typed it holds full size for the first five digits, then steps down
 * evenly with each further digit, so a long amount still fits on one line: 36 up to five
 * digits (12,345), 22 from ten digits (1,000,000,000) on.
 */
const ENTRY_AMOUNT_SIZE = { max: 36, min: 22 } as const
const ENTRY_AMOUNT_MAX_SIZE_DIGITS = 5
const ENTRY_AMOUNT_MIN_SIZE_DIGITS = 10
const ENTRY_LINE_HEIGHT_OFFSET = 2

export const entryAmountFontSize = (amount: string, isEmpty: boolean): number => {
  if (isEmpty) return ENTRY_AMOUNT_SIZE.max
  const digits = amount.replace(/\D/g, "").length
  const progress = Math.min(
    Math.max(digits - ENTRY_AMOUNT_MAX_SIZE_DIGITS, 0) /
      (ENTRY_AMOUNT_MIN_SIZE_DIGITS - ENTRY_AMOUNT_MAX_SIZE_DIGITS),
    1,
  )
  return Math.round(
    ENTRY_AMOUNT_SIZE.max - (ENTRY_AMOUNT_SIZE.max - ENTRY_AMOUNT_SIZE.min) * progress,
  )
}

const SWAP_ANIMATION_MS = 220

/** A wallet in the display currency has no second line. On amount entry the line folds
 *  away, and back, over this long rather than going at once, so the slider and the
 *  error line under it glide instead of jumping. */
const SECONDARY_FOLD_MS = 120

/** The transaction list's bounce, which a highlighted row plays on arrival, played once
 *  at twice its pace. The delay also lets review's push settle before the amount moves. */
const BOUNCE_DELAY_MS = 300
const BOUNCE_DURATION_MS = 80
const BOUNCE_PEAK = 1.3

/**
 * Once the payment is sent the review hero turns into the centred Sent hero: the caption
 * and the secondary amount run from their review size to their sent size as `sentProgress`
 * goes from 0 to 1. The primary already stands at the size it was typed at. Until then
 * the caption is the destination, at Paragraph 3 on amount entry and review alike.
 */
const CAPTION_SIZE = { review: 14, sent: 16 } as const
const CAPTION_LINE_HEIGHT = { review: 18, sent: 22 } as const
const SENT_AMOUNT_SIZE = { secondary: 16 } as const
const SENT_LINE_HEIGHT = { secondary: 22 } as const

/** Figma's sent badge sits in a 72 frame, 20 off the caption, where the send glyph has a
 *  44 frame 10 off it. */
const ICON_FRAME_SIZE = { review: 44, sent: 72 } as const
const SENT_ICON_EXTRA_GAP = 10
const SENT_BADGE_SIZE = 49
/** The badge starts drawing while the hero is still on its way to the middle. */
const SENT_BADGE_DELAY_MS = 150
/** When the badge has finished drawing, counted from the payment landing. */
export const SENT_BADGE_END_MS = SENT_BADGE_DELAY_MS + SUCCESS_BADGE_DURATION_MS

/** How much taller the hero stands once sent, so a caller centring it can allow for the
 *  growth. Every line holds to one, so the growth is exact. The text lines follow the OS
 *  text size up to the same ceiling their `maxFontSizeMultiplier` sets, line box
 *  included, where the icon frame does not. The secondary amount settles 2 shorter. */
export const sentHeroGrowth = ({
  hasSecondaryAmount,
}: {
  hasSecondaryAmount: boolean
}): number => {
  const iconGrowth = ICON_FRAME_SIZE.sent - ICON_FRAME_SIZE.review + SENT_ICON_EXTRA_GAP
  const textGrowth =
    CAPTION_LINE_HEIGHT.sent -
    CAPTION_LINE_HEIGHT.review +
    (hasSecondaryAmount ? SENT_LINE_HEIGHT.secondary - SECONDARY_AMOUNT.lineHeight : 0)
  return iconGrowth + textGrowth * cappedFontScale()
}

type SendHeroProps = {
  /** The line above the amount: the destination, until the payment is sent. */
  caption: string
  primaryAmount: string
  secondaryAmount?: string
  /**
   * The sender is still working on the amount: it leads at entry size, and a change of
   * `primaryCurrency` swaps the two lines into place. Inactive is the settled read-out.
   */
  active?: boolean
  /** Identifies which currency leads; a change swaps the two lines. Active only. */
  primaryCurrency?: string
  /** No amount entered yet: both lines are muted until the sender types one. */
  isEmpty?: boolean
  /** Present while the amount is typed on the keypad: swaps which currency the keys enter. */
  onSwapCurrency?: () => void
  /** A tap on the caption, where the caption is a destination worth copying. Nothing
   *  marks it: it is a quiet shortcut, answered by the copy toast. */
  onCaptionPress?: () => void
  /** 0 on review, 1 once sent: grows the lines and turns the icon green. Settled only. */
  sentProgress?: SharedValue<number>
  /** The payment has landed: the sent badge mounts and draws itself in. */
  isSent?: boolean
  /** Which play of the Sent timeline is on screen. A new one mounts the badge afresh;
   *  0 holds it back while none has started. */
  sentPlay?: number
  /** Sent came back at its end: the badge shows fully drawn. */
  isSentAtEnd?: boolean
  /** Turning on bounces the amount once, so an amount that is not the one the sender
   *  picked is seen to have changed. */
  isAmountBounced?: boolean
}

export const SendHero: React.FC<SendHeroProps> = ({
  caption,
  primaryAmount,
  secondaryAmount,
  active = false,
  primaryCurrency,
  isEmpty = false,
  onSwapCurrency,
  onCaptionPress,
  sentProgress,
  isSent = false,
  sentPlay = 1,
  isSentAtEnd = false,
  isAmountBounced = false,
}) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const isSmallDevice = useIsSmallDevice()
  // A short phone needs the room on amount entry; review keeps the glyph the sent badge
  // grows out of.
  const hasIcon = !(active && isSmallDevice)
  /** Without the icon the caption rises level with the back arrow, so it keeps clear of
   *  the back control on both sides: it stays centred, and a caption too long for the
   *  room left shortens in the middle rather than running under the arrow. */
  const backExtent = useContext(HeaderBackExtentContext)
  const captionInset = hasIcon ? 0 : Math.max(backExtent - SCREEN_SIDE_PADDING, 0)

  /** The amount as one phrase: the screen reader reads the hero as a single element. */
  const amountLabel = [primaryAmount, secondaryAmount].filter(Boolean).join(", ")
  /** Typing moves no focus, so the amount is spoken once the keys pause. */
  useAccessibilityAnnouncement(active ? amountLabel : undefined, {
    delayMs: AMOUNT_ANNOUNCE_DELAY_MS,
    skipInitial: true,
  })

  const primaryFontSize = entryAmountFontSize(primaryAmount, isEmpty)
  const primarySize = {
    fontSize: primaryFontSize,
    lineHeight: primaryFontSize + ENTRY_LINE_HEIGHT_OFFSET,
  }
  /** How far each line's centre travels to reach the other's. */
  const swapDistance = (primarySize.lineHeight + SECONDARY_AMOUNT.lineHeight) / 2
  const sizeRatio = SECONDARY_AMOUNT.fontSize / primarySize.fontSize

  const swap = useSharedValue(1)
  const previousPrimaryCurrency = useSharedValue(primaryCurrency)

  useEffect(() => {
    if (previousPrimaryCurrency.value === primaryCurrency) return
    previousPrimaryCurrency.value = primaryCurrency
    swap.value = 0
    swap.value = withTiming(1, {
      duration: SWAP_ANIMATION_MS,
      easing: Easing.inOut(Easing.quad),
    })
  }, [primaryCurrency, swap, previousPrimaryCurrency])

  /** Each line starts where, and at the size, the other one was, then settles in its own. */
  const primaryStyle = useAnimatedStyle(
    () => ({
      transform: [
        { translateY: swapDistance * (1 - swap.value) },
        { scale: 1 - (1 - sizeRatio) * (1 - swap.value) },
      ],
    }),
    [swap, swapDistance, sizeRatio],
  )

  /** The line that last showed, kept on screen while it folds away. */
  const [foldingSecondary, setFoldingSecondary] = useState<string>()
  const [previousSecondary, setPreviousSecondary] = useState(secondaryAmount)
  if (secondaryAmount !== previousSecondary) {
    setPreviousSecondary(secondaryAmount)
    setFoldingSecondary(active && !secondaryAmount ? previousSecondary : undefined)
  }
  const secondaryText = secondaryAmount ?? foldingSecondary
  const hasSecondary = Boolean(secondaryAmount)

  const secondaryShown = useSharedValue(hasSecondary ? 1 : 0)
  useEffect(() => {
    secondaryShown.value = withTiming(
      hasSecondary ? 1 : 0,
      { duration: SECONDARY_FOLD_MS, easing: Easing.inOut(Easing.quad) },
      (finished) => {
        if (finished && !hasSecondary) runOnJS(setFoldingSecondary)(undefined)
      },
    )
  }, [hasSecondary, secondaryShown])

  /** The line holds to one, so its full height is its line box at the capped text size. */
  const secondaryHeight = SECONDARY_AMOUNT.lineHeight * cappedFontScale()
  const secondaryFoldStyle = useAnimatedStyle(
    () => ({
      height: secondaryHeight * secondaryShown.value,
      opacity: secondaryShown.value,
    }),
    [secondaryShown, secondaryHeight],
  )

  const secondaryStyle = useAnimatedStyle(
    () => ({
      transform: [
        { translateY: -swapDistance * (1 - swap.value) },
        { scale: 1 + (1 / sizeRatio - 1) * (1 - swap.value) },
      ],
    }),
    [swap, swapDistance, sizeRatio],
  )

  const bounce = useSharedValue(1)
  // Review is popped rather than left behind, so it is in focus for as long as it shows.
  useBounceInAnimation({
    isFocused: true,
    visible: isAmountBounced,
    scale: bounce,
    delay: BOUNCE_DELAY_MS,
    duration: BOUNCE_DURATION_MS,
    isSingleBounce: true,
    peak: BOUNCE_PEAK,
  })

  const bounceStyle = useAnimatedStyle(
    () => ({ transform: [{ scale: bounce.value }] }),
    [bounce],
  )

  const noProgress = useSharedValue(0)
  const sent = sentProgress ?? noProgress

  const sentCaptionStyle = useAnimatedStyle(
    () => ({
      fontSize: interpolate(sent.value, [0, 1], [CAPTION_SIZE.review, CAPTION_SIZE.sent]),
      lineHeight: interpolate(
        sent.value,
        [0, 1],
        [CAPTION_LINE_HEIGHT.review, CAPTION_LINE_HEIGHT.sent],
      ),
    }),
    [sent],
  )

  /** Sent reads the secondary amount as part of the amount rather than as a hint under it:
   *  it settles smaller and in the text colour, and takes the regular weight as the
   *  payment lands, since a weight can't be animated. */
  const { textMuted, textOnBackground } = colors
  const sentSecondaryStyle = useAnimatedStyle(
    () => ({
      fontSize: interpolate(
        sent.value,
        [0, 1],
        [SECONDARY_AMOUNT.fontSize, SENT_AMOUNT_SIZE.secondary],
      ),
      lineHeight: interpolate(
        sent.value,
        [0, 1],
        [SECONDARY_AMOUNT.lineHeight, SENT_LINE_HEIGHT.secondary],
      ),
      color: interpolateColor(sent.value, [0, 1], [textMuted, textOnBackground]),
    }),
    [sent, textMuted, textOnBackground],
  )

  /** The send glyph fades as the frame grows round it, and the badge draws itself in its
   *  place. */
  const sentIconFrameStyle = useAnimatedStyle(() => {
    const frame = interpolate(
      sent.value,
      [0, 1],
      [ICON_FRAME_SIZE.review, ICON_FRAME_SIZE.sent],
    )
    return {
      width: frame,
      height: frame,
      marginBottom: interpolate(sent.value, [0, 1], [0, SENT_ICON_EXTRA_GAP]),
    }
  }, [sent])
  const sendingIconStyle = useAnimatedStyle(() => ({ opacity: 1 - sent.value }), [sent])
  const isMorphing = Boolean(sentProgress) && !active

  const captionNode = (
    <Pressable
      style={{ marginHorizontal: captionInset }}
      onPress={onCaptionPress}
      disabled={!onCaptionPress}
      accessibilityLabel={caption}
      /* Nothing on screen marks the tap, so a screen reader names it. */
      accessibilityRole={onCaptionPress ? "button" : undefined}
      accessibilityHint={onCaptionPress ? LL.Accessibility.copy() : undefined}
    >
      <Animated.Text
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        numberOfLines={1}
        ellipsizeMode="middle"
        style={[styles.caption, isMorphing && sentCaptionStyle]}
        testID={SEND_HERO_CAPTION_TEST_ID}
      >
        {caption}
      </Animated.Text>
    </Pressable>
  )

  const secondaryLine = secondaryText ? (
    <Animated.Text
      style={[
        styles.amount,
        {
          ...SECONDARY_AMOUNT,
          color: isEmpty ? colors.textDisabled : colors.textMuted,
        },
        isSent && styles.sentSecondary,
        bounceStyle,
        active && secondaryStyle,
        isMorphing && sentSecondaryStyle,
      ]}
      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
      numberOfLines={1}
      testID={SEND_HERO_SECONDARY_TEST_ID}
    >
      {secondaryText}
    </Animated.Text>
  ) : null

  const amounts = (
    <Pressable
      onPress={onSwapCurrency}
      disabled={!onSwapCurrency || !secondaryAmount}
      accessibilityRole={onSwapCurrency ? "button" : undefined}
      accessibilityLabel={amountLabel}
      accessibilityHint={
        onSwapCurrency && secondaryAmount
          ? LL.Accessibility.swapCurrencyHint()
          : undefined
      }
    >
      <Animated.Text
        style={[
          styles.amount,
          {
            ...primarySize,
            color: isEmpty ? colors.textMuted : colors.textOnBackground,
          },
          bounceStyle,
          active && primaryStyle,
        ]}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        numberOfLines={1}
        testID={SEND_HERO_PRIMARY_TEST_ID}
      >
        {primaryAmount}
      </Animated.Text>
      {active ? (
        <Animated.View
          style={secondaryFoldStyle}
          testID={SEND_HERO_SECONDARY_FOLD_TEST_ID}
        >
          {secondaryLine}
        </Animated.View>
      ) : (
        secondaryLine
      )}
    </Pressable>
  )

  const icon = isMorphing ? (
    <View style={styles.iconStack}>
      <Animated.View style={sendingIconStyle}>
        <GaloyIcon name="send" size={ICON_SIZE} color={colors.accent} />
      </Animated.View>
      {isSent && sentPlay ? (
        <View style={styles.badgeOverlay}>
          <SuccessBadge
            key={sentPlay}
            size={SENT_BADGE_SIZE}
            delay={SENT_BADGE_DELAY_MS}
            isDrawn={isSentAtEnd}
          />
        </View>
      ) : null}
    </View>
  ) : (
    "send"
  )

  return (
    <IconHero
      icon={icon}
      iconColor={colors.accent}
      iconSize={ICON_SIZE}
      hasIconBackground={false}
      compact
      iconFrameStyle={isMorphing ? sentIconFrameStyle : undefined}
      hasIcon={hasIcon}
      caption={captionNode}
      title={amounts}
    />
  )
}

const useStyles = makeStyles(({ colors }) => ({
  caption: {
    fontFamily: fonts.regular,
    fontSize: CAPTION_SIZE.review,
    lineHeight: CAPTION_LINE_HEIGHT.review,
    textAlign: "center",
    color: colors.textOnBackground,
  },
  iconStack: {
    width: ICON_SIZE,
    height: ICON_SIZE,
  },
  /** Centred on the glyph's box, which the badge outgrows. */
  badgeOverlay: {
    position: "absolute",
    top: (ICON_SIZE - SENT_BADGE_SIZE) / 2,
    left: (ICON_SIZE - SENT_BADGE_SIZE) / 2,
  },
  amount: {
    fontFamily: fonts.bold,
    textAlign: "center",
  },
  sentSecondary: {
    fontFamily: fonts.regular,
  },
}))
