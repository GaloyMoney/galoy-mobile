import React, { useCallback } from "react"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { useTheme } from "@rn-vui/themed"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { BusyStateScreen, CHIP_GLYPH_SIZE } from "@app/components/busy-state"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"

/**
 * A Lightning send that came back pending (blink-wip#2127): a soft error for a payment
 * that is slower than it should be. It holds for the busy state's standard signal time
 * and then goes Home. Nothing here watches the payment settle, so it never claims an
 * outcome beyond "pending", and shows no receipt for a payment that may still fail.
 */
const SendBitcoinPendingScreen: React.FC = () => {
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList, "sendBitcoinPending">>()

  const handleDone = useCallback(() => navigation.popToTop(), [navigation])

  return (
    <BusyStateScreen
      icon1={<GaloyIcon name="lightning" size={CHIP_GLYPH_SIZE} color={colors.success} />}
      icon2={
        <GaloyIcon
          name="qr-code"
          size={CHIP_GLYPH_SIZE}
          color={colors.textOnBackground}
        />
      }
      title={LL.SendBitcoinScreen.pendingTitle()}
      body={LL.SendBitcoinScreen.pendingBody()}
      completion={{ kind: "timed" }}
      onDone={handleDone}
    />
  )
}

export default SendBitcoinPendingScreen
