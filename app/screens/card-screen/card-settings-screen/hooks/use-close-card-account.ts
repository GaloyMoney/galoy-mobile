import { useCallback, useState } from "react"
import { Alert } from "react-native"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import { CardStatus, useCardUpdateMutation } from "@app/graphql/generated"
import { getErrorMessages } from "@app/graphql/utils"
import { useDisplayCurrency } from "@app/hooks/use-display-currency"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { toBtcMoneyAmount } from "@app/types/amounts"
import { toastShow } from "@app/utils/toast"

import { useCardBalance, useCardData } from "@app/hooks"

/** Why the card cannot be closed yet. The card closes only once the Card Balance reads
 *  zero with nothing pending, so a balance not read yet, or that failed to read, holds it
 *  too: blink-card cancels the card without checking the balance. */
export const CloseCardBlock = {
  BalanceUnknown: "balanceUnknown",
  PendingTransactions: "pendingTransactions",
  PositiveBalance: "positiveBalance",
} as const

export type CloseCardBlock = (typeof CloseCardBlock)[keyof typeof CloseCardBlock]

type CardBalanceSats = { availableSats?: number; pendingSats?: number }

const closeBlockOf = ({
  availableSats,
  pendingSats,
}: CardBalanceSats): CloseCardBlock | undefined => {
  const isBalanceUnknown = availableSats === undefined || pendingSats === undefined
  if (isBalanceUnknown) return CloseCardBlock.BalanceUnknown
  if (pendingSats > 0) return CloseCardBlock.PendingTransactions
  if (availableSats > 0) return CloseCardBlock.PositiveBalance
  return undefined
}

export const useCloseCardAccount = () => {
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { moneyAmountToDisplayCurrencyString } = useDisplayCurrency()

  const { card } = useCardData()
  const cardId = card?.id

  const [cardUpdateMutation, { loading: updateLoading }] = useCardUpdateMutation()
  const [isCheckingBalance, setIsCheckingBalance] = useState(false)
  const loading = updateLoading || isCheckingBalance

  /** The member's Card Balance: what is still available, and what unsettled payments hold. */
  const {
    availableSats,
    pendingSats,
    refetch: refetchBalance,
  } = useCardBalance({ skip: !cardId })

  const closeBlock = closeBlockOf({ availableSats, pendingSats })

  const alertCloseBlock = useCallback(
    (block: CloseCardBlock, balanceSats = 0) => {
      const { CardSettings } = LL.CardFlow
      const balance =
        moneyAmountToDisplayCurrencyString({
          moneyAmount: toBtcMoneyAmount(balanceSats),
          isApproximate: true,
        }) ?? ""
      const messages: Record<CloseCardBlock, string> = {
        [CloseCardBlock.BalanceUnknown]: CardSettings.closeCardBalanceUnknown(),
        [CloseCardBlock.PendingTransactions]: CardSettings.closeCardPendingTransactions(),
        [CloseCardBlock.PositiveBalance]: CardSettings.closeCardBalanceWarning({
          balance,
        }),
      }
      Alert.alert(LL.common.warning(), messages[block])
    },
    [LL, moneyAmountToDisplayCurrencyString],
  )

  /** Tells the member why the card cannot be closed yet, from the balance as last read. */
  const showCloseBlock = useCallback(
    (block: CloseCardBlock) => alertCloseBlock(block, availableSats),
    [alertCloseBlock, availableSats],
  )

  /** Reads the balance again right before the card is canceled: it may have changed, or
   *  a payment may have started, while the confirmation was open. */
  const readCloseBlock = useCallback(async () => {
    setIsCheckingBalance(true)
    try {
      const { data } = await refetchBalance()
      const balance = data?.cardCollateralBalance
      return { block: closeBlockOf(balance ?? {}), availableSats: balance?.availableSats }
    } catch {
      return { block: CloseCardBlock.BalanceUnknown, availableSats: undefined }
    } finally {
      setIsCheckingBalance(false)
    }
  }, [refetchBalance])

  const closeCard = useCallback(async () => {
    if (!cardId || loading) {
      toastShow({
        message: LL.CardFlow.CardSettings.closeCardError(),
        type: "warning",
        LL,
      })
      return
    }

    const latest = await readCloseBlock()
    if (latest.block) {
      alertCloseBlock(latest.block, latest.availableSats)
      return
    }

    try {
      const { data, errors } = await cardUpdateMutation({
        variables: { input: { cardId, status: CardStatus.Canceled } },
      })

      if (errors) {
        toastShow({ message: getErrorMessages(errors), LL })
        return
      }

      if (!data?.cardUpdate) {
        toastShow({
          message: LL.CardFlow.CardSettings.closeCardError(),
          type: "warning",
          LL,
        })
        return
      }

      navigation.replace("cardStatusScreen", {
        title: LL.CardFlow.CardSettings.closeCardSuccessTitle(),
        subtitle: LL.CardFlow.CardSettings.closeCardSuccessSubtitle(),
        buttonLabel: LL.CardFlow.CardSettings.closeCardSuccessButton(),
        navigateTo: "Primary",
        iconName: "info",
        iconColor: "red",
        showCard: false,
        showAddToWallet: false,
      })
    } catch (err) {
      if (err instanceof Error) {
        toastShow({ message: err.message, LL })
      }
    }
  }, [
    cardId,
    loading,
    readCloseBlock,
    alertCloseBlock,
    cardUpdateMutation,
    LL,
    navigation,
  ])

  return {
    closeCard,
    loading,
    closeBlock,
    showCloseBlock,
  }
}
