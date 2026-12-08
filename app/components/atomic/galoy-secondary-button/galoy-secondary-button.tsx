import React, { FunctionComponent, PropsWithChildren } from "react"

import { testProps } from "@app/utils/testProps"
import { TouchableHighlight } from "@app/utils/touchable-wrapper"
import { Button, ButtonProps, makeStyles, useTheme } from "@rn-vui/themed"
import { fonts } from "@app/rne-theme/fonts"

import { GaloyIcon, IconNamesType } from "../galoy-icon"

declare module "@rn-vui/themed" {
  interface ButtonProps {
    underlayColor?: string
  }
}

type GaloySecondaryButtonProps = PropsWithChildren<ButtonProps> & {
  iconName?: IconNamesType
  grey?: boolean
}

export const GaloySecondaryButton: FunctionComponent<GaloySecondaryButtonProps> = (
  props,
) => {
  const { iconName, grey, ...remainingProps } = props
  const {
    theme: { colors },
  } = useTheme()
  const styles = useStyles(props)

  const icon = iconName ? (
    <GaloyIcon
      name={iconName}
      size={18}
      color={grey ? colors.textDisabled : colors.accent}
      style={styles.iconStyle}
    />
  ) : null

  return (
    <Button
      {...(typeof props.title === "string" ? testProps(props.title) : {})}
      {...remainingProps}
      underlayColor={colors.transparent}
      activeOpacity={0.7}
      {...(icon ? { icon } : {})}
      TouchableComponent={TouchableHighlight}
      buttonStyle={styles.buttonStyle}
      disabledStyle={styles.disabledStyle}
      titleStyle={[styles.buttonTitleStyle, props.titleStyle]}
      disabledTitleStyle={[styles.disabledTitleStyle, props.disabledTitleStyle]}
      loadingProps={{
        color: colors.accent,
      }}
    />
  )
}

const useStyles = makeStyles(({ colors }, props: GaloySecondaryButtonProps) => ({
  disabledStyle: {
    opacity: 0.35,
    backgroundColor: colors.transparent,
  },
  buttonStyle: {
    // Figma draws it 50 tall, the same as the primary button it stacks with.
    minHeight: 50,
    backgroundColor: colors.transparent,
  },
  buttonTitleStyle: {
    color: props.grey ? colors.textDisabled : colors.accent,
    fontSize: 20,
    lineHeight: 24,
    fontFamily: fonts.bold,
  },
  disabledTitleStyle: {
    color: props.grey ? colors.textDisabled : colors.accent,
  },
  iconStyle: {
    marginRight: props.iconPosition === "right" ? 0 : 10,
    marginLeft: props.iconPosition === "left" ? 0 : 10,
  },
}))
