import React, { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, Pressable, View } from "react-native"

import {
  RouteProp,
  useFocusEffect,
  useNavigation,
  useRoute,
} from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { ActionButton } from "@app/components/action-button"
import { AmountInputModal } from "@app/components/amount-input/amount-input-modal"
import { ContextualInfo } from "@app/components/contextual-info"
import { ModalNfc } from "@app/components/modal-nfc"
import { NoteInput } from "@app/components/note-input"
import { QRCarousel } from "@app/components/qr-carousel"
import { ReceiveAmountRow } from "@app/components/receive-amount-row"
import { Screen } from "@app/components/screen"
import { SetLightningAddressModal } from "@app/components/set-lightning-address-modal"
import { TrialAccountLimitsModal } from "@app/components/upgrade-account-modal"
import { WalletCurrency } from "@app/graphql/generated"
import { useNotificationPermission, usePriceConversion } from "@app/hooks"
import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useDollarBalanceGated } from "@app/hooks/use-dollar-balance-restricted"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useIsMounted } from "@app/hooks/use-is-mounted"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { usePaymentRequest as useSelfCustodialPaymentRequest } from "@app/self-custodial/hooks"
import {
  NewOnchainAddressResult,
  type NewOnchainAddressResultType,
  type ReceivePaymentRequestState,
} from "./payment/request-state.types"
import { CARD, toBtcMoneyAmount } from "@app/types/amounts"
import { ActiveWalletStatus } from "@app/types/wallet"
import { testProps } from "@app/utils/testProps"
import { toastShow } from "@app/utils/toast"
import { fonts } from "@app/rne-theme/fonts"

import { RECEIVE_ACTIONS_GAP, RECEIVE_INPUTS_GUTTER } from "./layout"
import { NfcHeaderButton } from "./nfc-header-button"
import { QRView } from "./qr-view"
import { Invoice, InvoiceType, PaymentRequestState } from "./payment/index.types"
import {
  useCardDepositRequest,
  useDisplayPaymentRequest,
  useNfcReceive,
  useOnchainResolver,
  usePaidDismiss,
  usePaymentRequest,
  useReceiveCarousel,
  useReceiveFlow,
} from "./hooks"

const SELF_CUSTODIAL_BLOCKED_STATUSES: ActiveWalletStatus[] = [
  ActiveWalletStatus.Error,
  ActiveWalletStatus.Unavailable,
]

const LoadingView: React.FC = () => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  return (
    <Screen>
      <View style={styles.loadingContainer} testID="receive-loading">
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    </Screen>
  )
}

const ReceiveScreen = () => {
  const { params } = useRoute<RouteProp<RootStackParamList, "receiveBitcoin">>()
  const isCardDeposit = params?.destination === CARD

  if (isCardDeposit) return <CardDepositReceive />
  return <WalletReceive />
}

/** Receive into the Card Balance, which only a custodial account holds. */
const CardDepositReceive = () => {
  const requestState = useCardDepositRequest()

  if (!requestState) return <LoadingView />

  return (
    <ReceiveScreenContent
      requestState={requestState}
      isSelfCustodial={false}
      selfCustodialRequest={undefined}
    />
  )
}

const WalletReceive = () => {
  const { isSelfCustodial, status } = useActiveWallet()
  const { convertMoneyAmount } = usePriceConversion()
  const custodialRequest = usePaymentRequest()
  const selfCustodialRequest = useSelfCustodialPaymentRequest()

  if (isSelfCustodial && SELF_CUSTODIAL_BLOCKED_STATUSES.includes(status)) {
    return null
  }

  /**
   * Loader while price conversion bootstraps after an account switch. It is never a
   * permanent state: once every price source has settled empty, the converter falls
   * back to sats rather than staying undefined, which is what used to leave this
   * screen spinning on a healthy wallet whose currency nothing could price.
   */
  if (!convertMoneyAmount) {
    return <LoadingView />
  }

  const requestState = isSelfCustodial ? selfCustodialRequest : custodialRequest
  if (!requestState) return null

  return (
    <ReceiveScreenContent
      requestState={requestState}
      isSelfCustodial={isSelfCustodial}
      selfCustodialRequest={isSelfCustodial ? selfCustodialRequest : undefined}
    />
  )
}

type ReceiveScreenContentProps = {
  requestState: ReceivePaymentRequestState
  isSelfCustodial: boolean
  selfCustodialRequest: ReceivePaymentRequestState | null | undefined
}

const ReceiveScreenContent: React.FC<ReceiveScreenContentProps> = ({
  requestState,
  isSelfCustodial,
  selfCustodialRequest,
}) => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  useNotificationPermission()

  const isDollarBalanceGated = useDollarBalanceGated()

  const [isTrialModalVisible, setIsTrialModalVisible] = useState(false)
  const openTrialModal = useCallback(() => setIsTrialModalVisible(true), [])
  const closeTrialModal = useCallback(() => setIsTrialModalVisible(false), [])
  const reopenUpgradeModal = useRef(false)
  const markReopenUpgradeModal = useCallback(() => {
    reopenUpgradeModal.current = true
  }, [])

  const [isLightningModalVisible, setIsLightningModalVisible] = useState(false)
  const toggleLightningModal = useCallback(
    () => setIsLightningModalVisible((prev) => !prev),
    [],
  )

  const carousel = useReceiveCarousel(requestState, openTrialModal)

  const { destination, requestOnchainAddress } = requestState
  const isCardDeposit = destination !== undefined
  const isOnchainFromRequest = isSelfCustodial || isCardDeposit
  const onchain = useOnchainResolver(
    isOnchainFromRequest,
    requestState,
    carousel.onchainWalletCurrency,
  )

  useEffect(() => {
    if (carousel.isOnChainPage) requestOnchainAddress?.()
  }, [carousel.isOnChainPage, requestOnchainAddress])

  const [isGeneratingAddress, setIsGeneratingAddress] = useState(false)
  // A second tap can land before the disabled state renders; each one would burn an address.
  const { run: runNewAddressOnce } = useInFlightGuard()
  const isMounted = useIsMounted()
  const { generateNewAddress } = onchain
  const handleNewAddress = useCallback(
    () =>
      runNewAddressOnce(async () => {
        setIsGeneratingAddress(true)
        const result = await generateNewAddress()
        setIsGeneratingAddress(false)
        // The page the tap was for is gone; any toast would describe another wallet.
        if (result === NewOnchainAddressResult.Superseded) return
        // So is the screen: the request still finishes and is recorded, but a toast now would
        // land on whatever the user moved on to, describing an address it does not show.
        if (!isMounted()) return
        const created = result === NewOnchainAddressResult.Created
        const toastMessages: Record<
          Exclude<NewOnchainAddressResultType, typeof NewOnchainAddressResult.Superseded>,
          string
        > = {
          [NewOnchainAddressResult.Created]: LL.ReceiveScreen.newAddressGenerated(),
          [NewOnchainAddressResult.Failed]: LL.ReceiveScreen.newAddressFailed(),
          [NewOnchainAddressResult.RateLimited]: LL.ReceiveScreen.newAddressRateLimited(),
        }
        toastShow({
          message: toastMessages[result],
          LL,
          type: created ? "success" : "error",
        })
      }),
    [runNewAddressOnce, isMounted, generateNewAddress, LL],
  )

  const {
    handleSetAmount,
    handleMemoBlur,
    handleToggleWallet,
    handleCopy,
    handleShare,
    receiveViaNFC,
  } = useReceiveFlow(requestState, {
    isOnChainPage: carousel.isOnChainPage,
    onchainWalletCurrency: carousel.onchainWalletCurrency,
    syncOnchainWallet: carousel.syncOnchainWallet,
    onchainAddress: onchain.address,
  })

  const { displayPaymentRequest, showActions } = useDisplayPaymentRequest(
    requestState,
    carousel.isOnChainPage,
    onchain.address,
  )
  /** A card deposit offers its invoice only while it waits for a payment: not before an
   *  amount is set, nor once it ran out, failed or a payment reached either deposit. */
  const isLightningEmpty = isCardDeposit && !requestState.info?.data
  const hasNothingToShare = carousel.isOnChainPage ? !onchain.address : isLightningEmpty
  /** The text names only what Copy hands out: an invoice the request no longer offers
   *  isn't left on screen to be paid. */
  const shownPaymentRequest = hasNothingToShare ? "" : displayPaymentRequest

  const {
    displayReceiveNfc,
    setDisplayReceiveNfc,
    isNfcAmountModalOpen,
    closeNfcAmountModal,
    handleNfcAmountSet,
    showNfcButton,
    onNfcPress,
  } = useNfcReceive({
    requestType: requestState.type,
    requestState: requestState.state,
    hasSettlementAmount: Boolean(requestState.settlementAmount),
    handleSetAmount,
    isOnChainPage: carousel.isOnChainPage,
  })

  const titleByInvoiceType: Record<InvoiceType, string> = {
    [Invoice.OnChain]: LL.ReceiveScreen.bitcoinOnchain(),
    [Invoice.Lightning]: LL.ReceiveScreen.lightningInvoice(),
    [Invoice.PayCode]: LL.ReceiveScreen.lightningAddress(),
  }
  const activeInvoiceType = carousel.isOnChainPage
    ? Invoice.OnChain
    : requestState.type ?? Invoice.Lightning
  const dynamicTitle = titleByInvoiceType[activeInvoiceType]

  useEffect(() => {
    navigation.setOptions({ title: dynamicTitle })
  }, [navigation, dynamicTitle])

  useFocusEffect(
    useCallback(() => {
      if (reopenUpgradeModal.current) {
        openTrialModal()
        reopenUpgradeModal.current = false
      }
    }, [openTrialModal]),
  )

  /** A card deposit waits for blink-card's credit, not for a conversion. */
  const isConversion = !isCardDeposit
  const { completed, converting } = usePaidDismiss(requestState.state, { isConversion })
  /** The on-chain page follows its own deposit when the request keeps one apart, as the
   *  Card Balance's does. */
  const { onchainState } = requestState
  const isOnchainStateApart = onchainState !== undefined
  const isOnchainPaid = isOnchainStateApart
    ? onchainState === PaymentRequestState.Paid
    : completed
  const isOnchainConverting = isOnchainStateApart
    ? onchainState === PaymentRequestState.Converting
    : converting
  /** Only a deposit kept apart expires: a wallet's address doesn't. */
  const isOnchainExpired = onchainState === PaymentRequestState.Expired

  const onchainAmountRowCurrency = isSelfCustodial
    ? WalletCurrency.Btc
    : carousel.onchainWalletCurrency

  const amountRowCurrency = carousel.isOnChainPage
    ? onchainAmountRowCurrency
    : requestState.receivingWalletDescriptor.currency

  /** A card deposit asks for the sats it counted when its amount was set, so the row
   *  shows those rather than counting them again at the current price. */
  const { settlementAmount } = requestState
  const requestedSats =
    isCardDeposit && settlementAmount
      ? toBtcMoneyAmount(settlementAmount.amount)
      : undefined

  // Switching wallets mid-create would put the old wallet's new address on the new wallet's
  // page. Off that page the create finishes quietly and its result is dropped.
  const canToggleWallet =
    !isCardDeposit &&
    !(isGeneratingAddress && carousel.isOnChainPage) &&
    (isSelfCustodial
      ? !carousel.isOnChainPage && !selfCustodialRequest?.isAssetToggleDisabled
      : !isDollarBalanceGated)

  /** blink-card keeps one on-chain address for the card while it waits for a
   *  payment, so there is no other address to ask for. */
  const canRequestNewAddress = carousel.isOnChainPage && !isCardDeposit
  const isLightningFailed = requestState.state === PaymentRequestState.Error
  const lightningError = isLightningFailed
    ? requestState.errorMessage ?? LL.ReceiveScreen.error()
    : ""
  const isOnchainFailed = onchain.failed && !isGeneratingAddress
  const onchainError = isOnchainFailed
    ? requestState.onchainErrorMessage ?? LL.ReceiveScreen.onchainAddressLoadFailed()
    : ""

  return (
    <Screen
      preset="scroll"
      keyboardOffset="navigationHeader"
      keyboardShouldPersistTaps="handled"
      style={styles.screenStyle}
      {...testProps("receive-screen")}
    >
      <QRCarousel
        ref={carousel.ref}
        page0={
          <QRView
            type={requestState.info?.data?.invoiceType || requestState.type}
            getFullUri={requestState.info?.data?.getFullUriFn}
            loading={requestState.state === PaymentRequestState.Loading}
            completed={completed}
            converting={converting}
            convertingMessage={requestState.convertingMessage}
            prompt={requestState.amountPrompt}
            err={lightningError}
            retry={requestState.retryInvoice}
            expired={requestState.state === PaymentRequestState.Expired}
            regenerateInvoiceFn={requestState.regenerateInvoice}
            copyToClipboard={handleCopy}
            isPayCode={requestState.type === Invoice.PayCode}
            canUsePayCode={requestState.canUsePaycode}
            toggleIsSetLightningAddressModalVisible={toggleLightningModal}
          />
        }
        page1={
          <QRView
            type={Invoice.OnChain}
            getFullUri={onchain.getFullUriFn}
            // The address on screen keeps working while New makes another, so it stays.
            loading={onchain.loading || (isGeneratingAddress && !onchain.address)}
            completed={isOnchainPaid}
            converting={isOnchainConverting}
            convertingMessage={requestState.convertingMessage}
            prompt={requestState.amountPrompt}
            err={onchainError}
            retry={requestState.retryOnchainAddress}
            expired={isOnchainExpired}
            regenerateInvoiceFn={requestState.retryOnchainAddress}
            copyToClipboard={handleCopy}
            isPayCode={false}
            canUsePayCode={false}
            toggleIsSetLightningAddressModalVisible={toggleLightningModal}
          />
        }
        onSnap={carousel.handleSnap}
      />

      <Pressable
        style={styles.paymentIdentifier}
        onPress={handleCopy}
        disabled={hasNothingToShare}
        accessibilityRole="button"
        accessibilityHint={
          carousel.isOnChainPage
            ? LL.ReceiveScreen.copyClipboardBitcoin()
            : LL.ReceiveScreen.copyClipboard()
        }
      >
        {carousel.isOnChainPage || requestState.type === Invoice.Lightning ? (
          <Text
            {...testProps("readable-payment-request")}
            style={styles.paymentIdentifierText}
          >
            {shownPaymentRequest}
          </Text>
        ) : (
          <Text
            {...testProps("readable-payment-request")}
            style={styles.paymentIdentifierText}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {shownPaymentRequest}
          </Text>
        )}
      </Pressable>

      <View style={styles.inputsContainer}>
        <ReceiveAmountRow
          unitOfAccountAmount={requestState.unitOfAccountAmount}
          requestedSats={requestedSats}
          walletCurrency={amountRowCurrency}
          destination={destination}
          convertMoneyAmount={requestState.convertMoneyAmount}
          setAmount={handleSetAmount}
          canSetAmount={requestState.canSetAmount}
          onToggleWallet={handleToggleWallet}
          canToggleWallet={canToggleWallet}
          disabled={
            !isSelfCustodial &&
            carousel.isOnChainPage &&
            carousel.onchainWalletCurrency === WalletCurrency.Usd
          }
        />

        <NoteInput
          onBlur={handleMemoBlur}
          onChangeText={requestState.setMemoChangeText}
          value={requestState.memoChangeText || ""}
          editable={requestState.canSetMemo}
          big={false}
          iconSize={16}
          fontSize={14}
        />

        {showActions && (
          <View style={styles.actionsRow}>
            <ActionButton
              label={LL.ReceiveScreen.copyInvoice()}
              icon="copy-paste"
              onPress={handleCopy}
              disabled={hasNothingToShare}
              accessibilityHint={
                carousel.isOnChainPage
                  ? LL.ReceiveScreen.copyClipboardBitcoin()
                  : LL.ReceiveScreen.copyClipboard()
              }
            />
            <ActionButton
              label={LL.ReceiveScreen.shareInvoice()}
              icon="share"
              onPress={handleShare}
              disabled={hasNothingToShare}
              accessibilityHint={
                carousel.isOnChainPage
                  ? LL.common.shareBitcoin()
                  : LL.common.shareLightning()
              }
            />
            {canRequestNewAddress && (
              <ActionButton
                label={LL.ReceiveScreen.newAddress()}
                icon="refresh"
                onPress={handleNewAddress}
                loading={isGeneratingAddress}
                disabled={onchain.loading}
                accessibilityHint={LL.ReceiveScreen.newAddressHint()}
              />
            )}
          </View>
        )}

        <ContextualInfo
          type={carousel.isOnChainPage ? Invoice.OnChain : requestState.type}
          expirationTime={requestState.expirationTime ?? 0}
          setExpirationTime={requestState.setExpirationTime}
          walletCurrency={requestState.receivingWalletDescriptor.currency}
          canSetExpirationTime={requestState.canSetExpirationTime}
          feesInformation={requestState.feesInformation}
          shouldShowAutoConvertMinWarning={
            !carousel.isOnChainPage &&
            selfCustodialRequest?.shouldShowAutoConvertMinWarning
          }
          autoConvertMinSats={selfCustodialRequest?.autoConvertMinSats}
          autoConvertMinFiat={selfCustodialRequest?.autoConvertMinFiat}
        />
      </View>

      <SetLightningAddressModal
        isVisible={isLightningModalVisible}
        toggleModal={toggleLightningModal}
      />

      <ModalNfc
        isActive={displayReceiveNfc}
        setIsActive={setDisplayReceiveNfc}
        settlementAmount={requestState.settlementAmount}
        receiveViaNFC={receiveViaNFC}
      />

      <AmountInputModal
        moneyAmount={requestState.unitOfAccountAmount}
        walletCurrency={requestState.receivingWalletDescriptor.currency}
        convertMoneyAmount={requestState.convertMoneyAmount}
        onSetAmount={handleNfcAmountSet}
        isOpen={isNfcAmountModalOpen}
        close={closeNfcAmountModal}
      />

      <NfcHeaderButton visible={showNfcButton} onPress={onNfcPress} />

      <TrialAccountLimitsModal
        isVisible={isTrialModalVisible}
        closeModal={closeTrialModal}
        beforeSubmit={markReopenUpgradeModal}
      />
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  screenStyle: {
    paddingVertical: 12,
    flexGrow: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  paymentIdentifier: {
    alignItems: "center",
    marginTop: 10,
    paddingHorizontal: 20,
  },
  paymentIdentifierText: {
    color: colors.textOnBackground,
    fontSize: 16,
    fontFamily: fonts.regular,
    lineHeight: 22,
    textAlign: "center",
  },
  actionsRow: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "flex-start",
    columnGap: RECEIVE_ACTIONS_GAP,
  },
  inputsContainer: {
    marginTop: 14,
    paddingHorizontal: RECEIVE_INPUTS_GUTTER,
    rowGap: 14,
  },
}))

export default ReceiveScreen
