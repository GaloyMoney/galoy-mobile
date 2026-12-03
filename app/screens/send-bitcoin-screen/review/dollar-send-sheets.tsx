import React, { useCallback, useRef, useState } from "react"

import { ErrorMsgBottomSheet } from "@app/components/error-msg-bottom-sheet"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { isUnpaidConversionConvertingBack } from "../amount-fixable-error"
import { useGoHomeAfterSend } from "../hooks/use-home-on-back-after-send"

/**
 * The two sheets only a self-custodial dollar send opens on review (blink-wip#2426):
 * - the price moved since review by more than a cent, so nothing was sent (R5)
 * - the dollars were converted and then the payment did not go out (R6)
 */
export const useDollarSendSheets = () => {
  const [isPriceMovedVisible, setIsPriceMovedVisible] = useState(false)
  /** The code stays once the sheet closes, so its copy holds while it slides out. */
  const [unpaidConversionCode, setUnpaidConversionCode] = useState<string>()
  const [isUnpaidConversionVisible, setIsUnpaidConversionVisible] = useState(false)

  return {
    isPriceMovedVisible,
    showPriceMoved: useCallback(() => setIsPriceMovedVisible(true), []),
    closePriceMoved: useCallback(() => setIsPriceMovedVisible(false), []),
    unpaidConversionCode,
    isUnpaidConversionVisible,
    showUnpaidConversion: useCallback((code: string) => {
      setUnpaidConversionCode(code)
      setIsUnpaidConversionVisible(true)
    }, []),
    closeUnpaidConversion: useCallback(() => setIsUnpaidConversionVisible(false), []),
  }
}

type Props = Pick<
  ReturnType<typeof useDollarSendSheets>,
  | "isPriceMovedVisible"
  | "closePriceMoved"
  | "unpaidConversionCode"
  | "isUnpaidConversionVisible"
  | "closeUnpaidConversion"
>

export const DollarSendSheets: React.FC<Props> = ({
  isPriceMovedVisible,
  closePriceMoved,
  unpaidConversionCode,
  isUnpaidConversionVisible,
  closeUnpaidConversion,
}) => {
  const { LL } = useI18nContext()
  const navigation =
    useNavigation<
      NativeStackNavigationProp<RootStackParamList, "sendBitcoinConfirmation">
    >()
  const goHome = useGoHomeAfterSend()

  /** Transfer is asked for from the sheet, and opened only once the sheet has gone: review
   *  stays under Transfer, and its sheet would stay on top of it. */
  const isTransferAsked = useRef(false)
  const askForTransfer = () => {
    isTransferAsked.current = true
    closeUnpaidConversion()
  }
  const openAskedTransfer = () => {
    if (!isTransferAsked.current) return
    isTransferAsked.current = false
    navigation.navigate("conversionDetails")
  }

  /** With stable balance on, the SDK turns the sats back into dollars by itself;
   *  otherwise they wait in the Bitcoin wallet, and Transfer converts them back. */
  const unpaidConversion = isUnpaidConversionConvertingBack(unpaidConversionCode)
    ? {
        body: LL.SendBitcoinConfirmationScreen.unpaidConversionConvertingBackBody(),
        primaryLabel: LL.common.okay(),
        onPrimaryPress: goHome,
      }
    : {
        body: LL.SendBitcoinConfirmationScreen.unpaidConversionBody(),
        primaryLabel: LL.SendBitcoinConfirmationScreen.convertToDollars(),
        onPrimaryPress: askForTransfer,
        secondaryLabel: LL.common.okay(),
        onSecondaryPress: goHome,
      }

  return (
    <>
      <ErrorMsgBottomSheet
        isVisible={isPriceMovedVisible}
        onClose={closePriceMoved}
        title={LL.SendBitcoinConfirmationScreen.priceMovedTitle()}
        body={LL.SendBitcoinConfirmationScreen.priceMovedBody()}
        primaryLabel={LL.SendBitcoinConfirmationScreen.priceMovedAction()}
        onPrimaryPress={closePriceMoved}
        hasHaptic={false}
        testID="review-price-moved-bottom-sheet"
      />
      <ErrorMsgBottomSheet
        isVisible={isUnpaidConversionVisible}
        onClose={goHome}
        onHidden={openAskedTransfer}
        title={LL.SendBitcoinConfirmationScreen.unpaidConversionTitle()}
        {...unpaidConversion}
        testID="review-unpaid-conversion-bottom-sheet"
      />
    </>
  )
}
