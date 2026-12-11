import React, { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  KeyboardTypeOptions,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native"
import { MAX_FONT_SIZE_MULTIPLIER } from "@app/rne-theme/text-scaling"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { radius } from "@app/rne-theme/radius"
import { GaloyIcon, IconNamesType } from "@app/components/atomic/galoy-icon"
import { useI18nContext } from "@app/i18n/i18n-react"
import { staticSurface } from "@app/rne-theme/surfaces"
import { groupTitleGap } from "@app/rne-theme/tokens"
import { fonts } from "@app/rne-theme/fonts"

export const ValueStyle = {
  Bold: "bold",
  Regular: "regular",
} as const

export type ValueStyleType = (typeof ValueStyle)[keyof typeof ValueStyle]

const InputSize = {
  Default: "default",
  Large: "large",
} as const

type InputSizeType = (typeof InputSize)[keyof typeof InputSize]

type IconProps = {
  rightIcon?: IconNamesType
}

type InputFieldProps = {
  label: string
  value: string
  onPress?: () => void
  onChangeText?: (text: string) => void
  onBlur?: (value: string) => void
  editable?: boolean
  placeholder?: string
  valueStyle?: ValueStyleType
  size?: InputSizeType
  helperText?: string
  error?: boolean
  errorMessage?: string
  required?: boolean
  minLength?: number
  validate?: (value: string) => string | undefined
  loading?: boolean
  disabled?: boolean
  keyboardType?: KeyboardTypeOptions
  maxLength?: number
  /** Keeps a line under the field for helper or error text, so the layout doesn't jump
   *  when one appears. Turn it off for a field that never shows either. */
  reserveHelperLine?: boolean
  formatDisplay?: (value: string) => string
  testID?: string
} & IconProps

type StyleProps = {
  valueStyle: ValueStyleType
  size: InputSizeType
}

export const InputField: React.FC<InputFieldProps> = ({
  label,
  value,
  rightIcon,
  onPress,
  onChangeText,
  onBlur,
  editable,
  placeholder,
  valueStyle = ValueStyle.Bold,
  size = InputSize.Default,
  helperText,
  error = false,
  errorMessage,
  required = false,
  minLength,
  validate,
  loading = false,
  disabled = false,
  keyboardType,
  maxLength,
  reserveHelperLine = true,
  formatDisplay,
  testID,
}) => {
  const styles = useStyles({ valueStyle, size })
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()

  const isEditable = editable || onBlur !== undefined || onChangeText !== undefined

  const [internalValue, setInternalValue] = useState(value)
  const [isFocused, setIsFocused] = useState(false)
  const [hasBlurred, setHasBlurred] = useState(false)
  const [hasTyped, setHasTyped] = useState(false)

  const validateRef = useRef(validate)
  validateRef.current = validate

  useEffect(() => {
    if (!isFocused && !disabled) {
      setInternalValue(value)
    }
  }, [value, isFocused, disabled])

  const validationError = useMemo(() => {
    if (!hasBlurred && !hasTyped) return undefined

    if (errorMessage !== undefined) return errorMessage

    const trimmed = (isEditable ? internalValue : value).trim()
    if (required && trimmed.length === 0) return LL.common.validation.required()
    if (minLength && trimmed.length > 0 && trimmed.length < minLength)
      return LL.common.validation.minChars({ min: minLength })
    if (validateRef.current) return validateRef.current(trimmed)
    return undefined
  }, [
    hasBlurred,
    hasTyped,
    errorMessage,
    isEditable,
    internalValue,
    value,
    required,
    minLength,
    LL,
  ])

  const displayHelperText = validationError ?? helperText
  const isError = Boolean(validationError) || error

  const rightIconElement = rightIcon ? (
    <GaloyIcon name={rightIcon} size={20} color={colors.accent} />
  ) : null

  if (isEditable) {
    const displayValue =
      formatDisplay && !isFocused ? formatDisplay(internalValue) : internalValue

    return (
      <View style={styles.container} testID={testID}>
        <Text style={styles.label}>{label}</Text>
        <View style={[styles.valueContainer, disabled && styles.valueContainerDisabled]}>
          <TextInput
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            style={[styles.value, styles.editableInput]}
            value={displayValue}
            onChangeText={(text) => {
              setInternalValue(text)
              setHasTyped(true)
              onChangeText?.(text)
            }}
            placeholder={placeholder ?? label}
            placeholderTextColor={colors.textDisabled}
            selectionColor={colors.accent}
            accessibilityLabel={label}
            keyboardType={keyboardType}
            maxLength={maxLength}
            editable={!disabled}
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false)
              setHasBlurred(true)
              onBlur?.(internalValue)
            }}
          />
          {loading ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            rightIconElement
          )}
        </View>
        {reserveHelperLine && (
          <View style={[styles.helperTextContainer, styles.helperSpacing]}>
            {displayHelperText ? (
              <View style={styles.helperTextRow}>
                {isError && (
                  <GaloyIcon name="warning-circle" size={12} color={colors.error} />
                )}
                <Text style={[styles.helperText, isError && styles.helperTextError]}>
                  {displayHelperText}
                </Text>
              </View>
            ) : null}
          </View>
        )}
      </View>
    )
  }

  const content = (
    <View style={[styles.valueContainer, !onPress && styles.valueContainerStatic]}>
      <Text style={styles.value}>{value}</Text>
      {rightIconElement}
    </View>
  )

  const pressableContent = onPress ? (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {content}
    </TouchableOpacity>
  ) : (
    content
  )

  /** A picker is never typed in or blurred, so its error shows as soon as it has one:
   *  otherwise a value the member cannot type over would block the form unexplained. */
  const pickerHelperText = errorMessage ?? helperText
  const isPickerError = errorMessage !== undefined || isError

  return (
    <View style={styles.container} testID={testID}>
      <Text style={styles.label}>{label}</Text>
      {pressableContent}
      {pickerHelperText ? (
        <Text
          style={[
            styles.helperText,
            styles.helperSpacing,
            isPickerError && styles.helperTextError,
          ]}
        >
          {pickerHelperText}
        </Text>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles(({ colors }, { valueStyle, size }: StyleProps) => {
  const isBold = valueStyle === ValueStyle.Bold
  const isLarge = size === InputSize.Large

  return {
    container: {},
    label: {
      color: colors.textSecondary,
      fontSize: 14,
      fontFamily: fonts.regular,
      lineHeight: 20,
      marginBottom: groupTitleGap,
    },
    valueContainer: {
      backgroundColor: colors.surfaceInteractive,
      borderRadius: radius.default,
      minHeight: isLarge ? 52 : 50,
      paddingLeft: 14,
      paddingRight: 10,
      paddingVertical: isLarge ? 14 : 5,
      justifyContent: "center",
      flexDirection: "row",
      alignItems: "center",
    },
    valueContainerDisabled: {
      opacity: 0.5,
    },
    valueContainerStatic: staticSurface(colors),
    value: {
      flex: 1,
      color: isLarge || isBold ? colors.textOnBackground : colors.textMuted,
      fontSize: isLarge ? 18 : isBold ? 14 : 16,
      fontFamily: !isLarge && isBold ? fonts.bold : fonts.regular,
      lineHeight: isLarge ? 24 : isBold ? 20 : 22,
    },
    editableInput: {
      padding: 0,
    },
    helperText: {
      color: colors.textOnBackground,
      fontSize: 10,
      lineHeight: 13,
      fontFamily: fonts.regular,
    },
    helperTextError: {
      color: colors.error,
    },
    helperSpacing: {
      marginTop: 3,
    },
    helperTextContainer: {
      minHeight: 13,
    },
    helperTextRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
  }
})
