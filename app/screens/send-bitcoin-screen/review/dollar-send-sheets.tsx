import React, { useCallback, useState } from "react"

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
  const [unpaidConversionCode, setUnpaidConversionCode] = useState<string>()

  return {
    isPriceMovedVisible,
    showPriceMoved: useCallback(() => setIsPriceMovedVisible(true), []),
    closePriceMoved: useCallback(() => setIsPriceMovedVisible(false), []),
    unpaidConversionCode,
    showUnpaidConversion: setUnpaidConversionCode,
  }
}

type Props = Pick<
  ReturnType<typeof useDollarSendSheets>,
  "isPriceMovedVisible" | "closePriceMoved" | "unpaidConversionCode"
>

export const DollarSendSheets: React.FC<Props> = ({
  isPriceMovedVisible,
  closePriceMoved,
  unpaidConversionCode,
}) => {
  const { LL } = useI18nContext()
  const navigation =
    useNavigation<
      NativeStackNavigationProp<RootStackParamList, "sendBitcoinConfirmation">
    >()
  const goHome = useGoHomeAfterSend()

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
        onPrimaryPress: () => navigation.navigate("conversionDetails"),
        secondaryLabel: LL.common.okay(),
        onSecondaryPress: goHome,
      }
  const isUnpaidConversionVisible = unpaidConversionCode !== undefined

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
        title={LL.SendBitcoinConfirmationScreen.unpaidConversionTitle()}
        {...unpaidConversion}
        testID="review-unpaid-conversion-bottom-sheet"
      />
    </>
  )
}
