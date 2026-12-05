import React, { useCallback, useEffect, useRef } from "react"
import { RouteProp, useNavigation, useRoute } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { useTheme } from "@rn-vui/themed"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { BusyStateScreen, CHIP_GLYPH_SIZE } from "@app/components/busy-state"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"

/**
 * A send that came back pending (blink-wip#2127): a soft error for a payment that is
 * slower than it should be. That is a Lightning payment, or an on-chain one an earlier
 * attempt already sent and the retry found unconfirmed, which gets the chain chip. It
 * holds for the busy state's standard signal time and then goes Home. Nothing here
 * watches the payment settle, so it never claims an outcome beyond "pending", and shows
 * no receipt for a payment that may still fail.
 */
const SendBitcoinPendingScreen: React.FC = () => {
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList, "sendBitcoinPending">>()
  const { params } = useRoute<RouteProp<RootStackParamList, "sendBitcoinPending">>()
  const isOnchain = params?.paymentType === PaymentType.Onchain

  const handleNavigateHome = useCallback(() => navigation.popToTop(), [navigation])

  /** Carries a hold that ran out while the screen was covered, until the focus listener
   *  below can spend it. */
  const isDismissalDeferred = useRef(false)

  /** A covered screen must not steal navigation: the timer keeps running under whatever
   *  covers it, and popping then would take that route with it. When it is the app-lock
   *  screen, raised on a resume within the hold, that exposes Home while the app is
   *  still locked. */
  const handleDone = useCallback(() => {
    if (!navigation.isFocused()) {
      isDismissalDeferred.current = true
      return
    }
    handleNavigateHome()
  }, [navigation, handleNavigateHome])

  /** Whatever covered the screen is gone, so the dismissal held back above is safe to
   *  run now. */
  useEffect(
    () =>
      navigation.addListener("focus", () => {
        if (!isDismissalDeferred.current) return
        isDismissalDeferred.current = false
        handleNavigateHome()
      }),
    [navigation, handleNavigateHome],
  )

  return (
    <BusyStateScreen
      icon1={
        <GaloyIcon
          name={isOnchain ? "chain" : "lightning"}
          size={CHIP_GLYPH_SIZE}
          color={colors.success}
        />
      }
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
