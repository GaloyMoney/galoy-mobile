import React, { useCallback, useEffect, useMemo, useRef } from "react"
import {
  CommonActions,
  RouteProp,
  useNavigation,
  useRoute,
} from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { useTheme } from "@rn-vui/themed"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { BusyStateScreen, CHIP_GLYPH_SIZE, SIGNAL_MS } from "@app/components/busy-state"
import { usePendingSendOutcome } from "@app/hooks/use-pending-send-outcome"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { haptics } from "@app/utils/haptics"

import { useSendFailureCopy } from "./hooks/use-send-failure-copy"

/**
 * A send that came back pending (blink-wip#2127): a soft error for a payment that is
 * slower than it should be. That is a Lightning payment, or an on-chain one an earlier
 * attempt already sent and the retry found unconfirmed, which gets the chain chip. For
 * the busy state's standard signal time it follows a Lightning send (blink-wip#2223): one
 * that settles opens its receipt after the success icon, as a send that came back sent
 * does, and one that fails shows the error state. With neither, it goes Home, where the
 * notification under the balance tells of a later outcome.
 */
const SendBitcoinPendingScreen: React.FC = () => {
  const {
    theme: { colors },
  } = useTheme()
  const { LL } = useI18nContext()
  const failureCopy = useSendFailureCopy()
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList, "sendBitcoinPending">>()
  const { params } = useRoute<RouteProp<RootStackParamList, "sendBitcoinPending">>()
  const isOnchain = params?.paymentType === PaymentType.Onchain
  const receipt = params?.receipt

  const followed = usePendingSendOutcome(params?.watch, SIGNAL_MS)

  const handleNavigateHome = useCallback(() => navigation.popToTop(), [navigation])

  /** A settled send replaces this screen with its receipt, which shows the success icon
   *  first, so back from it is Home and never this screen again. */
  const handleOpenReceipt = useCallback(() => {
    if (followed.kind !== "settled" || !receipt) {
      handleNavigateHome()
      return
    }
    const completed: RootStackParamList["sendBitcoinCompleted"] = {
      ...receipt,
      status: "SUCCESS",
      createdAt: followed.createdAt ?? receipt.createdAt,
      hasShownSuccess: false,
    }
    navigation.dispatch((state) => {
      const routes = [
        { name: "Primary" },
        { name: "sendBitcoinCompleted", params: completed },
      ]
      return CommonActions.reset({ ...state, routes, index: routes.length - 1 })
    })
  }, [followed, receipt, navigation, handleNavigateHome])

  /** Carries an exit that came while the screen was covered, until the focus listener
   *  below can take it. */
  const deferredExit = useRef<(() => void) | undefined>(undefined)

  /** A covered screen must not steal navigation: the timer keeps running under whatever
   *  covers it, and leaving then would take that route with it. When it is the app-lock
   *  screen, raised on a resume within the hold, that exposes Home or the receipt while
   *  the app is still locked. */
  const handleDone = useCallback(() => {
    const exit = followed.kind === "settled" ? handleOpenReceipt : handleNavigateHome
    if (!navigation.isFocused()) {
      deferredExit.current = exit
      return
    }
    exit()
  }, [followed, navigation, handleOpenReceipt, handleNavigateHome])

  /** Whatever covered the screen is gone, so the exit held back above is safe to take
   *  now. */
  useEffect(
    () =>
      navigation.addListener("focus", () => {
        const exit = deferredExit.current
        if (!exit) return
        deferredExit.current = undefined
        exit()
      }),
    [navigation],
  )

  const hasFailed = followed.kind === "failed"
  const hasSettled = followed.kind === "settled"

  useEffect(() => {
    if (hasSettled) haptics.success()
  }, [hasSettled])

  useEffect(() => {
    if (hasFailed) haptics.error()
  }, [hasFailed])

  /** The words the problem sheet uses for a send the backend answered as failed. */
  const error = useMemo(
    () =>
      hasFailed
        ? {
            title: LL.SendBitcoinScreen.problemSheetTitle(),
            body: failureCopy(undefined),
            onClose: handleNavigateHome,
          }
        : undefined,
    [hasFailed, LL, failureCopy, handleNavigateHome],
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
      completion={{ kind: "pending", done: followed.kind !== "watching" }}
      onDone={handleDone}
      error={error}
    />
  )
}

export default SendBitcoinPendingScreen
