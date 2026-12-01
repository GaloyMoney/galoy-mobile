import React, { Ref, useCallback, useEffect, useRef } from "react"
import { makeStyles, Text } from "@rn-vui/themed"
import { Pressable, StyleProp, View, ViewStyle } from "react-native"

import { useIsSmallDevice } from "@app/hooks/use-is-small-device"
import { radius } from "@app/rne-theme/radius"
import { useI18nContext } from "@app/i18n/i18n-react"
import { haptics } from "@app/utils/haptics"
import { testProps } from "@app/utils/testProps"
import { fonts } from "@app/rne-theme/fonts"
import { GaloyIcon } from "../atomic/galoy-icon"
import { Key as KeyType } from "../amount-input-screen/number-pad-reducer"

const KEY_ROW_PREFIX = "row-"
const KEY_TEST_ID_PREFIX = "Key"
export const CURRENCY_KEYBOARD_TEST_ID = "currency-keyboard"
const BACKSPACE_REPEAT_MS = 300
/** Half the 5 gap between keys. Each key is drawn this far inside its tap area, so the tap
 *  areas meet with no dead strip between keys or rows. */
const KEY_INSET = 2.5

type CurrencyKeyboardProps = {
  /** Returns whether the press changed the amount: a refused key stays silent. */
  onPress: (pressed: KeyType) => boolean
  disabledKeys?: ReadonlySet<KeyType>
  disabled?: boolean
  /** The first key, "1": where screen reader focus lands to start typing an amount. */
  firstKeyRef?: Ref<View>
}

export const CurrencyKeyboard: React.FC<CurrencyKeyboardProps> = ({
  onPress,
  disabledKeys,
  disabled = false,
  firstKeyRef,
}) => {
  const styles = useStyles()
  const isSmallDevice = useIsSmallDevice()

  const keyRows = [
    [KeyType[1], KeyType[2], KeyType[3]],
    [KeyType[4], KeyType[5], KeyType[6]],
    [KeyType[7], KeyType[8], KeyType[9]],
    [KeyType.Decimal, KeyType[0], KeyType.Backspace],
  ]

  return (
    <View testID={CURRENCY_KEYBOARD_TEST_ID} style={styles.keyboard}>
      {keyRows.map((row, rowIndex) => (
        <View
          key={`${KEY_ROW_PREFIX}${rowIndex}`}
          testID={`${CURRENCY_KEYBOARD_TEST_ID}-${KEY_ROW_PREFIX}${rowIndex}`}
          style={styles.keyRow}
        >
          {row.map((key, columnIndex) => {
            const isKeyDisabled = disabled || (disabledKeys?.has(key) ?? false)
            return (
              <Key
                key={key}
                numberPadKey={key}
                handleKeyPress={onPress}
                disabled={isKeyDisabled}
                isCompact={isSmallDevice}
                cellStyle={[
                  styles.cell,
                  rowIndex === 0 && styles.cellFirstRow,
                  rowIndex === keyRows.length - 1 && styles.cellLastRow,
                  columnIndex === 0 && styles.cellFirstColumn,
                  columnIndex === row.length - 1 && styles.cellLastColumn,
                ]}
                pressableRef={key === KeyType[1] ? firstKeyRef : undefined}
              />
            )
          })}
        </View>
      ))}
    </View>
  )
}

const Key = ({
  handleKeyPress,
  numberPadKey,
  disabled,
  isCompact,
  cellStyle,
  pressableRef,
}: {
  numberPadKey: KeyType
  handleKeyPress: (key: KeyType) => boolean
  disabled?: boolean
  /** A short phone's key: 38 tall rather than 45. */
  isCompact?: boolean
  /** The tap area around the drawn key: the whole cell, inset on the sides facing a key. */
  cellStyle?: StyleProp<ViewStyle>
  pressableRef?: Ref<View>
}) => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const isBackspace = numberPadKey === KeyType.Backspace

  /** Latest handler, not the one from the render the hold began in: a pad's handler closes
   *  over its current amount, so a stale one would re-apply the same deletion every tick. */
  const handleKeyPressRef = useRef(handleKeyPress)
  handleKeyPressRef.current = handleKeyPress
  const repeatTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  /** One haptic per pointer gesture: a held backspace deletes repeatedly but buzzes once.
   *  Armed only by pressIn. An accessibility click calls onPress and never pressIn, so it
   *  must not leave the guard set. */
  const hasTapped = useRef(false)
  const pointerDown = useRef(false)
  /** A repeat tick already deleted. Release still emits onPress; that press must not delete again. */
  const repeatFired = useRef(false)
  /** Cleared if the release onPress follows pressOut. If it never comes, the timeout drops the guard. */
  const releaseGuard = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearReleaseGuard = useCallback(() => {
    if (!releaseGuard.current) return
    clearTimeout(releaseGuard.current)
    releaseGuard.current = null
  }, [])

  const stopRepeat = useCallback(() => {
    if (!repeatTimer.current) return
    clearInterval(repeatTimer.current)
    repeatTimer.current = null
  }, [])

  const press = (key: KeyType) => {
    const accepted = handleKeyPressRef.current(key)
    if (accepted && !(pointerDown.current && hasTapped.current)) {
      hasTapped.current = pointerDown.current
      haptics.tap()
    }
    return accepted
  }

  const endPointerGesture = () => {
    pointerDown.current = false
    hasTapped.current = false
  }

  const handlePressIn = (key: KeyType) => {
    pointerDown.current = true
    hasTapped.current = false
    repeatFired.current = false
    clearReleaseGuard()
    if (key !== KeyType.Backspace) return
    stopRepeat()
    /** A refused tick means the amount is empty: stop rather than tick against nothing. */
    repeatTimer.current = setInterval(() => {
      repeatFired.current = true
      if (!press(key)) stopRepeat()
    }, BACKSPACE_REPEAT_MS)
  }

  const handlePressOut = () => {
    stopRepeat()
    if (!repeatFired.current) return
    clearReleaseGuard()
    releaseGuard.current = setTimeout(() => {
      repeatFired.current = false
      pointerDown.current = false
      hasTapped.current = false
      releaseGuard.current = null
    }, 0)
  }

  const handlePress = () => {
    clearReleaseGuard()
    if (!repeatFired.current) press(numberPadKey)
    repeatFired.current = false
    endPointerGesture()
  }

  /** A key disabled mid-hold may never see its press-out. */
  useEffect(() => {
    if (disabled) stopRepeat()
  }, [disabled, stopRepeat])

  useEffect(
    () => () => {
      stopRepeat()
      clearReleaseGuard()
    },
    [stopRepeat, clearReleaseGuard],
  )

  return (
    <Pressable
      ref={pressableRef}
      disabled={disabled}
      style={cellStyle}
      onPressIn={() => handlePressIn(numberPadKey)}
      onPress={handlePress}
      onPressOut={handlePressOut}
      {...testProps(`${KEY_TEST_ID_PREFIX} ${numberPadKey}`)}
      accessibilityRole="button"
      accessibilityLabel={isBackspace ? LL.Accessibility.deleteKey() : numberPadKey}
      accessibilityState={{ disabled }}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.key,
            isCompact && styles.keyCompact,
            disabled && styles.keyDisabled,
            pressed && styles.keyPressedBg,
          ]}
        >
          {isBackspace ? (
            <GaloyIcon name="back-space" size={28} color={styles.backspaceIcon.color} />
          ) : (
            <Text style={styles.keyText}>{numberPadKey}</Text>
          )}
        </View>
      )}
    </Pressable>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  keyboard: {
    maxWidth: 480,
    width: "100%",
    alignSelf: "center",
    paddingVertical: 0,
  },
  keyRow: {
    flexDirection: "row",
  },
  /** `flex: 1` shares the row out after each cell's padding, so an edge key, inset on one
   *  side only, draws as wide as a middle one. */
  cell: {
    flex: 1,
    padding: KEY_INSET,
  },
  /** The keypad's outer edge needs no inset: the keys meet it, as they did before. */
  cellFirstRow: {
    paddingTop: 0,
  },
  cellLastRow: {
    paddingBottom: 0,
  },
  cellFirstColumn: {
    paddingLeft: 0,
  },
  cellLastColumn: {
    paddingRight: 0,
  },
  /** `flexGrow` fills the cell's height: a key whose text grows at a large font size makes
   *  its row taller, and the icon-only backspace must grow with it rather than sit short at
   *  the top of its cell. */
  key: {
    flexGrow: 1,
    minHeight: 45,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.default,
    borderWidth: 1,
    borderColor: colors.neutral,
  },
  keyCompact: {
    minHeight: 38,
  },
  keyDisabled: {
    opacity: 0.4,
  },
  keyPressedBg: {
    backgroundColor: colors.surfaceInteractive,
  },
  keyText: {
    fontFamily: fonts.bold,
    fontSize: 28,
    lineHeight: 32,
    textAlign: "center",
  },
  backspaceIcon: {
    color: colors.accent,
  },
}))
