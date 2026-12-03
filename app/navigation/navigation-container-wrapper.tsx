import * as React from "react"
import { useCallback, useEffect, useRef } from "react"
import { Linking } from "react-native"
import RNBootSplash from "react-native-bootsplash"

import { bootSplashGate } from "./boot-splash-gate"

import analytics from "@react-native-firebase/analytics"
import {
  createNavigationContainerRef,
  LinkingOptions,
  NavigationContainer,
  NavigationState,
  PartialState,
  DarkTheme,
} from "@react-navigation/native"
import { useTheme } from "@rn-vui/themed"

import { Action, useActionsContext } from "@app/components/actions"
import { PREFIX_LINKING, TELEGRAM_CALLBACK_PATH } from "@app/config"
import { useTwoFactorEnforcement } from "@app/custodial/providers/two-factor-enforcement"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { useActiveWallet } from "@app/hooks/use-active-wallet"
import { useMigrationBlocker } from "@app/screens/account-migration/hooks/use-migration-blocker"
import { TwoFactorSessionPrompt } from "@app/types/two-factor-enforcement"

import { DEEP_LINK_SCREENS } from "./deep-link-screens"
import { isMigrationRoute } from "./migration-routes"
import { RootStackParamList } from "./stack-param-lists"
import { isSetupKeyAtStake } from "./two-factor-remedy-routes"
import { isUnlockInProgress } from "./unlock-routes"

export const navigationRef = createNavigationContainerRef<RootStackParamList>()

/** The one deeplink the account-closed gate still allows through: the migration entry. */
const MIGRATION_DEEPLINK_PATH = "account-migration"

/** Matches the migration entry by its path SEGMENT, not a loose substring: a crafted link
 *  like `blink://home?x=account-migration` must not slip past the armed-gate guard. An
 *  unparseable url is treated as non-migration, so it stays blocked while the gate is armed. */
export const isMigrationDeeplink = (url: string): boolean => {
  try {
    const { hostname, pathname } = new URL(url)
    const segment = pathname.replace(/^\/+|\/+$/g, "") || hostname
    return segment === MIGRATION_DEEPLINK_PATH
  } catch {
    return false
  }
}

/** Links that are never opened, whether live or queued: the Telegram login callback, which
 *  its own screen reads, and, with the account-closed gate armed, anything but the
 *  migration entry. Any other would open a working screen on top of the blocker, and that
 *  gate never lets the home back. */
const isDroppedLink = (url: string, isBlockerVisible: boolean): boolean =>
  url.includes(TELEGRAM_CALLBACK_PATH) || (isBlockerVisible && !isMigrationDeeplink(url))

/** Where the blocker lives, and the two-factor gate with it: the home gate stands either
 *  in for the tabs. */
const BLOCKER_ROUTE = "Primary" satisfies keyof RootStackParamList

/** Where a still-locked session has to pass through first. */
const UNLOCK_ENTRY_ROUTE = "authenticationCheck" satisfies keyof RootStackParamList

/** The armed-gate reset is lock-aware: while the app is still locked it must land on
 *  authenticationCheck so the PIN/biometric unlock is never skipped. Jumping straight to
 *  Primary would strand isAppLocked at true, hiding the gate behind an app that never
 *  unlocked and freezing the queued migration deeplink (which waits on !isAppLocked). Once
 *  unlocked, Primary is correct: the blocker renders the gate with no jarring re-prompt. */
export const blockerEntryRoute = (mustRouteThroughUnlock: boolean) =>
  mustRouteThroughUnlock ? UNLOCK_ENTRY_ROUTE : BLOCKER_ROUTE

/** The route the user is looking at, which is the only one an unlock can be blocking from,
 *  read off the state's own index rather than the tail of the list. */
const focusedRoute = (state: NavigationState | undefined) =>
  state ? state.routes[state.index] : undefined

/**
 * Whether resetting this stack would achieve anything. Two separate jobs qualify: popping
 * whatever is stacked on top of the blocker, and routing a session that is still locked
 * through the unlock entry, which is the only thing that lowers the lock and so the only
 * thing that drains the queued deeplink. A stack the blocker is not part of at all belongs
 * to another flow — signing in, unlocking, the landing screen a logout returns to — which
 * runs nothing over the closed account and reaches the blocker on its own.
 */
const isResetWarranted = (
  state: NavigationState | undefined,
  canResetOnLockAlone: boolean,
): boolean => {
  const routes = state?.routes ?? []
  const blockerIndex = routes.findIndex((route) => route.name === BLOCKER_ROUTE)
  if (blockerIndex === -1) return false

  const hasRoutesAboveBlocker = blockerIndex < routes.length - 1
  return hasRoutesAboveBlocker || canResetOnLockAlone
}

/** Why the stack is being judged. The triggers differ on WHETHER a reset is owed, not on
 *  where one lands: arming owns both of the jobs above, while a retry exists only to finish
 *  the pop an unlock stood in front of, so it must not reset a session it finds already at
 *  the blocker on the strength of a lock its own flow never lowered. Where a reset that IS
 *  owed lands is the lock's call and no trigger's: see mustRouteThroughUnlock below. */
type ResetTrigger = "gate-armed" | "unlock-cleared"

export type AuthenticationContextType = {
  isAppLocked: boolean
  /**
   * The same answer without waiting for a commit, for the callers that read it outside a
   * render: a lock raised during an awaited piece of work is already true here while the
   * state, and any mirror of it, is still a commit behind. Written by the two setters, so
   * it is never the stale one.
   */
  readIsAppLocked: () => boolean
  setAppUnlocked: () => void
  setAppLocked: () => void
}

// The initial value will never be null because the provider will always pass a non null value
// eslint-disable-next-line
// @ts-ignore
const AuthenticationContext = React.createContext<AuthenticationContextType>(null)

export const AuthenticationContextProvider = AuthenticationContext.Provider

export const useAuthenticationContext = () => React.useContext(AuthenticationContext)

export const processLinkForAction = (url: string): Action | null => {
  // grab action query param
  const urlObj = new URL(url)
  const action = urlObj.searchParams.get("action")

  switch ((action || "").toLocaleLowerCase()) {
    case "set-ln-address":
      return Action.SetLnAddress
    case "set-default-account":
      return Action.SetDefaultAccount
    case "upgrade-account":
      return Action.UpgradeAccount
  }
  return null
}

export const NavigationContainerWrapper: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const isAuthed = useIsAuthed()
  const { isSelfCustodial } = useActiveWallet()
  const canHandlePayments = isAuthed || isSelfCustodial
  const [isAppLocked, setIsAppLocked] = React.useState(true)
  const [urlAfterUnlockAndAuth, setUrlAfterUnlockAndAuth] = React.useState<string | null>(
    null,
  )
  const { setActiveAction } = useActionsContext()

  /** Keyed on the blocker's own visibility, not the raw armed status: when the kill-switch
   *  hides the blocker the app functions normally, so payment deeplinks must keep working
   *  and the stack must not be reset out from under the user. The linking listener closes
   *  over stale values, so this lives in a ref kept current by the effect below. */
  const isBlockerVisible = useMigrationBlocker().isVisible
  const isBlockerVisibleRef = useRef(isBlockerVisible)
  useEffect(() => {
    isBlockerVisibleRef.current = isBlockerVisible
  }, [isBlockerVisible])

  /** Links are held for as long as the two-factor session start is owed to a prompt:
   *  while its record is read, while the countdown modal is up or the user is away in
   *  a flow it opened, and while the gate stands in for the home. A link that opened
   *  in the meantime would land a working screen over the prompt, or hide the modal
   *  under a push. A start that owes no prompt holds nothing, whether or not the home
   *  has taken it yet, and neither does the fresh read a start waits on with the home
   *  already showing: that read has no bound, and the home is usable meanwhile. The
   *  gate itself never pops anything: it arms on the home once the user is back there.
   *  The linking listener closes over stale values, so the flag lives in a ref. */
  const twoFactor = useTwoFactorEnforcement()
  const isTwoFactorPromptOwed = twoFactor.sessionPrompt !== TwoFactorSessionPrompt.None
  const isTwoFactorStartHeldByPrompt =
    twoFactor.isSessionStartPending && isTwoFactorPromptOwed
  const isTwoFactorHoldingLinks =
    twoFactor.isPreparingSessionStart || isTwoFactorStartHeldByPrompt
  const isTwoFactorHoldingLinksRef = useRef(isTwoFactorHoldingLinks)
  useEffect(() => {
    isTwoFactorHoldingLinksRef.current = isTwoFactorHoldingLinks
  }, [isTwoFactorHoldingLinks])

  /** Mirrors the lock for the readers that run outside a render: the state is a commit
   *  behind, and the retry below runs during a navigation dispatch, before that commit
   *  lands. Written by the two setters so it is never the stale one. */
  const isAppLockedRef = useRef(isAppLocked)

  /** Set when the reset found an unlock in front of it, so it retries instead of being
   *  lost. Cleared by the next attempt that finds the way clear. */
  const isResetDeferredRef = useRef(false)

  /** Pop anything a deeplink opened above the blocker so nothing keeps working over the
   *  closed account, landing on the lock-aware entry so no reset ever skips the unlock.
   *  An unlock already on screen is the one thing it will not do that to: resetting there
   *  tore the screen down mid-PIN and served an identical empty one (#4150). */
  const resetToBlocker = useCallback((trigger: ResetTrigger) => {
    /** Guarded here rather than at each caller: the retry below fires on navigations the
     *  kill-switch may have made harmless in the meantime. A deferral does not outlive the
     *  blocker it was waiting for, or a re-arming would inherit a verdict about a stack
     *  that has since moved on. Readiness is different: it is transient, and onReady runs
     *  the arming again, so a deferral survives it. */
    if (!isBlockerVisibleRef.current) {
      isResetDeferredRef.current = false
      return
    }
    if (!navigationRef.isReady()) return

    const rootState = navigationRef.getRootState()
    const routeInFront = focusedRoute(rootState)
    if (!routeInFront) return

    const isArming = trigger === "gate-armed"

    /** Resetting a stack with nothing above the blocker, purely to route a locked session
     *  through the unlock, is arming's job alone. A retry doing it would bounce a session
     *  that reached the blocker with the lock still up onto a PIN its own flow never owed.
     *  Nothing reaches it that way while every way out of a lock screen either lowers the
     *  lock or goes back to the gate (see useReturnToGate), and this is what keeps a retry
     *  harmless for one that does not.
     *
     *  Judged before the unlock is: a reset that would achieve nothing has nothing to come
     *  back for either, so it must not leave a retry armed behind it. */
    const canResetOnLockAlone = isAppLockedRef.current && isArming
    if (!isResetWarranted(rootState, canResetOnLockAlone)) {
      isResetDeferredRef.current = false
      return
    }

    isResetDeferredRef.current = isUnlockInProgress(routeInFront)
    if (isResetDeferredRef.current) return

    /** Where a reset that is owed lands is the lock's call, whichever trigger asked for it.
     *  Deriving this from the trigger let a retry land on Primary with the lock still up:
     *  the gate, mounted under the unlock screen, navigates to its resume target, which
     *  fires the pending retry, which then tore the unlock down and skipped the PIN
     *  entirely, stranding isAppLocked at true and freezing the queued migration deeplink
     *  (which waits on !isAppLocked). */
    const mustRouteThroughUnlock = isAppLockedRef.current

    /** A screen the armed gate opened rides along rather than being popped with the rest,
     *  so the pop that was owed does not throw away the gate's own choice and leave it to
     *  navigate there again from a fresh mount. Never above an unlock, which anything
     *  stacked over it would skip; the gate reopens it once the unlock steps aside. */
    const isOnGateOpenedScreen = !isArming && isMigrationRoute(routeInFront.name)
    const shouldPreserveGateScreen = isOnGateOpenedScreen && !mustRouteThroughUnlock

    const entryRoute = { name: blockerEntryRoute(mustRouteThroughUnlock) }
    const preservedRoute = { name: routeInFront.name, params: routeInFront.params }
    const routes = shouldPreserveGateScreen ? [entryRoute, preservedRoute] : [entryRoute]

    /** Preserving can leave nothing to pop: a gate screen sitting directly on the blocker
     *  already IS the stack this would lay down, and dispatching it anyway would remount
     *  the screen and restart whatever it had in flight. */
    const routesInStack = rootState?.routes ?? []
    const isStackAlreadyReset =
      routesInStack.length === routes.length &&
      routesInStack.every((route, index) => route.name === routes[index].name)
    if (isStackAlreadyReset) return

    navigationRef.reset({ index: routes.length - 1, routes })
  }, [])

  /** Covers arming mid-session. The container-not-ready-yet case (armed at cold start) is
   *  handled from onReady below, since this effect can fire before isReady() is true. */
  useEffect(() => {
    if (!isBlockerVisible) return
    resetToBlocker("gate-armed")
  }, [isBlockerVisible, resetToBlocker])

  /** While the authenticator's setup key is at stake, any link, fresh or queued, the
   *  migration's too, waits: one that lands on a screen below, the home among them,
   *  would close the code check or the backup before the key is kept. Read from the
   *  whole stack, not the focused route, so the unlock that covers the registration on a
   *  return does not let one through. The state reopens a queued link once the key is
   *  kept or the registration left; the linking listener closes over stale values, so it
   *  reads the ref. */
  const [isKeyAtStake, setIsKeyAtStake] = React.useState(false)
  const isKeyAtStakeRef = useRef(false)

  /** A link that waited for the unlock, the sign-in or the two-factor prompts opens
   *  once all of them are out of the way; the migration link, which the prompts let
   *  through live, goes through here as well. */
  const isQueuedLinkHeldByPrompts =
    isTwoFactorHoldingLinks &&
    urlAfterUnlockAndAuth !== null &&
    !isMigrationDeeplink(urlAfterUnlockAndAuth)
  const isQueuedLinkHeld = isQueuedLinkHeldByPrompts || isKeyAtStake
  const canOpenQueuedUrl = canHandlePayments && !isAppLocked && !isQueuedLinkHeld

  /** React Navigation's own link handler, kept from the subscription below. A queued link
   *  is opened through it inside the app, never handed back to the OS: Linking.openURL
   *  made Android resolve the link again, asking which app to open it with a second time
   *  and losing it if that prompt was dismissed (blink-wip#178). */
  const linkListenerRef = useRef<((url: string) => void) | null>(null)
  useEffect(() => {
    const openLink = linkListenerRef.current
    if (!canOpenQueuedUrl || !urlAfterUnlockAndAuth || !openLink) return
    setUrlAfterUnlockAndAuth(null)

    /** The same drops the live listener makes, which the trip through the OS used to
     *  apply on the way back in. */
    if (isDroppedLink(urlAfterUnlockAndAuth, isBlockerVisible)) return
    const maybeAction = processLinkForAction(urlAfterUnlockAndAuth)
    if (maybeAction) setActiveAction(maybeAction)
    openLink(urlAfterUnlockAndAuth)
  }, [canOpenQueuedUrl, urlAfterUnlockAndAuth, isBlockerVisible, setActiveAction])

  const readIsAppLocked = React.useCallback(() => isAppLockedRef.current, [])

  const setAppUnlocked = React.useMemo(
    () => async () => {
      isAppLockedRef.current = false
      setIsAppLocked(false)
    },
    [],
  )

  const setAppLocked = React.useMemo(
    () => () => {
      isAppLockedRef.current = true
      setIsAppLocked(true)
    },
    [],
  )

  const routeName = useRef("Initial")

  const {
    theme: { mode },
  } = useTheme()

  const getActiveRouteName = (
    state: NavigationState | PartialState<NavigationState> | undefined,
  ): string => {
    if (!state || typeof state.index !== "number") {
      return "Unknown"
    }

    const route = state.routes[state.index]

    if (route.state) {
      return getActiveRouteName(route.state)
    }

    return route.name
  }

  const linking: LinkingOptions<RootStackParamList> = {
    prefixes: [
      ...PREFIX_LINKING,
      "bitcoin://",
      "lightning://",
      "lapp://",
      "lnurlw://",
      "lnurlp://",
      "lnurl://",
    ],
    config: {
      screens: DEEP_LINK_SCREENS,
    },
    getInitialURL: async () => {
      const url = await Linking.getInitialURL()
      setUrlAfterUnlockAndAuth(url)
      return null
    },
    subscribe: (listener) => {
      linkListenerRef.current = listener
      const onReceiveURL = ({ url }: { url: string }) => {
        if (isDroppedLink(url, isBlockerVisibleRef.current)) return

        /** The two-factor prompts let the home back, by a dismissal or a factor added, so
         *  a link that arrives while they hold the session start waits for that instead.
         *  The migration is a way out they offer, so its link passes. */
        const isGateRemedyLink = isMigrationDeeplink(url)
        const isHeldByTwoFactor = isTwoFactorHoldingLinksRef.current && !isGateRemedyLink
        const isHeld = isHeldByTwoFactor || isKeyAtStakeRef.current

        const canOpenNow = !isAppLocked && canHandlePayments && !isHeld
        if (canOpenNow) {
          const maybeAction = processLinkForAction(url)
          if (maybeAction) {
            setActiveAction(maybeAction)
          }
          listener(url)
        } else {
          setUrlAfterUnlockAndAuth(url)
        }
      }
      // Listen to incoming links from deep linking
      const subscription = Linking.addEventListener("url", onReceiveURL)

      return () => {
        // Clean up the event listeners
        subscription.remove()
        if (linkListenerRef.current === listener) linkListenerRef.current = null
      }
    },
  }

  return (
    <AuthenticationContextProvider
      value={{ isAppLocked, readIsAppLocked, setAppUnlocked, setAppLocked }}
    >
      <NavigationContainer
        ref={navigationRef}
        {...(mode === "dark" ? { theme: DarkTheme } : {})}
        linking={linking}
        onReady={() => {
          /** Cold-start gates (restricted-region verdict) may still be resolving; the
           *  gate self-releases at its cap, so this can never defer the hide unbounded. */
          bootSplashGate.whenReleased().then(() => RNBootSplash.hide({ fade: true }))
          console.log("NavigationContainer onReady")
          /** Cold-started already gated: reset now that the container is ready, since the
           *  effect above may have run before isReady() turned true. */
          if (isBlockerVisibleRef.current) resetToBlocker("gate-armed")
        }}
        onStateChange={(state) => {
          const currentRouteName = getActiveRouteName(state)
          const isKeyAtStakeNow = isSetupKeyAtStake(state?.routes ?? [])
          isKeyAtStakeRef.current = isKeyAtStakeNow
          setIsKeyAtStake(isKeyAtStakeNow)

          if (routeName.current !== currentRouteName && currentRouteName) {
            /* eslint-disable camelcase */
            analytics().logScreenView({
              screen_name: currentRouteName,
              screen_class: currentRouteName,
              is_manual_log: true,
            })
            routeName.current = currentRouteName
          }

          /** A reset an unlock held back retries on every navigation until the way is
           *  clear. The visibility comes from this render rather than the ref, which a
           *  passive effect may not have caught up to yet. Releasing the lock is not the same event as leaving the unlock: the
           *  biometric prompt falls back to the PIN pad and steps back onto itself with the
           *  lock already down, so keying the retry on the lock would spend it too early. */
          const isRetryPending = isBlockerVisible && isResetDeferredRef.current
          if (isRetryPending) resetToBlocker("unlock-cleared")
        }}
      >
        {children}
      </NavigationContainer>
    </AuthenticationContextProvider>
  )
}
