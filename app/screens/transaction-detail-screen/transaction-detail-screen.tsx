import * as React from "react"
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { ScrollView } from "react-native-gesture-handler"
import { type ViewShotRef } from "react-native-view-shot"
import { useFragment } from "@apollo/client"
import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { GaloyIconButton } from "@app/components/atomic/galoy-icon-button"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloyInfo } from "@app/components/atomic/galoy-info"
import { IconTextButton } from "@app/components/icon-text-button"
import { HiddenBalancePlaceholder } from "@app/components/hidden-balance-placeholder/hidden-balance-placeholder"
import { NoteInput } from "@app/components/note-input"
import { TransactionDate } from "@app/components/transaction-date"
import { useDescriptionDisplay } from "@app/components/transaction-item"
import { DeepPartialObject } from "@app/components/transaction-item/index.types"
import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useResolveTransactionAccount } from "@app/hooks/use-resolve-transaction-account"
import {
  SettlementVia,
  TransactionFragment,
  TransactionFragmentDoc,
  useTransactionListForDefaultAccountLazyQuery,
  useHomeAuthedQuery,
  WalletCurrency,
} from "@app/graphql/generated"
import { useHideAmount } from "@app/graphql/hide-amount-context"
import { useAppConfig, useClipboard, useTransactionSeenState } from "@app/hooks"
import { useScreenshot } from "@app/hooks/use-screenshot"
import { useTransactionLabel } from "@app/hooks/use-transaction-label"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { useSelfCustodialTransactionFragments } from "@app/self-custodial/hooks/use-self-custodial-transaction-fragments"
import { useSelfCustodialWallet } from "@app/self-custodial/providers/wallet"
import { TransactionLabelNoticeModal } from "@app/self-custodial/components/transaction-label-notice-modal"
import { toWalletAmount } from "@app/types/amounts"
import { NO_TRANSACTIONS, PaymentType } from "@app/types/transaction"
import { TRANSACTION_LABEL_MAX_LENGTH } from "@app/types/transaction-label"
import { RouteProp, useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"
import { PaymentType as ReceiptPaymentType } from "@blinkbitcoin/blink-client"

import { Screen } from "@app/components/screen"
import { radius } from "@app/rne-theme/radius"
import { staticSurface } from "@app/rne-theme/surfaces"
import { cappedFontScale } from "@app/rne-theme/text-scaling"
import type { RootStackParamList } from "../../navigation/stack-param-lists"
import { ellipsizeMiddle } from "@app/utils/helper"
import { testProps } from "@app/utils/testProps"
import { formatTimeToMempool, timeToMempool } from "./format-time"
import { middleCutToFit } from "./middle-cut"
import { TransactionReceipt } from "./transaction-receipt"

type RowProps = {
  label: string
  value?: string | null | JSX.Element
  /** Tapping anywhere on the row copies its value. */
  onCopy?: () => void
  /**
   * Hashes, invoices, IDs and addresses: a size down, on one line with the middle cut,
   * and the copy icon after it. The copy still holds the whole value.
   */
  technical?: boolean
}

/** The `p4` size technical values are set in */
const TECHNICAL_FONT_SIZE = 12

/** A label/value line in a details card. */
const Row = ({ label, value, onCopy, technical }: RowProps) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const [valueWidth, setValueWidth] = React.useState(0)
  const shownValue =
    technical && typeof value === "string"
      ? middleCutToFit({
          value,
          width: valueWidth,
          fontSize: TECHNICAL_FONT_SIZE * cappedFontScale(),
        })
      : value

  return (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        technical && styles.rowTechnical,
        pressed && styles.rowPressed,
      ]}
      disabled={!onCopy}
      onPress={onCopy}
      accessibilityRole={onCopy ? "button" : undefined}
      testID={label}
    >
      <Text type="p3" color={colors.textSecondary} style={styles.rowLabel}>
        {label}
      </Text>
      <Text
        type={technical ? "p4" : "p3"}
        bold
        style={styles.rowValue}
        numberOfLines={technical ? 1 : undefined}
        ellipsizeMode={technical ? "middle" : undefined}
        onLayout={
          technical ? (event) => setValueWidth(event.nativeEvent.layout.width) : undefined
        }
      >
        {shownValue}
      </Text>
      {technical ? <GaloyIcon name="copy-paste" size={14} color={colors.accent} /> : null}
    </Pressable>
  )
}

export const typeDisplay = (
  instance?: SettlementVia | DeepPartialObject<SettlementVia>,
  selfCustodialPaymentType?: PaymentType,
) => {
  if (selfCustodialPaymentType === PaymentType.Spark) return "Spark"

  if (!instance || !instance.__typename) {
    return "Unknown"
  }

  switch (instance.__typename) {
    case "SettlementViaOnChain":
      return "OnChain"
    case "SettlementViaLn":
      return "Lightning"
    case "SettlementViaIntraLedger":
      return "IntraLedger"
    default:
      return "Unknown"
  }
}

type Props = {
  route: RouteProp<RootStackParamList, "transactionDetail">
}

const LIGHTNING_DECODER_URL = "https://dev.blink.sv/decode?invoice="
const EMPTY_VALUE = "-"

export const TransactionDetailScreen: React.FC<Props> = ({ route }) => {
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const insets = useSafeAreaInsets()

  const viewRef = React.useRef<ViewShotRef>(null)
  const { isTakingScreenshot, captureAndShare } = useScreenshot(viewRef)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)

  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { hideAmount, toggleHideAmount } = useHideAmount()
  const { formatMoneyAmount } = useDisplayCurrency()
  const {
    appConfig: { galoyInstance },
  } = useAppConfig()
  const { txid } = route.params
  // Saved on this device for self-custodial; custodial keeps it only while the screen is open
  const {
    label: customLabel,
    setLabel: setCustomLabel,
    save: saveLabel,
    onFocus: onLabelFocus,
    isNoticeVisible: isLabelNoticeVisible,
    dismissNotice: dismissLabelNotice,
  } = useTransactionLabel(txid)

  const { data: homeData } = useHomeAuthedQuery({ fetchPolicy: "cache-only" })

  // Back steps back one screen; Close leaves the whole stack for Home
  const closeToHome = () => navigation.popToTop()

  const viewInLightningDecoder = (invoice: string): Promise<Linking> =>
    Linking.openURL(LIGHTNING_DECODER_URL + invoice)

  const { data: tx } = useFragment<TransactionFragment>({
    fragment: TransactionFragmentDoc,
    fragmentName: "Transaction",
    from: {
      __typename: "Transaction",
      id: txid,
    },
  })

  const [refetch] = useTransactionListForDefaultAccountLazyQuery({
    fetchPolicy: "network-only",
  })
  const [timer, setTimer] = React.useState<number>(0)

  const { LL, locale } = useI18nContext()
  const { isSelfCustodial } = useActiveWallet()
  const { allTransactions: selfCustodialAllTransactions } = useSelfCustodialWallet()
  const { copyToClipboard } = useClipboard()
  const { formatCurrency } = useDisplayCurrency()

  /** The same list home reads, so both screens resolve the same newest transaction and
   *  therefore agree on the seen-state id they write and compare. */
  const selfCustodialTransactions = React.useMemo(
    () => (isSelfCustodial ? selfCustodialAllTransactions : NO_TRANSACTIONS),
    [isSelfCustodial, selfCustodialAllTransactions],
  )

  const selfCustodialPaymentType = React.useMemo(
    () =>
      selfCustodialTransactions.find((transaction) => transaction.id === txid)
        ?.paymentType,
    [selfCustodialTransactions, txid],
  )

  const selfCustodialFragments = useSelfCustodialTransactionFragments(
    selfCustodialTransactions,
  )

  const hasTxData = Boolean(tx) && Object.keys(tx).length > 0
  const { status: resolveStatus, retry: retryResolve } = useResolveTransactionAccount({
    txid,
    hasTx: hasTxData || Boolean(selfCustodialPaymentType),
    recipientUserId: route.params.recipientUserId,
  })

  const description = useDescriptionDisplay({
    tx,
    bankName: galoyInstance.name,
  })

  const onChainTxBroadcasted =
    tx.settlementVia?.__typename === "SettlementViaOnChain" &&
    tx.settlementVia.transactionHash !== null

  const onChainTxNotBroadcasted =
    tx.settlementVia?.__typename === "SettlementViaOnChain" &&
    tx.settlementVia.transactionHash === null

  const arrivalInMempoolEstimatedAt =
    onChainTxNotBroadcasted &&
    tx.settlementVia?.__typename === "SettlementViaOnChain" &&
    tx.settlementVia.arrivalInMempoolEstimatedAt

  const timeDiff =
    typeof arrivalInMempoolEstimatedAt === "number"
      ? timeToMempool(arrivalInMempoolEstimatedAt)
      : NaN

  const countdown =
    typeof arrivalInMempoolEstimatedAt === "number"
      ? formatTimeToMempool(timeDiff, LL, locale)
      : ""

  /**
   * Empty for custodial, which leaves the seen state reading the cached home query;
   * self-custodial has no such cache and must be handed its own transactions, or the
   * screen could never tell that the one being read is the newest and mark it seen.
   */
  const { latestBtcTxId, latestUsdTxId, markTxSeen } = useTransactionSeenState({
    accountId: homeData?.me?.defaultAccount?.id || "",
    isSelfCustodial,
    transactions: selfCustodialFragments,
  })

  React.useEffect(() => {
    let intervalId: NodeJS.Timeout

    const onChainTxNotBroadcasted =
      tx?.settlementVia?.__typename === "SettlementViaOnChain" &&
      tx?.settlementVia?.transactionHash === null

    if (onChainTxNotBroadcasted) {
      intervalId = setInterval(() => {
        if (timer % 30 === 0) {
          refetch()
        } else if (timeDiff <= 0 || Number.isNaN(timeDiff)) {
          refetch()
        }

        setTimer((timer) => timer + 1)
      }, 1000)
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId)
      }
    }
  }, [tx, refetch, timer, timeDiff])

  React.useEffect(() => {
    if (!txid || !tx.settlementCurrency) return
    const latestId =
      tx.settlementCurrency === WalletCurrency.Btc ? latestBtcTxId : latestUsdTxId

    if (latestId && latestId === txid) {
      markTxSeen(tx.settlementCurrency)
    }
  }, [txid, tx.settlementCurrency, latestBtcTxId, latestUsdTxId, markTxSeen])

  if (!hasTxData) {
    // Missing from the active account's cache — the resolver may be probing the
    // other saved profiles for it (multi-account payment notifications, #3826).
    const resolving =
      resolveStatus === "idle" ||
      resolveStatus === "resolving" ||
      resolveStatus === "switching"
    return (
      <Screen unsafe preset="fixed">
        <View style={[styles.outerContainer, { paddingBottom: insets.bottom }]}>
          <View style={[styles.amountDetailsContainer, { paddingTop: insets.top }]}>
            <View accessible={false} style={styles.closeIconContainer}>
              <Pressable
                {...testProps("transaction-detail-back")}
                style={styles.backButton}
                onPress={navigation.goBack}
                accessibilityRole="button"
                accessibilityLabel={LL.common.back()}
              >
                <GaloyIcon
                  name="arrow-left"
                  size={24}
                  weight="bold"
                  color={colors.textOnBackground}
                />
              </Pressable>
              <GaloyIconButton
                name="close"
                onPress={closeToHome}
                iconOnly={true}
                size={"large"}
              />
            </View>
          </View>
          <View style={styles.resolveContainer}>
            {resolving ? (
              <>
                <ActivityIndicator size="large" />
                <Text type="p1" style={styles.resolveText}>
                  {LL.TransactionDetailScreen.findingAccount()}
                </Text>
              </>
            ) : resolveStatus === "notFound" ? (
              <Text type="p1" style={styles.resolveText}>
                {LL.TransactionDetailScreen.txNotFoundInAccounts()}
              </Text>
            ) : (
              <>
                <Text type="p1" style={styles.resolveText}>
                  {LL.TransactionDetailScreen.txLoadFailed()}
                </Text>
                <GaloyPrimaryButton title={LL.common.tryAgain()} onPress={retryResolve} />
              </>
            )}
          </View>
        </View>
      </Screen>
    )
  }

  const {
    id,
    settlementCurrency,
    settlementAmount,
    settlementDisplayFee,
    settlementDisplayAmount,
    settlementDisplayCurrency,
    settlementFee,

    settlementVia,
    initiationVia,
    createdAt,
    status,
  } = tx

  if (
    !settlementCurrency ||
    settlementAmount === undefined ||
    settlementDisplayFee === undefined ||
    settlementDisplayAmount === undefined ||
    !settlementDisplayCurrency ||
    settlementFee === undefined ||
    !settlementVia ||
    !createdAt ||
    !status
  ) {
    return <Text>missing values to render the screen</Text>
  }

  const isReceive = tx.direction === "RECEIVE"

  const displayAmount = formatCurrency({
    amountInMajorUnits: Math.abs(Number(settlementDisplayAmount)),
    currency: settlementDisplayCurrency,
    withSign: false,
  })

  // What moved in the wallet's own currency
  const walletAmount = formatMoneyAmount({
    moneyAmount: toWalletAmount({
      amount: Math.abs(settlementAmount),
      currency: settlementCurrency,
    }),
  })
  // The hero's second line, only when the wallet currency isn't the display currency
  const secondaryAmount =
    settlementDisplayCurrency === settlementCurrency ? undefined : walletAmount

  // The hero signs what left the wallet on both lines; the shared receipt stays unsigned
  const sign = isReceive ? "" : "-"
  const heroAmount = sign + displayAmount
  const heroSecondaryAmount = secondaryAmount ? sign + secondaryAmount : undefined

  const formattedPrimaryFeeAmount = formatCurrency({
    amountInMajorUnits: settlementDisplayFee,
    currency: settlementDisplayCurrency,
  })

  const formattedSettlementFee = formatMoneyAmount({
    moneyAmount: toWalletAmount({
      amount: settlementFee,
      currency: settlementCurrency,
    }),
  })

  // only show a secondary amount if it is in a different currency than the primary amount
  const formattedSecondaryFeeAmount =
    tx.settlementDisplayCurrency === tx.settlementCurrency
      ? undefined
      : formattedSettlementFee

  const formattedFeeText =
    formattedPrimaryFeeAmount +
    (formattedSecondaryFeeAmount ? ` (${formattedSecondaryFeeAmount})` : ``)

  // Sends always show their fee; a receive only when it was charged one (on-chain deposits).
  // The Network fee / Blink fee split under Send fee needs the backend to return both.
  const feeLabel = isReceive
    ? LL.TransactionDetailScreen.depositFee()
    : LL.TransactionDetailScreen.sendFee()
  const showFee = !isReceive || settlementFee !== 0
  // On-chain payments carry no message from the other side, only the note to self
  const showMessage = settlementVia.__typename !== "SettlementViaOnChain"

  const handleCopyToClipboard = ({
    content,
    type,
  }: {
    content: string
    type: string
  }) => {
    copyToClipboard({
      content,
      message: LL.common.hasBeenCopiedToClipboard({ type }),
    })
  }

  const copyRow = (type: string, content: string) => () =>
    handleCopyToClipboard({ content, type })

  let spendOrReceiveText = ""
  if (isReceive) {
    spendOrReceiveText = LL.TransactionDetailScreen.received()
  } else if (onChainTxNotBroadcasted) {
    spendOrReceiveText = LL.TransactionDetailScreen.sending()
  } else {
    spendOrReceiveText = LL.TransactionDetailScreen.sent()
  }

  const onChainHash =
    onChainTxBroadcasted && "transactionHash" in settlementVia
      ? settlementVia.transactionHash ?? ""
      : ""
  const lnPaymentHash =
    initiationVia?.__typename === "InitiationViaLn" ? initiationVia.paymentHash : ""
  const isSpark = selfCustodialPaymentType === PaymentType.Spark
  // A self-custodial Spark or on-chain payment is a Spark transfer, named by its id. An
  // on-chain one without a Bitcoin txid repeats that id as its hash, and a Spark conversion
  // leg as its payment hash; either is shown only once.
  const sparkTransferId = isSelfCustodial && (isSpark || onChainHash) && id ? id : ""
  const transactionHash = onChainHash === sparkTransferId ? "" : onChainHash
  const paymentHash = lnPaymentHash === sparkTransferId ? "" : lnPaymentHash
  const paymentRequest =
    initiationVia?.__typename === "InitiationViaLn" ? initiationVia.paymentRequest : ""
  const preImage =
    (settlementVia?.__typename === "SettlementViaLn" ||
      settlementVia?.__typename === "SettlementViaIntraLedger") &&
    settlementVia.preImage
      ? settlementVia.preImage
      : ""
  const counterParty =
    settlementVia?.__typename === "SettlementViaIntraLedger"
      ? settlementVia.counterPartyUsername || galoyInstance.name
      : ""
  const internalId = id && !isSelfCustodial ? id : ""
  // Self-custodial payments carry no address: the wallet keeps only the txid
  const onChainAddress =
    initiationVia?.__typename === "InitiationViaOnChain" ? initiationVia.address : ""
  const typeText = typeDisplay(settlementVia, selfCustodialPaymentType)

  // The shared receipt is the send receipt, filled from this transaction
  const ellipsize = (value: string) =>
    ellipsizeMiddle(value, { maxLength: 50, maxResultLeft: 13, maxResultRight: 8 })
  // A receive's address or invoice is the user's own, so only a send's names the other side
  const sentTo = isReceive
    ? ""
    : initiationVia?.__typename === "InitiationViaOnChain"
      ? initiationVia.address
      : initiationVia?.__typename === "InitiationViaLn"
        ? initiationVia.paymentRequest
        : ""
  const otherParty = sentTo ? ellipsize(sentTo) : counterParty
  const receiptPaymentType =
    selfCustodialPaymentType === PaymentType.Spark
      ? PaymentType.Spark
      : settlementVia?.__typename === "SettlementViaOnChain"
        ? ReceiptPaymentType.Onchain
        : settlementVia?.__typename === "SettlementViaIntraLedger"
          ? ReceiptPaymentType.Intraledger
          : ReceiptPaymentType.Lightning

  const hasAdvanced = Boolean(
    onChainAddress ||
      transactionHash ||
      sparkTransferId ||
      paymentHash ||
      preImage ||
      paymentRequest ||
      internalId,
  )

  // The Bitcoin transaction first; a Spark transfer only when there is none
  const explorerUrl = transactionHash
    ? galoyInstance.blockExplorer + transactionHash
    : sparkTransferId
      ? galoyInstance.sparkExplorer + sparkTransferId
      : ""

  return (
    <Screen unsafe preset="fixed">
      <View style={[styles.outerContainer, { paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.section}>
            <View style={styles.hero}>
              <View style={styles.heroIcon}>
                <GaloyIcon
                  name={isReceive ? "receive" : "send"}
                  size={32}
                  color={colors.accent}
                />
              </View>
              <View style={styles.heroText}>
                {/* Pinned to one line: leaving it unbounded lets Android re-break
                    it after the first word on a re-layout, and since the container
                    height is already fixed by the first measure pass the wrapped
                    word lands outside it and is clipped — "You sent" silently
                    renders as "You". Shrink rather than ellipsize when the line
                    genuinely doesn't fit, so a long locale stays whole under
                    accessibility font scaling instead of losing its tail. */}
                <Text
                  type="p3"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={styles.centered}
                  testID="transaction-heading"
                >
                  {spendOrReceiveText}
                </Text>
                {/* Hiding keeps both amount lines laid out but invisible, with the
                    placeholder drawn over them, so the hero is the same height either
                    way at any font size and nothing below it moves. */}
                <Pressable
                  hitSlop={10}
                  onPress={toggleHideAmount}
                  style={styles.amounts}
                  accessibilityRole="button"
                >
                  <View
                    style={[styles.amounts, hideAmount && styles.invisible]}
                    importantForAccessibility={
                      hideAmount ? "no-hide-descendants" : "auto"
                    }
                    accessibilityElementsHidden={hideAmount}
                  >
                    <Text type="h1" bold style={styles.centered}>
                      {heroAmount}
                    </Text>
                    {heroSecondaryAmount ? (
                      <Text type="p3" style={styles.centered}>
                        {heroSecondaryAmount}
                      </Text>
                    ) : null}
                  </View>
                  {hideAmount && (
                    <View style={styles.hiddenOverlay}>
                      <HiddenBalancePlaceholder size="small" />
                    </View>
                  )}
                </Pressable>
              </View>
            </View>

            {onChainTxNotBroadcasted && (
              <GaloyInfo backgroundColor={staticSurface(colors).backgroundColor}>
                {LL.TransactionDetailScreen.txNotBroadcast({ countdown })}
              </GaloyInfo>
            )}

            <View style={styles.card}>
              <Row
                label={
                  isReceive
                    ? LL.TransactionDetailScreen.receivedTo()
                    : LL.TransactionDetailScreen.sentFrom()
                }
                value={
                  settlementCurrency === WalletCurrency.Btc
                    ? LL.common.btcAccount()
                    : LL.common.usdAccount()
                }
              />
              <Row label={LL.common.type()} value={typeText} />
              <Row
                label={LL.TransactionDetailScreen.time()}
                value={
                  <TransactionDate
                    createdAt={createdAt}
                    status={status}
                    includeTime={true}
                  />
                }
              />
              {showFee && <Row label={feeLabel} value={formattedFeeText} />}
              {counterParty ? (
                <Row
                  label={
                    isReceive
                      ? LL.TransactionDetailScreen.sender()
                      : LL.TransactionDetailScreen.recipient()
                  }
                  value={counterParty}
                  onCopy={copyRow(
                    isReceive
                      ? LL.TransactionDetailScreen.sender()
                      : LL.TransactionDetailScreen.recipient(),
                    counterParty,
                  )}
                />
              ) : null}
              {/* Off chain it is always shown; a payment without one reads "-" and
                  copies nothing */}
              {showMessage ? (
                <Row
                  label={LL.TransactionDetailScreen.message()}
                  value={description || EMPTY_VALUE}
                  onCopy={
                    description
                      ? copyRow(LL.TransactionDetailScreen.message(), description)
                      : undefined
                  }
                />
              ) : null}
            </View>

            <NoteInput
              value={customLabel}
              onChangeText={(text) => {
                setCustomLabel(text)
                // The clear icon empties the field without a blur
                if (!text) saveLabel()
              }}
              onBlur={saveLabel}
              onFocus={onLabelFocus}
              editable
              big={false}
              fontSize={14}
              icon="pencil"
              iconSize={16}
              clearable
              limitBorder
              placeholder={LL.TransactionDetailScreen.addNoteToSelf()}
              placeholderTextColor={colors.textMuted}
              maxLength={TRANSACTION_LABEL_MAX_LENGTH}
              style={styles.labelField}
            />
          </View>

          {hasAdvanced && (
            <Pressable
              style={styles.advancedToggle}
              onPress={() => setAdvancedOpen((open) => !open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: advancedOpen }}
              {...testProps(LL.common.advanced())}
            >
              <GaloyIcon
                name={advancedOpen ? "caret-down" : "caret-right"}
                size={16}
                color={colors.textOnBackground}
              />
              <Text type="p3">{LL.common.advanced()}</Text>
            </Pressable>
          )}

          {hasAdvanced && advancedOpen && (
            <>
              <View style={styles.card}>
                {onChainAddress ? (
                  <Row
                    technical
                    label={LL.TransactionDetailScreen.address()}
                    value={onChainAddress}
                    onCopy={copyRow(LL.TransactionDetailScreen.address(), onChainAddress)}
                  />
                ) : null}
                {transactionHash ? (
                  <Row
                    technical
                    label={LL.TransactionDetailScreen.transactionId()}
                    value={transactionHash}
                    onCopy={copyRow(
                      LL.TransactionDetailScreen.transactionId(),
                      transactionHash,
                    )}
                  />
                ) : null}
                {sparkTransferId ? (
                  <Row
                    technical
                    label={LL.TransactionDetailScreen.sparkTransferId()}
                    value={sparkTransferId}
                    onCopy={copyRow(
                      LL.TransactionDetailScreen.sparkTransferId(),
                      sparkTransferId,
                    )}
                  />
                ) : null}
                {paymentHash ? (
                  <Row
                    technical
                    label={LL.TransactionDetailScreen.hash()}
                    value={paymentHash}
                    onCopy={copyRow(LL.TransactionDetailScreen.hash(), paymentHash)}
                  />
                ) : null}
                {preImage ? (
                  <Row
                    technical
                    label={LL.common.preimageProofOfPayment()}
                    value={preImage}
                    onCopy={copyRow(LL.common.preimageProofOfPayment(), preImage)}
                  />
                ) : null}
                {paymentRequest ? (
                  <Row
                    technical
                    label={LL.common.paymentRequest()}
                    value={paymentRequest}
                    onCopy={copyRow(LL.common.paymentRequest(), paymentRequest)}
                  />
                ) : null}
                {internalId ? (
                  <Row
                    technical
                    label={LL.TransactionDetailScreen.blinkInternalId()}
                    value={internalId}
                    onCopy={copyRow(
                      LL.TransactionDetailScreen.blinkInternalId(),
                      internalId,
                    )}
                  />
                ) : null}
              </View>
              {explorerUrl ? (
                <IconTextButton
                  icon="arrow-square-out"
                  label={LL.TransactionDetailScreen.openInExplorer()}
                  onPress={() => Linking.openURL(explorerUrl)}
                  style={styles.linkButton}
                />
              ) : paymentRequest ? (
                <IconTextButton
                  icon="arrow-square-out"
                  label={LL.TransactionDetailScreen.openInDecoder()}
                  onPress={() => viewInLightningDecoder(paymentRequest)}
                  style={styles.linkButton}
                />
              ) : null}
            </>
          )}
        </ScrollView>

        <View style={[styles.buttonGroup, { paddingBottom: 20 + insets.bottom }]}>
          <GaloyPrimaryButton
            title={LL.common.share()}
            onPress={captureAndShare}
            loading={isTakingScreenshot}
          />
        </View>

        {/* What Share captures: the send receipt, drawn off screen at the size of the
            screen and only while the capture runs. */}
        {isTakingScreenshot && (
          <TransactionReceipt
            ref={viewRef}
            isReceive={isReceive}
            currencyAmount={displayAmount}
            satAmount={secondaryAmount}
            currencyFeeAmount={showFee ? formattedPrimaryFeeAmount : undefined}
            satFeeAmount={showFee ? formattedSecondaryFeeAmount : undefined}
            counterParty={otherParty}
            createdAt={createdAt}
            paymentType={receiptPaymentType}
            note={tx.memo ?? undefined}
          />
        )}

        <TransactionLabelNoticeModal
          isVisible={isLabelNoticeVisible}
          onDismiss={dismissLabelNotice}
        />

        {/* Centred on the close button. */}
        <Pressable
          {...testProps("transaction-detail-back")}
          style={[styles.backButton, styles.backButtonFloating, { top: insets.top + 8 }]}
          onPress={navigation.goBack}
          accessibilityRole="button"
          accessibilityLabel={LL.common.back()}
        >
          <GaloyIcon
            name="arrow-left"
            size={24}
            weight="bold"
            color={colors.textOnBackground}
          />
        </Pressable>

        <View style={[styles.closeButton, { top: insets.top + 14 }]}>
          <GaloyIconButton
            name="close"
            size="medium"
            backgroundColor={colors.surfaceInteractive}
            onPress={closeToHome}
          />
        </View>
      </View>
    </Screen>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  closeIconContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingRight: 10,
  },

  /** Figma header `icon-left`: arrow-back with 11/12/11/14 padding. */
  backButton: {
    paddingTop: 11,
    paddingRight: 12,
    paddingBottom: 11,
    paddingLeft: 14,
  },

  closeButton: {
    position: "absolute",
    right: 20,
  },

  backButtonFloating: {
    position: "absolute",
    left: 0,
  },

  outerContainer: {
    flex: 1,
  },

  body: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 14,
  },

  section: {
    gap: 14,
  },

  /** Figma `icon-hero`: its own 10 top padding sits under the body's 14. */
  hero: {
    alignItems: "center",
    gap: 10,
    paddingTop: 10,
    paddingHorizontal: 20,
  },

  heroIcon: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },

  heroText: {
    alignSelf: "stretch",
    alignItems: "center",
    gap: 5,
  },

  /** Full width, so the line never depends on its own measured width: Android
   *  could size the box a hair narrower than the drawn text and break "You sent"
   *  after "You", which the one-line cap then hides. */
  centered: {
    alignSelf: "stretch",
    textAlign: "center",
  },

  amounts: {
    alignSelf: "stretch",
    alignItems: "center",
    gap: 5,
  },

  invisible: {
    opacity: 0,
  },

  hiddenOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },

  labelField: {
    borderRadius: 8,
    paddingLeft: 14,
    paddingRight: 10,
  },

  card: {
    ...staticSurface(colors),
    borderRadius: radius.default,
    padding: 14,
    gap: 14,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },

  /** Figma's copyable rows space the label, value and icon 10 apart. */
  rowTechnical: {
    alignItems: "flex-start",
    gap: 10,
  },

  rowPressed: {
    opacity: 0.6,
  },

  rowLabel: {
    flex: 1,
    maxWidth: 100,
  },

  rowValue: {
    flex: 1,
    textAlign: "right",
  },

  linkButton: {
    borderRadius: radius.default,
    paddingHorizontal: 20,
  },

  advancedToggle: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 5,
  },

  buttonGroup: {
    paddingHorizontal: 20,
    paddingTop: 10,
    backgroundColor: colors.backgroundDefault,
  },

  resolveContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 16,
  },

  resolveText: {
    textAlign: "center",
  },

  amountDetailsContainer: {
    backgroundColor: colors.surfaceInteractive,
  },
}))
