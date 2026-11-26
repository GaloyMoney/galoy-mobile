import { useCallback, useEffect, useMemo, useRef } from "react"
import { ApolloCache, gql } from "@apollo/client"
import { CommonActions, useFocusEffect, useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"

import {
  CardActivationOnAccountFragmentDoc,
  CardActivationQuery,
  CardActivationStep,
  CardType,
  useCardActivationCompleteMutation,
  useCardActivationQuery,
  useCardActivationStepUpdateMutation,
} from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { useInFlightGuard } from "@app/hooks/use-in-flight-guard"
import { useI18nContext } from "@app/i18n/i18n-react"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import {
  ActivationPlace,
  CardActivationFacts,
  activationCards,
  activationPlace,
  activationScreen,
  isKnownStep,
  isStepDone,
  routesPastFlow,
  routesTo,
  stepAfter,
} from "@app/utils/card-activation"
import { recordAppError, toError } from "@app/utils/error-reporting"
import { toastShow } from "@app/utils/toast"

gql`
  query cardActivation {
    me {
      id
      defaultAccount {
        id
        ... on ConsumerAccount {
          cardActivation {
            step
            setupCompletedAt
          }
          cards {
            id
            cardType
            status
            pinSetAt
            walletAddedAt
          }
        }
      }
    }
  }

  mutation cardActivationStepUpdate($input: CardActivationStepUpdateInput!) {
    cardActivationStepUpdate(input: $input) {
      step
      setupCompletedAt
    }
  }

  mutation cardActivationComplete {
    cardActivationComplete {
      step
      setupCompletedAt
    }
  }

  fragment CardActivationOnAccount on ConsumerAccount {
    cardActivation {
      step
      setupCompletedAt
    }
  }
`

type ActivationAccount = NonNullable<CardActivationQuery["me"]>["defaultAccount"]
type Activation = NonNullable<ActivationAccount["cardActivation"]>
type FlowRoute = { name: keyof RootStackParamList; params?: object; key?: string }
type LearnedFacts = Partial<
  Pick<CardActivationFacts, "isPinSet" | "hasPhysicalCard" | "isWalletAdded">
>
type OrderPlacedParams = RootStackParamList["cardStatusScreen"]

/** The screens a step can also be taken from outside the flow. */
type OutsideFlowScreen = "cardSettingsScreen"

type MoveOnOptions = {
  /** Where the member goes when no activation is underway, such as after a PIN set from
   *  the card settings. Without it, the dashboard. */
  outsideFlow?: OutsideFlowScreen
}

/** An activation read and not finished yet: the member is in the flow. */
const isUnderway = (
  facts: CardActivationFacts | undefined,
): facts is CardActivationFacts => facts !== undefined && !facts.isSetupComplete

/** A screen opened over the dashboard once the activation is complete, with the params
 *  its route takes. */
export type ActivationThen = {
  [Name in keyof RootStackParamList]: undefined extends RootStackParamList[Name]
    ? { name: Name; params?: RootStackParamList[Name] }
    : { name: Name; params: RootStackParamList[Name] }
}[keyof RootStackParamList]

type CompleteOptions = {
  /** The way the member chose to go on with: opened over the dashboard, so leaving it
   *  lands on the dashboard. */
  then?: ActivationThen
}

/** The facts of a member whose activation has started, read from the cards it counts:
 *  a failed order or a canceled card would hold the member on a PIN no card can take. An
 *  open activation at a step this build doesn't know is left unknown, as before the flow
 *  existed, rather than sending the member to a screen that isn't there. */
const activationFacts = (
  account: ActivationAccount | undefined,
): CardActivationFacts | undefined => {
  const activation = account?.cardActivation
  if (!account || !activation) return undefined
  const isComplete = Boolean(activation.setupCompletedAt)
  const isAtUnknownStep = !isComplete && !isKnownStep(activation.step)
  if (isAtUnknownStep) return undefined

  const cards = activationCards(account.cards)
  return {
    step: activation.step,
    isSetupComplete: isComplete,
    isPinSet: Boolean(cards[0]?.pinSetAt),
    hasPhysicalCard: cards.some(({ cardType }) => cardType === CardType.Physical),
    isWalletAdded: cards.some(({ walletAddedAt }) => Boolean(walletAddedAt)),
  }
}

/** The screen of where the member belongs, or none while the activation is unknown. */
const screenOfPlace = (facts: CardActivationFacts | undefined) => {
  if (!facts) return undefined
  return activationScreen(activationPlace(facts), facts)
}

type UseCardActivationOptions = {
  /** The step the calling screen stands for. While it is in front during the flow, the
   *  member's step follows it, so leaving or going back keeps the step on screen, and a
   *  step already behind the member sends them on to where they belong. */
  step?: CardActivationStep
  skip?: boolean
}

export const useCardActivation = ({
  step,
  skip = false,
}: UseCardActivationOptions = {}) => {
  const isAuthed = useIsAuthed()
  const { LL } = useI18nContext()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { run } = useInFlightGuard()

  const { data, loading } = useCardActivationQuery({
    skip: !isAuthed || skip,
    fetchPolicy: "network-only",
    nextFetchPolicy: "cache-first",
  })

  const account = data?.me?.defaultAccount
  const facts = useMemo(() => activationFacts(account), [account])
  const place = facts ? activationPlace(facts) : undefined
  const placeScreen = screenOfPlace(facts)
  const isComplete = facts?.isSetupComplete ?? false
  /** A read that failed leaves the activation unknown, which keeps every card screen as
   *  it was before the flow existed. */
  const isActivationKnown = facts !== undefined
  const isPending = isUnderway(facts)
  const isWaiting = loading && data === undefined

  /** What the latest read knows, and the steps waiting for the first one to answer. A
   *  step waits only while that read is out, so the read's next change is its answer,
   *  and the steps go on then. */
  const readRef = useRef({ facts, isWaiting })
  const readWaitersRef = useRef<(() => void)[]>([])
  useEffect(() => {
    readRef.current = { facts, isWaiting }
    const waiters = readWaitersRef.current
    readWaitersRef.current = []
    waiters.forEach((resolve) => resolve())
  }, [facts, isWaiting])

  /** Resolves once the first read has answered or failed, with what it knows then, so a
   *  step taken while that read is out is never taken for a member without an
   *  activation. */
  const readSettled = useCallback(async () => {
    if (readRef.current.isWaiting) {
      await new Promise<void>((resolve) => {
        readWaitersRef.current.push(resolve)
      })
    }
    return readRef.current.facts
  }, [])

  /** Written through the cache's own merge for the account's activation, which keeps a
   *  completed one complete whichever answer lands after it. */
  const writeActivation = useCallback(
    (cache: ApolloCache<object>, activation: Activation) => {
      if (!account) return
      cache.writeFragment({
        id: cache.identify({ __typename: account.__typename, id: account.id }),
        fragment: CardActivationOnAccountFragmentDoc,
        data: { __typename: account.__typename, cardActivation: activation },
      })
    },
    [account],
  )

  const [updateStep] = useCardActivationStepUpdateMutation({
    update: (cache, { data: result }) => {
      if (result) writeActivation(cache, result.cardActivationStepUpdate)
    },
  })
  const [completeActivation, { loading: isCompleting }] =
    useCardActivationCompleteMutation({
      update: (cache, { data: result }) => {
        if (result) writeActivation(cache, result.cardActivationComplete)
      },
    })

  const resetStack = useCallback(
    (stackFor: (routes: readonly FlowRoute[]) => FlowRoute[]) => {
      navigation.dispatch((state) => {
        const routes = stackFor(state.routes)
        return CommonActions.reset({ ...state, routes, index: routes.length - 1 })
      })
    },
    [navigation],
  )

  const show = useCallback(
    (route: FlowRoute, routePlace: ActivationPlace, routeFacts: CardActivationFacts) => {
      resetStack((routes) =>
        routesTo(routes, { route, place: routePlace, facts: routeFacts }),
      )
    },
    [resetStack],
  )

  const showPlace = useCallback(
    (routePlace: ActivationPlace, routeFacts: CardActivationFacts) => {
      show({ name: activationScreen(routePlace, routeFacts) }, routePlace, routeFacts)
    },
    [show],
  )

  const hasRedirectedRef = useRef(false)

  /**
   * Sends the member from the screen that asks to where they belong, replacing only that
   * screen: a PIN or an order half entered further down keeps the member on it when a
   * reset would drop it, and the reset would be refused. Once, since facts read again
   * before the screen is gone must not send them twice. With the activation unknown,
   * the way on is the dashboard, as before the flow existed.
   */
  const redirect = useCallback(() => {
    if (hasRedirectedRef.current) return
    hasRedirectedRef.current = true
    navigation.replace(placeScreen ?? "cardDashboardScreen")
  }, [placeScreen, navigation])

  /** Home's Card line lives in a tab navigator, which cannot reset the root stack, so the
   *  step's screen is pushed over the Home. */
  const resume = useCallback(() => {
    navigation.navigate(placeScreen ?? "cardDashboardScreen")
  }, [placeScreen, navigation])

  /** Moves on from `from`, whether the member took the step or skipped it, once the
   *  activation has been read, and only while the step's screen is still in front. What
   *  they just did counts at once, before the cards are read again. */
  const moveOn = useCallback(
    async (
      from: CardActivationStep,
      learned: LearnedFacts = {},
      { outsideFlow }: MoveOnOptions = {},
    ) => {
      const readFacts = await readSettled()
      if (!navigation.isFocused()) return
      const isOutsideFlow = outsideFlow !== undefined && !isUnderway(readFacts)
      if (isOutsideFlow) {
        navigation.navigate(outsideFlow)
        return
      }
      if (!readFacts) {
        navigation.replace("cardDashboardScreen")
        return
      }
      const nextFacts = { ...readFacts, ...learned, step: stepAfter(from) }
      showPlace(activationPlace(nextFacts), nextFacts)
    },
    [readSettled, navigation, showPlace],
  )

  /** The confirmation of a physical card ordered, once the activation has been read:
   *  during the flow, on the way to the PIN the new card still needs; outside it, in
   *  place of the order. */
  const showOrderPlaced = useCallback(
    async (params: OrderPlacedParams) => {
      const readFacts = await readSettled()
      if (!navigation.isFocused()) return
      if (!isUnderway(readFacts)) {
        navigation.replace("cardStatusScreen", params)
        return
      }
      const nextFacts = { ...readFacts, hasPhysicalCard: true, isPinSet: false }
      show({ name: "cardStatusScreen", params }, CardActivationStep.Pin, nextFacts)
    },
    [readSettled, navigation, show],
  )

  /** One completion at a time: a second tap before the first answers would land the
   *  member on the dashboard twice. Every flow screen goes once it is done, whether the
   *  activation had been read yet or not, unless the member left the step meanwhile: the
   *  completion still counts, and wherever they went stays. */
  const complete = useCallback(
    ({ then }: CompleteOptions = {}) =>
      run(async () => {
        try {
          await completeActivation()
        } catch (err) {
          const message = err instanceof Error ? err.message : LL.errors.unexpectedError()
          toastShow({ message, LL })
          return
        }
        if (!navigation.isFocused()) return
        resetStack((routes) => {
          const doneRoutes = routesPastFlow(routes, { name: "cardDashboardScreen" })
          return then ? [...doneRoutes, then] : doneRoutes
        })
      }),
    [run, completeActivation, navigation, resetStack, LL],
  )

  const hasStepOnScreen = step !== undefined
  const isStepOnScreenDone =
    hasStepOnScreen && isActivationKnown && isStepDone(step, facts)
  const isStepOnScreenBehind = isPending && isStepOnScreenDone
  const isMemberOnAnotherStep = facts?.step !== step
  const shouldFollowScreen =
    hasStepOnScreen && isPending && !isStepOnScreenDone && isMemberOnAnotherStep
  const followingStepRef = useRef<CardActivationStep | null>(null)

  useFocusEffect(
    useCallback(() => {
      if (isStepOnScreenBehind) {
        redirect()
        return
      }
      if (!step || !shouldFollowScreen) return
      if (followingStepRef.current === step) return

      followingStepRef.current = step
      updateStep({ variables: { input: { step } } })
        .catch((err) => recordAppError(toError(err)))
        .finally(() => {
          followingStepRef.current = null
        })
    }, [isStepOnScreenBehind, shouldFollowScreen, step, redirect, updateStep]),
  )

  return {
    place,
    isPending,
    isComplete,
    isWaiting,
    isCompleting,
    resume,
    redirect,
    moveOn,
    showOrderPlaced,
    complete,
  }
}
