import React, { useCallback, useEffect, useRef, useState } from "react"
import { AppState, View, ScrollView } from "react-native"
import ViewShot, { type ViewShotRef } from "react-native-view-shot"

import { radius } from "@app/rne-theme/radius"
import { staticSurface } from "@app/rne-theme/surfaces"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { Screen } from "@app/components/screen"
import {
  CompletedTextAnimation,
  SuccessIconAnimation,
} from "@app/components/success-animation"
import { SuccessActionComponent } from "@app/components/success-action"
import { useSettingsScreenQuery } from "@app/graphql/generated"
import { useScreenshot } from "@app/hooks"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { RouteProp, useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { testProps } from "../../utils/testProps"
import { PaymentSendCompletedStatus } from "./use-send-payment"
import LogoLightMode from "@app/assets/logo/blink-logo-light.svg"
import LogoDarkMode from "@app/assets/logo/app-logo-dark.svg"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloySecondaryButton } from "@app/components/atomic/galoy-secondary-button"
import { SuccessActionTag } from "@app/components/success-action/success-action"
import { LNURLPaySuccessAction, utils } from "lnurl-pay"
import { formatUnixTimestampYMDHM } from "@app/utils/date"
import {
  formatTimeToMempool,
  timeToMempool,
} from "../transaction-detail-screen/format-time"
import { GaloyIconButton } from "@app/components/atomic/galoy-icon-button"
import { TranslationFunctions } from "@app/i18n/i18n-types"
import { useRemoteConfig } from "@app/config/feature-flags-context"
import { PaymentType } from "@blinkbitcoin/blink-client"

import { PaymentDetailType } from "./payment-details/index.types"
import { receiptDestination } from "./receipt-destination"
import { ReceiptTornEdge } from "./receipt-torn-edge"

/** The logo's artwork inside both logo files, so it draws at Figma's 150 x 45.5
 *  without the files' own padding. */
const LOGO_ARTWORK_VIEW_BOX = "112.4 93.73 769 233.44"

type StatusProcessed = "SUCCESS" | "QUEUED"

interface Props {
  route: RouteProp<RootStackParamList, "sendBitcoinCompleted">
}

/** Only a send queued for the mempool arrives here pending: any other pending send goes
 *  to the pending screen instead (blink-wip#2127). */
const processStatus = (status: PaymentSendCompletedStatus): StatusProcessed =>
  status === "SUCCESS" ? "SUCCESS" : "QUEUED"

const formatPaymentType = ({
  blinkToBlinkLabel,
  paymentType,
}: {
  blinkToBlinkLabel: string
  paymentType?: PaymentType | string
}): string => {
  return paymentType === PaymentType.Intraledger ? blinkToBlinkLabel : paymentType ?? ""
}

const useSuccessMessage = (
  successAction?: LNURLPaySuccessAction,
  preimage?: string,
): string => {
  return useCallback(() => {
    if (!successAction) return ""

    const { tag, message, description, url } = successAction
    const decryptedMessage =
      tag === SuccessActionTag.AES && preimage
        ? utils.decipherAES({ successAction, preimage })
        : null

    const textContent = [message, description, decryptedMessage].filter(Boolean).join(" ")
    const includeUrl = url && !textContent.includes(url)

    return includeUrl ? `${textContent} ${url}`.trim() : textContent
  }, [successAction, preimage])()
}

const STALE_BACKGROUND_MS = 30_000

/** Quick trips away (opening a link, locking the phone) keep the receipt on return. */
const useOnStaleBackgroundReturn = (onStaleReturn: () => void) => {
  const backgroundedAt = useRef<number | null>(null)
  const onStaleReturnRef = useRef(onStaleReturn)

  useEffect(() => {
    onStaleReturnRef.current = onStaleReturn
  }, [onStaleReturn])

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      if (nextAppState === "background") {
        backgroundedAt.current = Date.now()
        return
      }
      const tripStartedAt = backgroundedAt.current
      const isReturningToForeground = nextAppState === "active" && tripStartedAt !== null
      if (!isReturningToForeground) return

      backgroundedAt.current = null
      const isStale = Date.now() - tripStartedAt >= STALE_BACKGROUND_MS
      if (isStale) {
        onStaleReturnRef.current()
      }
    })
    return () => subscription.remove()
  }, [])
}

const SuccessIconComponent: React.FC<{
  status: StatusProcessed
  arrivalAtMempoolEstimate: number | undefined
}> = ({ status, arrivalAtMempoolEstimate }) => {
  const styles = useStyles()
  const { LL, locale } = useI18nContext()

  const getStatusIcon = () => {
    const iconMap = {
      SUCCESS: () => <GaloyIcon name="payment-success" size={100} />,
      QUEUED: () => <GaloyIcon name="payment-pending" size={100} />,
    }
    return iconMap[status]()
  }

  const getStatusText = () => {
    const textMap = {
      SUCCESS: () => LL.SendBitcoinScreen.success(),
      QUEUED: () =>
        LL.TransactionDetailScreen.txNotBroadcast({
          countdown: formatTimeToMempool(
            timeToMempool(arrivalAtMempoolEstimate as number),
            LL,
            locale,
          ),
        }),
    }
    return textMap[status]()
  }

  return (
    <View style={styles.successViewContainer} {...testProps("Success Text")}>
      <SuccessIconAnimation>{getStatusIcon()}</SuccessIconAnimation>
      <CompletedTextAnimation>
        <Text style={styles.completedText} {...testProps(status)} type={"p2"}>
          {getStatusText()}
        </Text>
      </CompletedTextAnimation>
    </View>
  )
}

const PaymentDetailsSection: React.FC<{
  currencyAmount?: string
  satAmount?: string
  satFeeAmount?: string
  currencyFeeAmount?: string
  usernameTitle: string
  destination?: string
  createdAt?: number
  paymentType?: PaymentDetailType
  noteMessage: string
  LL: TranslationFunctions
}> = ({
  currencyAmount,
  satAmount,
  satFeeAmount,
  currencyFeeAmount,
  usernameTitle,
  destination,
  createdAt,
  paymentType,
  noteMessage,
  LL,
}) => {
  const styles = useStyles()

  const formattedTime = createdAt
    ? formatUnixTimestampYMDHM({ timestampSeconds: createdAt })
    : ""

  /** Sats lead only when there is no display amount to lead with. */
  const amountTitle = currencyAmount || satAmount
  const amountSubtitle = currencyAmount ? satAmount : undefined

  return (
    <View>
      <View style={styles.receiptCard}>
        {amountTitle ? (
          <>
            <View style={styles.amountHeader} {...testProps("Receipt Amount")}>
              <Text type="h1" bold style={styles.amountText}>
                {amountTitle}
              </Text>
              {amountSubtitle ? (
                <Text type="p3" style={styles.amountText}>
                  {amountSubtitle}
                </Text>
              ) : null}
            </View>
            <View style={styles.divider} />
          </>
        ) : null}

        <SuccessActionComponent
          title={LL.SendBitcoinScreen.sender()}
          text={usernameTitle}
          titleStyle={styles.rowTitle}
          key="sender"
          visible={Boolean(usernameTitle)}
        />
        <SuccessActionComponent
          title={LL.SendBitcoinScreen.recipient()}
          text={
            destination && paymentType
              ? receiptDestination(paymentType, destination)
              : destination
          }
          titleStyle={styles.rowTitle}
          key="recipient"
          visible={Boolean(destination)}
        />
        <SuccessActionComponent
          title={LL.SendBitcoinScreen.feeLabel()}
          text={currencyFeeAmount}
          subValue={satFeeAmount}
          inlineSubValue
          titleStyle={styles.rowTitle}
          key="fee"
          visible={Boolean(currencyFeeAmount)}
        />
        <SuccessActionComponent
          title={LL.SendBitcoinScreen.time()}
          text={formattedTime}
          titleStyle={styles.rowTitle}
          key="time"
          visible={Boolean(createdAt)}
        />
        <SuccessActionComponent
          title={LL.SendBitcoinScreen.type()}
          text={formatPaymentType({
            blinkToBlinkLabel: LL.common.blinkToBlink(),
            paymentType,
          })}
          titleStyle={styles.rowTitle}
          key="type"
          visible={Boolean(paymentType)}
        />
        <SuccessActionComponent
          title={LL.SendBitcoinScreen.noteLabel()}
          text={noteMessage}
          titleStyle={styles.rowTitle}
          key="note"
          visible={Boolean(noteMessage)}
        />
      </View>
      <ReceiptTornEdge />
    </View>
  )
}

const HeaderSection: React.FC<{
  isTakingScreenshot: boolean
  onClose: () => void
}> = ({ isTakingScreenshot, onClose }) => {
  const styles = useStyles()

  if (isTakingScreenshot) return null

  return (
    <View style={styles.headerContainer}>
      <GaloyIconButton iconOnly size="large" name="close" onPress={onClose} />
    </View>
  )
}

const SendBitcoinCompletedScreen: React.FC<Props> = ({ route }) => {
  const [showSuccessIcon, setShowSuccessIcon] = useState(!route.params.hasShownSuccess)
  const viewRef = useRef<ViewShotRef>(null)

  const {
    arrivalAtMempoolEstimate,
    status: statusRaw,
    successAction,
    preimage,
    note,
    currencyAmount,
    satAmount,
    currencyFeeAmount,
    satFeeAmount,
    destination,
    paymentType,
    createdAt,
  } = route.params

  const styles = useStyles()
  const {
    theme: { mode },
  } = useTheme()
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList, "sendBitcoinCompleted">>()
  const { LL } = useI18nContext()

  const { data } = useSettingsScreenQuery({ fetchPolicy: "cache-first" })
  const { successIconDuration } = useRemoteConfig()

  const status = processStatus(statusRaw)
  const usernameTitle = data?.me?.username || LL.common.blinkUser()
  const successActionMessage = useSuccessMessage(successAction, preimage)
  /** The Note shows the LNURL success action if present, otherwise the payment memo. */
  const noteMessage = successActionMessage || note?.trim() || ""
  const Logo = mode === "dark" ? LogoDarkMode : LogoLightMode

  const { isTakingScreenshot, captureAndShare } = useScreenshot(viewRef)

  useEffect(() => {
    if (!showSuccessIcon) return
    const timer = setTimeout(() => setShowSuccessIcon(false), successIconDuration)
    return () => clearTimeout(timer)
  }, [showSuccessIcon, successIconDuration])

  const handleNavigateHome = useCallback(() => navigation.popToTop(), [navigation])

  /** Carries a stale return that arrived while the receipt was covered, until the focus
   *  listener below can spend it. Dropping it instead would strand the receipt for the rest
   *  of the session, which is the very thing this screen dismisses itself to avoid. */
  const isDismissalDeferred = useRef(false)

  /** A covered receipt must not steal navigation: on a second background trip taken from
   *  the app-lock screen, popping would tear the lock off the stack and expose Home while
   *  the app is still locked. The first trip is never covered, because AppStateWrapper
   *  raises the lock only after awaiting the keystore, so this synchronous listener always
   *  runs first. That relock has to stay asynchronous: were it to push the lock before this
   *  runs, the receipt would survive underneath and the isResume goBack would land the user
   *  right back on it. */
  const handleStaleReturn = useCallback(() => {
    if (!navigation.isFocused()) {
      isDismissalDeferred.current = true
      return
    }
    handleNavigateHome()
  }, [navigation, handleNavigateHome])

  useOnStaleBackgroundReturn(handleStaleReturn)

  /** Whatever covered the receipt is gone and the stale one is on screen again, so the
   *  dismissal held back above is safe to run now. */
  useEffect(
    () =>
      navigation.addListener("focus", () => {
        if (!isDismissalDeferred.current) return
        isDismissalDeferred.current = false
        handleNavigateHome()
      }),
    [navigation, handleNavigateHome],
  )

  if (showSuccessIcon) {
    return (
      <Screen headerShown={false}>
        <SuccessIconComponent
          status={status}
          arrivalAtMempoolEstimate={arrivalAtMempoolEstimate}
        />
      </Screen>
    )
  }

  return (
    <Screen headerShown={false}>
      <HeaderSection
        isTakingScreenshot={isTakingScreenshot}
        onClose={handleNavigateHome}
      />

      <ViewShot ref={viewRef} style={styles.viewShot}>
        <View style={styles.screenContainer}>
          <View style={styles.logoWrap}>
            <Logo width={150} height={45.5} viewBox={LOGO_ARTWORK_VIEW_BOX} />
          </View>

          <View style={styles.container}>
            <ScrollView>
              <PaymentDetailsSection
                currencyAmount={currencyAmount}
                satAmount={satAmount}
                satFeeAmount={satFeeAmount}
                currencyFeeAmount={currencyFeeAmount}
                usernameTitle={usernameTitle}
                destination={destination}
                createdAt={createdAt}
                paymentType={paymentType}
                noteMessage={noteMessage}
                LL={LL}
              />
            </ScrollView>
          </View>

          {!isTakingScreenshot && (
            <View style={styles.actions}>
              <GaloyPrimaryButton
                onPress={captureAndShare}
                title={LL.common.share()}
                underlayColor="transparent"
              />
              <GaloySecondaryButton
                title={LL.common.close()}
                onPress={handleNavigateHome}
              />
            </View>
          )}
        </View>
      </ViewShot>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  headerContainer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    padding: 16,
    paddingBottom: 6,
  },
  screenContainer: {
    flexGrow: 1,
    marginHorizontal: 20,
  },
  viewShot: {
    flexGrow: 1,
    backgroundColor: colors.backgroundDefault,
  },
  completedText: {
    textAlign: "center",
    marginTop: 20,
    marginHorizontal: 28,
  },
  logoWrap: {
    alignItems: "center",
    paddingBottom: 30,
  },
  container: {
    flex: 1,
  },
  actions: {
    gap: 10,
    marginTop: 10,
    marginBottom: 20,
  },
  receiptCard: {
    gap: 14,
    ...staticSurface(colors),
    borderRadius: radius.default,
    paddingTop: 14,
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  amountHeader: {
    gap: 5,
  },
  amountText: {
    color: colors.textOnBackground,
    textAlign: "center",
  },
  divider: {
    height: 1,
    marginVertical: -0.5,
    backgroundColor: colors.neutral,
  },
  rowTitle: {
    color: colors.textSecondary,
    width: 100,
    marginRight: 5,
  },
  successViewContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
}))

export default SendBitcoinCompletedScreen
