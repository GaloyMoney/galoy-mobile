import React, { useState } from "react"
import { radius } from "@app/rne-theme/radius"
import { testProps } from "@app/utils/testProps"
import { Button, Skeleton, makeStyles } from "@rn-vui/themed"

type Variant = "warning" | "danger" | "critical"

type Props = {
  title: string
  onPress: () => void
  variant: Variant
  loading?: boolean
}

export const SettingsButton: React.FC<Props> = ({ title, onPress, variant, loading }) => {
  const [isPressed, setIsPressed] = useState(false)
  const styles = useStyles({ variant, isPressed })
  const isCritical = variant === "critical"

  if (loading) return <Skeleton style={styles.containerStyle} />

  return (
    <Button
      title={title}
      {...testProps(title)}
      onPress={onPress}
      onPressIn={() => setIsPressed(true)}
      onPressOut={() => setIsPressed(false)}
      // The critical fill turns to error on press, so it doesn't fade as well
      {...(isCritical && { activeOpacity: 1 })}
      titleStyle={styles.titleStyle}
      containerStyle={styles.containerStyle}
      buttonStyle={styles.buttonStyle}
    />
  )
}

const useStyles = makeStyles(
  ({ colors }, { variant, isPressed }: { variant: Variant; isPressed: boolean }) => {
    const criticalBackground = isPressed ? colors.error : colors.errorBackground

    return {
      containerStyle: {
        height: 42,
        borderRadius: radius.default,
      },
      buttonStyle: {
        height: 42,
        borderRadius: radius.default,
        backgroundColor:
          variant === "critical" ? criticalBackground : colors.surfaceInteractive,
      },
      titleStyle: {
        color:
          // White would sit on the pale light-mode errorBackground at 1.2:1
          variant === "critical"
            ? colors.textOnBackground
            : variant === "warning"
              ? colors.accent
              : colors.error,
      },
    }
  },
)
