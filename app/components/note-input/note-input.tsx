import React, { useEffect, useRef, useState } from "react"
import {
  Keyboard,
  Pressable,
  View,
  TextInput,
  StyleProp,
  ViewStyle,
  TouchableOpacity,
} from "react-native"
import { MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"
import { isIos } from "@app/utils/helper"

import { radius } from "@app/rne-theme/radius"
import { useI18nContext } from "@app/i18n/i18n-react"
import { testProps } from "@app/utils/testProps"
import { makeStyles, useTheme } from "@rn-vui/themed"
import { fonts } from "@app/rne-theme/fonts"

import { GaloyIcon, IconNamesType } from "../atomic/galoy-icon"

export type NoteInputProps = {
  onBlur?: (() => void) | undefined
  onFocus?: () => void
  onChangeText?: ((text: string) => void) | undefined
  value?: string | undefined
  editable?: boolean | undefined
  style?: StyleProp<ViewStyle>
  big?: boolean
  iconSize?: number
  fontSize?: number
  /** Replaces "Add note" as both the placeholder and the field's accessibility label. */
  placeholder?: string
  /** Defaults to textOnBackground. */
  placeholderTextColor?: string
  maxLength?: number
  icon?: IconNamesType
  /** While the field holds text, a close icon replaces the icon and empties the field. */
  clearable?: boolean
  /** Draws an error border, with no message, once the text reaches maxLength. */
  limitBorder?: boolean
}

export const NoteInput: React.FC<NoteInputProps> = ({
  onChangeText,
  value,
  editable,
  onBlur,
  onFocus,
  style,
  big = true,
  iconSize = 18,
  fontSize = 16,
  placeholder,
  placeholderTextColor,
  maxLength = 500,
  icon = "pencil",
  clearable = false,
  limitBorder = false,
}) => {
  const { LL } = useI18nContext()
  const label = placeholder ?? LL.NoteInput.addNote()
  const [isFocused, setIsFocused] = useState(false)
  const atLimit = limitBorder && (value?.length ?? 0) >= maxLength
  const styles = useStyles({ editable: Boolean(editable), big, isFocused })
  const {
    theme: { colors },
  } = useTheme()
  const textInputRef = useRef<TextInput>(null)

  /** Android's back gesture closes the keyboard but keeps the field focused; let go of it
   *  too, so the field never looks focused with no keyboard to type on. */
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidHide", () =>
      textInputRef.current?.blur(),
    )
    return () => sub.remove()
  }, [])

  const focusTextInput = () => {
    if (textInputRef.current) {
      textInputRef.current.focus()
    }
  }
  return (
    // The whole field focuses the input, since the input itself is only one line tall. Not
    // an element of its own for a screen reader, which reaches the input directly.
    <Pressable
      style={[
        styles.fieldBackground,
        limitBorder && styles.limitBorder,
        atLimit && styles.limitBorderError,
        style,
      ]}
      onPress={focusTextInput}
      accessible={false}
    >
      <View style={styles.noteContainer}>
        <TextInput
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          {...testProps("add-note")}
          accessibilityLabel={label}
          style={[styles.noteInput, { fontSize }]}
          placeholder={label}
          placeholderTextColor={placeholderTextColor ?? colors.textOnBackground}
          onChangeText={onChangeText}
          onFocus={() => {
            setIsFocused(true)
            onFocus?.()
          }}
          onBlur={() => {
            setIsFocused(false)
            onBlur?.()
          }}
          value={value}
          editable={editable}
          selectTextOnFocus
          maxLength={maxLength}
          ref={textInputRef}
        />
        {clearable && value ? (
          <TouchableOpacity
            {...testProps("clear-note")}
            style={styles.noteIconContainer}
            onPress={() => onChangeText?.("")}
            accessibilityRole="button"
            accessibilityLabel={LL.NoteInput.clearNote()}
          >
            <GaloyIcon name="close" size={iconSize} color={colors.accent} weight="bold" />
          </TouchableOpacity>
        ) : (
          /* The same target as the field, so a screen reader skips it. */
          <TouchableOpacity
            style={styles.noteIconContainer}
            onPress={focusTextInput}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <GaloyIcon name={icon} size={iconSize} color={colors.accent} />
          </TouchableOpacity>
        )}
      </View>
    </Pressable>
  )
}

const useStyles = makeStyles(
  (
    { colors },
    { editable, big, isFocused }: { editable: boolean; big: boolean; isFocused: boolean },
  ) => ({
    fieldBackground: {
      flexDirection: "row",
      borderStyle: "solid",
      overflow: "hidden",
      /** Lifts to grey6 while typed in, as the conversion fields do. */
      backgroundColor: isFocused ? colors.surfacePressed : colors.surfaceInteractive,
      paddingHorizontal: 10,
      borderRadius: radius.default,
      alignItems: "center",
      minHeight: big ? 60 : 50,
      opacity: editable ? 1 : 0.5,
    },
    /** Always 1 wide, so turning red never moves the text. */
    limitBorder: {
      borderWidth: 1,
      borderColor: "transparent",
    },
    limitBorderError: {
      borderColor: colors.error,
    },
    fieldContainer: {
      marginBottom: 12,
    },
    noteContainer: {
      flex: 1,
      flexDirection: "row",
    },
    noteIconContainer: {
      justifyContent: "center",
      alignItems: "flex-start",
      paddingLeft: 20,
    },
    noteIcon: {
      justifyContent: "center",
      alignItems: "center",
    },
    noteInput: {
      flex: 1,
      color: colors.textOnBackground,
      fontFamily: fonts.regular,
      /** iOS lays a single-line input's text out from its baseline, so a fixed line height
       *  only adds room above it and the text sits low; its own font metrics centre it. */
      ...(isIos ? {} : { lineHeight: 20 }),
      /** No platform padding, so the field's min height and font scale set its size. */
      paddingVertical: 0,
    },
  }),
)
