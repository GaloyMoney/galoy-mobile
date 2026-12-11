jest.mock("react-native-bootsplash", () => ({
  __esModule: true,
  default: { hide: jest.fn() },
}))

jest.mock("@react-native-firebase/analytics", () => () => ({
  logScreenView: jest.fn(),
}))

jest.mock("@react-native-firebase/app-check", () => ({
  __esModule: true,
  default: () => ({
    newReactNativeFirebaseAppCheckProvider: () => ({ configure: jest.fn() }),
    initializeAppCheck: jest.fn(),
  }),
}))

jest.mock("@app/components/upgrade-account-modal", () => ({
  __esModule: true,
  UpgradeAccountModal: () => null,
}))

const mockReset = jest.fn()
let mockBlockerVisible = false
let mockTwoFactorGateActive = false
let mockTwoFactorStartPreparing = false
let mockTwoFactorStartPending = false
/** A pending start owes a prompt unless a test says it owes nothing. */
let mockTwoFactorPromptOwed = true
let mockIsReady = true
let mockRootState:
  | { index: number; routes: { name: string; params?: object }[] }
  | undefined
let mockOnReady: (() => void) | undefined
let mockOnStateChange: ((state: unknown) => void) | undefined
type LinkingSubscribe = (listener: (url: string) => void) => () => void
type LinkingOptions = {
  subscribe?: LinkingSubscribe
  getInitialURL?: () => Promise<string | null>
  getStateFromPath?: (path: string, options?: object) => unknown
  config?: object
}
let mockLinking: LinkingOptions | undefined
let mockIsSelfCustodial = false
let mockIsCustodialAccountConfirmed = true
let mockIsAccountRegistryLoading = false

/** The navigationRef is module-level, so the container ref is stubbed. The stub APPLIES the
 *  reset to the stack it serves, as the real container does, so a second evaluation sees the
 *  popped stack rather than the one that prompted the pop. The container itself renders its
 *  children and hands onReady to the test, which fires it where the app would. */
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  createNavigationContainerRef: () => ({
    reset: (state: { index: number; routes: { name: string; params?: object }[] }) => {
      mockReset(state)
      mockRootState = { index: state.index, routes: state.routes }
    },
    isReady: () => mockIsReady,
    getRootState: () => mockRootState,
  }),
  NavigationContainer: ({
    children,
    onReady,
    onStateChange,
    linking,
  }: {
    children?: React.ReactNode
    onReady?: () => void
    onStateChange?: (state: unknown) => void
    linking?: LinkingOptions
  }) => {
    mockOnReady = onReady
    mockOnStateChange = onStateChange
    mockLinking = linking
    return children ?? null
  },
}))

/** Hand-driven gate so a test can hold the splash and release it on demand. */
let releaseBootSplashGate: () => void = () => {}
const mockWhenReleased = jest.fn(
  () =>
    new Promise<void>((resolve) => {
      releaseBootSplashGate = resolve
    }),
)
jest.mock("@app/navigation/boot-splash-gate", () => ({
  bootSplashGate: {
    hold: jest.fn(),
    release: jest.fn(),
    whenReleased: () => mockWhenReleased(),
  },
}))

jest.mock("@app/screens/account-migration/hooks/use-migration-blocker", () => ({
  useMigrationBlocker: () => ({ isVisible: mockBlockerVisible }),
}))

jest.mock("@app/custodial/providers/two-factor-enforcement", () => {
  const { TwoFactorSessionPrompt } = jest.requireActual(
    "@app/types/two-factor-enforcement",
  )
  return {
    useTwoFactorEnforcement: () => ({
      isProtectionGateActive: mockTwoFactorGateActive,
      isPreparingSessionStart: mockTwoFactorStartPreparing,
      isSessionStartPending: mockTwoFactorStartPending,
      sessionPrompt: mockTwoFactorPromptOwed
        ? TwoFactorSessionPrompt.SessionModal
        : TwoFactorSessionPrompt.None,
    }),
  }
})

jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => true,
}))

jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => ({ isSelfCustodial: mockIsSelfCustodial }),
}))

jest.mock("@app/hooks/use-is-custodial-account-confirmed", () => ({
  useIsCustodialAccountConfirmed: () => mockIsCustodialAccountConfirmed,
}))

jest.mock("@app/hooks/use-account-registry", () => ({
  useAccountRegistry: () => ({ loading: mockIsAccountRegistryLoading }),
}))

jest.mock("@app/components/actions", () => ({
  ...jest.requireActual("@app/components/actions"),
  useActionsContext: () => ({ setActiveAction: jest.fn() }),
}))

jest.mock("@rn-vui/themed", () => ({
  ...jest.requireActual("@rn-vui/themed"),
  useTheme: () => ({ theme: { mode: "light" } }),
}))

import * as React from "react"
import { Linking, Text } from "react-native"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"
import RNBootSplash from "react-native-bootsplash"

import { Action } from "@app/components/actions"
import {
  blockerEntryRoute,
  isCardDeeplink,
  isMigrationDeeplink,
  NavigationContainerWrapper,
  processLinkForAction,
  useAuthenticationContext,
} from "@app/navigation/navigation-container-wrapper"
import { CARD } from "@app/types/amounts"
import { MigrationSupportOrigin, MigrationSupportReason } from "@app/types/migration"
import { AuthenticationScreenPurpose, PinScreenPurpose } from "@app/utils/enum"

describe("processLinkForAction", () => {
  it("returns null when no action query parameter is present", () => {
    expect(processLinkForAction("https://app.blink.sv/scan")).toBeNull()
  })

  it("returns SetLnAddress when action=set-ln-address", () => {
    expect(processLinkForAction("https://app.blink.sv/scan?action=set-ln-address")).toBe(
      Action.SetLnAddress,
    )
  })

  it("returns SetDefaultAccount when action=set-default-account", () => {
    expect(
      processLinkForAction("https://app.blink.sv/scan?action=set-default-account"),
    ).toBe(Action.SetDefaultAccount)
  })

  it("returns UpgradeAccount when action=upgrade-account", () => {
    expect(processLinkForAction("https://app.blink.sv/scan?action=upgrade-account")).toBe(
      Action.UpgradeAccount,
    )
  })

  it("normalises action casing (matches uppercase variants)", () => {
    expect(processLinkForAction("https://app.blink.sv/scan?action=SET-LN-ADDRESS")).toBe(
      Action.SetLnAddress,
    )
  })

  it("returns null for an unknown action value", () => {
    expect(
      processLinkForAction("https://app.blink.sv/scan?action=do-something"),
    ).toBeNull()
  })

  it("returns null when action parameter is empty", () => {
    expect(processLinkForAction("https://app.blink.sv/scan?action=")).toBeNull()
  })

  it("ignores other query parameters and matches only on `action`", () => {
    expect(
      processLinkForAction(
        "https://app.blink.sv/scan?other=set-ln-address&action=upgrade-account",
      ),
    ).toBe(Action.UpgradeAccount)
  })
})

describe("isMigrationDeeplink", () => {
  it("recognises the custom-scheme migration entry", () => {
    expect(isMigrationDeeplink("blink://account-migration")).toBe(true)
  })

  it("recognises the app-link migration entry", () => {
    expect(isMigrationDeeplink("https://app.blink.sv/account-migration")).toBe(true)
  })

  it("recognises the migration entry with a trailing slash", () => {
    expect(isMigrationDeeplink("blink://account-migration/")).toBe(true)
    expect(isMigrationDeeplink("https://app.blink.sv/account-migration/")).toBe(true)
  })

  it("rejects a payment deeplink that would open over the blocker", () => {
    expect(isMigrationDeeplink("lightning:lnbc1exampleinvoice")).toBe(false)
  })

  it("rejects other in-app deeplinks", () => {
    expect(isMigrationDeeplink("https://app.blink.sv/convert")).toBe(false)
  })

  it("rejects a crafted link that only contains the path as a query value", () => {
    expect(isMigrationDeeplink("blink://home?x=account-migration")).toBe(false)
    expect(isMigrationDeeplink("https://app.blink.sv/scan?to=account-migration")).toBe(
      false,
    )
  })

  it("rejects an unparseable url so it stays blocked while the gate is armed", () => {
    expect(isMigrationDeeplink("not a url")).toBe(false)
  })
})

describe("isCardDeeplink", () => {
  const CARD_LINKS = [
    "blink://card/add-funds",
    "blink:/card/add-funds",
    "blink:///card/settings",
    "blink://card",
    "https://pay.blink.sv/card/onboarding",
  ]
  CARD_LINKS.forEach((url) =>
    it(`recognises ${url}`, () => {
      expect(isCardDeeplink(url)).toBe(true)
    }),
  )

  /** Another screen, a path that only starts like the card, the card only as a query
   *  value, a payment and an unparseable url. */
  const OTHER_LINKS = [
    "blink://settings",
    "blink://cards/add-funds",
    "blink://home?x=card",
    "lightning://lnbc1payment",
    "not a url",
  ]
  OTHER_LINKS.forEach((url) =>
    it(`rejects ${url}`, () => {
      expect(isCardDeeplink(url)).toBe(false)
    }),
  )
})

describe("the lock's synchronous read", () => {
  /** onReady logs on the way past, and these tests mount the container to get the real
   *  context. */
  const consoleLogSpy = jest.spyOn(console, "log")
  beforeAll(() => consoleLogSpy.mockImplementation(() => {}))
  afterAll(() => consoleLogSpy.mockRestore())

  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockIsReady = true
    mockRootState = STACK_AT_BLOCKER
    syncRead = undefined
    renderedState = undefined
  })

  const renderProbes = () =>
    render(
      <NavigationContainerWrapper>
        <UnlockProbe />
        <SyncReadProbe />
      </NavigationContainerWrapper>,
    )

  /**
   * The read exists because its callers ask after awaits. A relock raised during those
   * awaits lands in the ref at once, while the state value the caller's render closed over
   * is still a commit behind: navigating on that stale one puts a live session on top of
   * the lock screen it just raised.
   */
  it("answers a lock raised in the same tick, which the rendered value still misses", () => {
    renderProbes()
    unlock()

    fireEvent.press(screen.getByTestId("lock-then-read"))

    expect(syncRead).toBe(true)
    expect(renderedState).toBe(false)
  })

  /** It has to follow the lock down as well, or a caller asking after an answered lock
   *  would stop routing anywhere. The lock starts up, which is what the released read is
   *  measured against. */
  it("follows the lock down once it has been answered", () => {
    renderProbes()

    fireEvent.press(screen.getByTestId("read-only"))
    expect(syncRead).toBe(true)

    unlock()

    fireEvent.press(screen.getByTestId("read-only"))
    expect(syncRead).toBe(false)
  })
})

describe("blockerEntryRoute", () => {
  it("routes a still-locked armed start through authenticationCheck so the PIN/biometric unlock is not skipped", () => {
    expect(blockerEntryRoute(true)).toBe("authenticationCheck")
  })

  it("routes an already-unlocked mid-session arming straight to the blocker under Primary, with no re-prompt", () => {
    expect(blockerEntryRoute(false)).toBe("Primary")
  })
})

/** Unlocks through the real AuthenticationContext, the same path the unlock screens take,
 *  when pressed; the lock state renders so a test can wait for it to settle. */
const UnlockProbe: React.FC = () => {
  const { isAppLocked, setAppUnlocked } = useAuthenticationContext()
  return (
    <Text testID="lock-state" onPress={setAppUnlocked}>
      {isAppLocked ? "locked" : "unlocked"}
    </Text>
  )
}

/** Asks the lock two ways: raising it and reading in the same handler, which is what a
 *  caller resuming after an await does, and reading it on its own. Both record the value
 *  this render closed over alongside the read, since telling those apart is the point. */
const SyncReadProbe: React.FC = () => {
  const { isAppLocked, readIsAppLocked, setAppLocked } = useAuthenticationContext()

  const lockThenRead = () => {
    setAppLocked()
    syncRead = readIsAppLocked()
    renderedState = isAppLocked
  }

  const readOnly = () => {
    syncRead = readIsAppLocked()
    renderedState = isAppLocked
  }

  return (
    <>
      <Text testID="lock-then-read" onPress={lockThenRead} />
      <Text testID="read-only" onPress={readOnly} />
    </>
  )
}

let syncRead: boolean | undefined
let renderedState: boolean | undefined

const RESET_TO_PRIMARY = { index: 0, routes: [{ name: "Primary" }] }
const RESET_TO_UNLOCK = { index: 0, routes: [{ name: "authenticationCheck" }] }

/** A deeplinked screen above the blocker, which is the only thing the reset exists for. */
const STACK_WITH_SCREEN_ABOVE = {
  index: 1,
  routes: [{ name: "Primary" }, { name: "scanningQRCode" }],
}
const STACK_AT_BLOCKER = { index: 0, routes: [{ name: "Primary" }] }
/** A cold start at the moment the bug struck: authenticationCheck has already replaced
 *  itself with the PIN pad, so the whole stack is the screen the user is typing into. */
const STACK_AT_COLD_START_UNLOCK = {
  index: 0,
  routes: [{ name: "pin", params: { screenPurpose: PinScreenPurpose.AuthenticatePin } }],
}
/** A resume lock, which pushes the unlock on top of whatever the user had open. */
const STACK_AT_RESUME_UNLOCK = {
  index: 2,
  routes: [
    { name: "Primary" },
    { name: "scanningQRCode" },
    { name: "pin", params: { screenPurpose: PinScreenPurpose.AuthenticatePin } },
  ],
}
/** A resume lock on a device with biometrics, and the PIN pad its fallback pushes over it. */
const STACK_AT_RESUME_BIOMETRICS = {
  index: 2,
  routes: [
    { name: "Primary" },
    { name: "scanningQRCode" },
    {
      name: "authentication",
      params: { screenPurpose: AuthenticationScreenPurpose.Authenticate },
    },
  ],
}
const STACK_AT_BIOMETRIC_PIN_FALLBACK = {
  index: 3,
  routes: [
    ...STACK_AT_RESUME_BIOMETRICS.routes,
    { name: "pin", params: { screenPurpose: PinScreenPurpose.AuthenticatePin } },
  ],
}

/** Where the gate sends a locked migration it has no checkpoint to resume, and one of the
 *  checkpoint steps it resumes to. Neither is the deeplink entry: the gate never navigates
 *  there, so an allowance naming only the entry misses everything it does open. */
const GATE_CONTACT_SUPPORT_ROUTE = {
  name: "accountMigrationContactSupport",
  params: {
    reason: MigrationSupportReason.LockedWithoutCheckpoint,
    origin: MigrationSupportOrigin.Gate,
  },
}
const GATE_CHECKPOINT_ROUTE = { name: "accountMigrationTransferringFunds" }

/** The gate is mounted under the unlock screen, so it resumes and navigates there while the
 *  user has not typed anything into the PIN pad yet. */
const STACK_WITH_GATE_SCREEN_OVER_UNLOCK = {
  index: 3,
  routes: [...STACK_AT_RESUME_UNLOCK.routes, GATE_CONTACT_SUPPORT_ROUTE],
}

/** The same screen once the unlock has stepped back off the stack. */
const STACK_WITH_GATE_SCREEN_ABOVE = {
  index: 2,
  routes: [{ name: "Primary" }, { name: "scanningQRCode" }, GATE_CONTACT_SUPPORT_ROUTE],
}

/** Settings reuses the pin route to SET a PIN, with the app already unlocked. */
const STACK_AT_SETTINGS_PIN = {
  index: 2,
  routes: [
    { name: "Primary" },
    { name: "security" },
    { name: "pin", params: { screenPurpose: PinScreenPurpose.SetPin } },
  ],
}

const unlock = () => fireEvent.press(screen.getByTestId("lock-state"))

/** Moves the stack and tells the container, the way a real navigation would. */
const navigateTo = (state: typeof mockRootState) => {
  mockRootState = state
  act(() => mockOnStateChange?.(state))
}

const renderWrapper = (children: React.ReactNode) =>
  render(<NavigationContainerWrapper>{children}</NavigationContainerWrapper>)

describe("NavigationContainerWrapper boot splash", () => {
  /** onReady logs on the way past, which would print a console block from every spec that
   *  fires it. */
  const consoleLogSpy = jest.spyOn(console, "log")
  beforeAll(() => consoleLogSpy.mockImplementation(() => {}))
  afterAll(() => consoleLogSpy.mockRestore())

  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockIsReady = true
    mockOnReady = undefined
    mockOnStateChange = undefined
    mockRootState = STACK_AT_BLOCKER
  })

  /** A restricted custodial verdict replaces the whole session with the full-screen
   *  block, so revealing Home before the gate releases would flash it first. */
  it("defers hiding the boot splash until the gate releases", async () => {
    renderWrapper(<Text testID="child">child</Text>)

    /** The hide is wired from onReady, which the real container fires once mounted. */
    await waitFor(() => expect(mockOnReady).toBeDefined())
    act(() => mockOnReady?.())

    await waitFor(() => expect(mockWhenReleased).toHaveBeenCalled())
    expect(RNBootSplash.hide).not.toHaveBeenCalled()

    await act(async () => {
      releaseBootSplashGate()
    })

    expect(RNBootSplash.hide).toHaveBeenCalledWith({ fade: true })
  })
})

/** blink-wip#2271: a bulletin's or push's card/add-funds link opens the Transfer into the
 *  Card Balance, which the screens config alone cannot give its params. */
describe("NavigationContainerWrapper deep links", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockIsReady = true
    mockLinking = undefined
    mockRootState = STACK_AT_BLOCKER
    mockIsCustodialAccountConfirmed = true
  })

  it("opens a card/add-funds link on the Transfer into the Card Balance", async () => {
    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(mockLinking).toBeDefined())
    expect(mockLinking?.getStateFromPath?.("card/add-funds", mockLinking.config)).toEqual(
      {
        routes: [{ name: "conversionDetails", params: { destination: CARD } }],
      },
    )
  })
})

describe("NavigationContainerWrapper armed-gate reset", () => {
  /** onReady logs on the way past, which would print a console block from every spec that
   *  fires it. The spy is made when the block runs, not when the file is collected: a
   *  spy made at collection is the one the block before restores. */
  let consoleLogSpy: jest.SpyInstance
  beforeAll(() => {
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {})
  })
  afterAll(() => consoleLogSpy.mockRestore())

  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockIsReady = true
    mockOnReady = undefined
    mockOnStateChange = undefined
    mockRootState = STACK_WITH_SCREEN_ABOVE
  })

  it("leaves an unlock in progress alone rather than restarting it", async () => {
    /** The blocker turns visible on a server answer that lands while the user is already
     *  typing their PIN. Resetting there tore that screen down and served an identical
     *  empty one, on every single launch (#4150). */
    mockBlockerVisible = true
    mockRootState = STACK_AT_COLD_START_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())
    expect(mockReset).not.toHaveBeenCalled()
  })

  it("resets once the unlock it was waiting on gets out of the way", async () => {
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())
    expect(mockReset).not.toHaveBeenCalled()

    /** The resume unlock steps back, uncovering the screen that was underneath it. */
    unlock()
    navigateTo(STACK_WITH_SCREEN_ABOVE)

    expect(mockReset).toHaveBeenCalledWith(RESET_TO_PRIMARY)
  })

  it("keeps waiting while an unlock is still on screen, lock down or not", async () => {
    /** Biometrics with a PIN fallback: "Use PIN" pushes the pad over the prompt, and the
     *  unlock steps back onto the prompt it came from with the lock already released. The
     *  way is not clear yet, so a retry keyed on the lock would spend itself here. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_BIOMETRICS

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    navigateTo(STACK_AT_BIOMETRIC_PIN_FALLBACK)
    unlock()
    navigateTo(STACK_AT_RESUME_BIOMETRICS)

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("resets a still-locked session sitting at the blocker, so the unlock can run", async () => {
    /** Signing in through a path that never passes an unlock screen leaves the lock raised
     *  for the whole session, and only the unlock entry lowers it and drains the queued
     *  deeplink, so there is a reason to reset even with nothing stacked above. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_BLOCKER

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK))
  })

  it("pops a screen above a blocker that is not at the root of the stack", async () => {
    /** Signing in from getStarted replaces the last route, leaving the sign-in screens
     *  underneath Primary rather than the blocker at index 0. */
    mockBlockerVisible = true
    mockRootState = {
      index: 3,
      routes: [
        { name: "getStarted" },
        { name: "login" },
        { name: "Primary" },
        { name: "scanningQRCode" },
      ],
    }

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK))
  })

  it("leaves a stack the blocker is not even part of alone", async () => {
    /** Logging out of the unlock screen lands on the sign-in screen, which runs nothing over
     *  the closed account and reaches the blocker on its own once the user signs back in. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_COLD_START_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    navigateTo({ index: 0, routes: [{ name: "getStarted" }] })

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("does not bounce a logout that reset the stack without lowering the lock", async () => {
    /** Three wrong PINs log the user out and reset the stack themselves, never unlocking.
     *  A retry exists to finish a pop, not to route that session through the unlock. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    navigateTo(STACK_AT_BLOCKER)

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("lands a retry on the blocker once the unlock it waited for has run", async () => {
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo(STACK_WITH_SCREEN_ABOVE)

    expect(mockReset).toHaveBeenCalledWith(RESET_TO_PRIMARY)
  })

  it("routes a retry through the unlock when the lock is still up", async () => {
    /** Where a reset lands is the lock's call, not the trigger's. Deriving it from the
     *  trigger let a retry land on Primary with the lock raised, and the user reached the
     *  app without ever entering a PIN. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    navigateTo(STACK_WITH_SCREEN_ABOVE)

    expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK)
  })

  it("routes a retry the armed gate itself set off through the unlock", async () => {
    /** The gate is mounted under the unlock screen, so a locked migration resumes and
     *  navigates while the PIN pad is still up and empty. That navigation is what runs the
     *  pending retry, which used to tear the unlock down and land on Primary. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())
    expect(mockReset).not.toHaveBeenCalled()

    navigateTo(STACK_WITH_GATE_SCREEN_OVER_UNLOCK)

    expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK)
    expect(screen.getByTestId("lock-state").props.children).toBe("locked")
  })

  it("does not preserve a gate screen above the unlock, which would skip the PIN", async () => {
    /** The unlock outranks the allowance: anything stacked over it is reachable without a
     *  PIN. The gate opens the screen again from the mount the unlock returns to. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    navigateTo(STACK_WITH_GATE_SCREEN_OVER_UNLOCK)

    expect(mockReset).toHaveBeenCalledTimes(1)
    expect(mockReset.mock.calls[0][0].routes).toHaveLength(1)
  })

  it("does not come back for a reset the arming had already declined", async () => {
    /** A cold start has no blocker in its stack at all, so there is nothing to pop and no
     *  reason to keep watching for the unlock to end. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_COLD_START_UNLOCK

    renderWrapper(<UnlockProbe />)

    unlock()
    navigateTo(STACK_WITH_SCREEN_ABOVE)

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("drops a deferral the kill-switch outlived, rather than spending it on re-arming", async () => {
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    const { rerender } = renderWrapper(<UnlockProbe />)
    const rerenderWrapper = () =>
      rerender(
        <NavigationContainerWrapper>
          <UnlockProbe />
        </NavigationContainerWrapper>,
      )

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    /** The kill-switch hides the gate, and the user gets on with the unlocked app. */
    mockBlockerVisible = false
    rerenderWrapper()
    unlock()
    navigateTo(STACK_AT_BLOCKER)

    /** Re-armed later, with nothing above the blocker, so nothing is owed. */
    mockBlockerVisible = true
    rerenderWrapper()
    expect(mockReset).not.toHaveBeenCalled()

    /** The migration deeplink the armed gate allows through opens. A deferral left over
     *  from the kill-switched round would pop it right back off. */
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "accountMigrationEntry" }],
    })

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("keeps the migration entry the armed gate lets through, and pops what is under it", async () => {
    /** The one deeplink the gate allows can only land after the gate armed, so a retry
     *  finishing an older job must leave it alone. Returning early instead abandoned the
     *  pop, and the pre-arming screen underneath stayed reachable by back-navigation over
     *  a closed account. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo({
      index: 2,
      routes: [
        { name: "Primary" },
        { name: "scanningQRCode" },
        { name: "accountMigrationEntry" },
      ],
    })

    expect(mockReset).toHaveBeenCalledWith({
      index: 1,
      routes: [{ name: "Primary" }, { name: "accountMigrationEntry" }],
    })
  })

  it("keeps a screen the armed gate opened itself, not just the deeplink entry", async () => {
    /** The gate navigates to contact support and to the checkpoint steps, never to the
     *  entry, so an allowance naming the entry alone popped the gate's own choice back off
     *  and left it to navigate there again from a fresh mount. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo(STACK_WITH_GATE_SCREEN_ABOVE)

    expect(mockReset).toHaveBeenCalledWith({
      index: 1,
      routes: [{ name: "Primary" }, GATE_CONTACT_SUPPORT_ROUTE],
    })
  })

  it("carries the preserved screen's params, so it reopens on the same case", async () => {
    /** The support screen reads its reason and origin from the params; dropping them would
     *  land the user on a blank ticket. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo(STACK_WITH_GATE_SCREEN_ABOVE)

    expect(mockReset.mock.calls[0][0].routes[1].params).toEqual(
      GATE_CONTACT_SUPPORT_ROUTE.params,
    )
  })

  it("pops everything above the blocker when the gate arms, migration screens included", async () => {
    /** Arming has no allowance to make: whatever is on the stack was opened before the gate
     *  existed, a migration screen reached from Settings included. */
    mockRootState = {
      index: 1,
      routes: [{ name: "Primary" }, GATE_CHECKPOINT_ROUTE],
    }

    const { rerender } = renderWrapper(<UnlockProbe />)

    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )

    mockBlockerVisible = true
    rerender(
      <NavigationContainerWrapper>
        <UnlockProbe />
      </NavigationContainerWrapper>,
    )

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_PRIMARY))
  })

  it("does not remount a gate screen that already sits on the blocker", async () => {
    /** Preserving it would lay down the stack that is already there. Dispatching that
     *  anyway remounts the screen and restarts whatever it had in flight, and the transfer
     *  step is the worst place for that. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo({ index: 1, routes: [{ name: "Primary" }, GATE_CHECKPOINT_ROUTE] })

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("spends the deferral on the gate screen, rather than saving it for what comes next", async () => {
    /** The dollar transfer the gate opens is not a migration route, so a deferral still
     *  armed when the user taps Transfer would reset the conversion away mid-flow. */
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    unlock()
    navigateTo(STACK_WITH_GATE_SCREEN_ABOVE)
    expect(mockReset).toHaveBeenCalledTimes(1)

    navigateTo({
      index: 2,
      routes: [
        { name: "Primary" },
        GATE_CONTACT_SUPPORT_ROUTE,
        { name: "conversionDetails" },
      ],
    })

    expect(mockReset).toHaveBeenCalledTimes(1)
  })

  it("stops retrying once the kill-switch hides the blocker", async () => {
    mockBlockerVisible = true
    mockRootState = STACK_AT_RESUME_UNLOCK

    const { rerender } = renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())

    mockBlockerVisible = false
    rerender(
      <NavigationContainerWrapper>
        <UnlockProbe />
      </NavigationContainerWrapper>,
    )
    unlock()
    navigateTo(STACK_WITH_SCREEN_ABOVE)

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("treats the Settings PIN screen as no unlock at all", async () => {
    /** Settings pushes the same route to SET a PIN while the app is already unlocked, so
     *  the purpose decides; reading the name alone would strand the reset behind it. */
    mockRootState = STACK_AT_SETTINGS_PIN
    const { rerender } = renderWrapper(<UnlockProbe />)

    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )

    mockBlockerVisible = true
    rerender(
      <NavigationContainerWrapper>
        <UnlockProbe />
      </NavigationContainerWrapper>,
    )

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_PRIMARY))
  })

  it("judges the route the user is looking at, not the last one on the stack", async () => {
    /** A reset can leave the focus somewhere other than the tail, and an unlock the user
     *  cannot see is not one to wait for. */
    mockBlockerVisible = true
    mockRootState = {
      index: 0,
      routes: [
        { name: "Primary" },
        { name: "pin", params: { screenPurpose: PinScreenPurpose.AuthenticatePin } },
      ],
    }

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK))
  })

  it("resets in a session that signs in without ever unlocking", async () => {
    /** Signing in from getStarted lands on Primary without touching an unlock screen, so
     *  the lock state stays raised for the whole session and the reset must not wait on it.
     *  It routes through the unlock entry, which releases that lock on the way past. */
    mockBlockerVisible = true

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK))
  })

  it("does not reset a second time on a later unlock, when nothing was waiting", async () => {
    /** The reset already ran when the gate armed. A resume lock and unlock over a screen
     *  the gate itself opened must not throw that screen away. */
    mockBlockerVisible = true

    renderWrapper(<UnlockProbe />)

    await waitFor(() => expect(mockReset).toHaveBeenCalledTimes(1))

    mockRootState = STACK_WITH_SCREEN_ABOVE
    unlock()

    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    expect(mockReset).toHaveBeenCalledTimes(1)
  })

  it("leaves a stack with nothing above the blocker alone, rather than remounting it", async () => {
    mockRootState = STACK_AT_BLOCKER
    const { rerender } = renderWrapper(<UnlockProbe />)

    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )

    mockBlockerVisible = true
    rerender(
      <NavigationContainerWrapper>
        <UnlockProbe />
      </NavigationContainerWrapper>,
    )

    expect(mockReset).not.toHaveBeenCalled()
  })

  it("leaves the stack alone when the container has no state to read", async () => {
    /** Nothing proven either way: neither an unlock to protect nor a route to pop. */
    mockBlockerVisible = true
    mockRootState = undefined

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(screen.getByTestId("child")).toBeTruthy())
    expect(mockReset).not.toHaveBeenCalled()
  })

  it("resets from onReady when the effect ran before the container was ready", async () => {
    mockBlockerVisible = true
    mockIsReady = false

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(screen.getByTestId("child")).toBeTruthy())
    expect(mockReset).not.toHaveBeenCalled()

    mockIsReady = true
    act(() => mockOnReady?.())

    expect(mockReset).toHaveBeenCalledWith(RESET_TO_UNLOCK)
  })

  it("takes no armed action while the blocker is hidden (incl. the kill-switch case)", async () => {
    /** useMigrationBlocker returns isVisible=false both when the gate is not armed and when
     *  the kill-switch hides an armed gate. The wrapper keys the stack reset AND the deeplink
     *  drop on that same visibility, so neither fires here: payment deeplinks keep flowing. */
    mockBlockerVisible = false

    renderWrapper(<Text testID="child">child</Text>)

    await waitFor(() => expect(screen.getByTestId("child")).toBeTruthy())
    act(() => mockOnReady?.())
    expect(mockReset).not.toHaveBeenCalled()
  })

  it("resets to Primary (no re-prompt) when the gate arms after the app is already unlocked", async () => {
    const { rerender } = renderWrapper(<UnlockProbe />)

    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    expect(mockReset).not.toHaveBeenCalled()

    mockBlockerVisible = true
    rerender(
      <NavigationContainerWrapper>
        <UnlockProbe />
      </NavigationContainerWrapper>,
    )

    await waitFor(() => expect(mockReset).toHaveBeenCalledWith(RESET_TO_PRIMARY))
  })
})

const PAYMENT_DEEPLINK = "lightning://lnbc1payment"
const MIGRATION_DEEPLINK = "blink://account-migration"

/** Subscribes to the container's linking the way the real container does on mount, and
 *  hands back the url handler the wrapper registered with the OS. */
const subscribeToLinks = () => {
  const listener = jest.fn()
  mockLinking?.subscribe?.(listener)
  const handler = jest.mocked(Linking.addEventListener).mock.calls.at(-1)?.[1]
  if (!handler) throw new Error("the wrapper registered no url handler")
  return { listener, receive: (url: string) => act(() => handler({ url })) }
}

const rerenderWrapper = (
  rendered: ReturnType<typeof render>,
  children: React.ReactNode,
) =>
  rendered.rerender(<NavigationContainerWrapper>{children}</NavigationContainerWrapper>)

describe("NavigationContainerWrapper two-factor gate", () => {
  let consoleLogSpy: jest.SpyInstance
  beforeAll(() => {
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {})
  })
  afterAll(() => consoleLogSpy.mockRestore())

  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockTwoFactorGateActive = false
    mockTwoFactorStartPreparing = false
    mockTwoFactorStartPending = false
    mockTwoFactorPromptOwed = true
    mockIsReady = true
    mockOnReady = undefined
    mockOnStateChange = undefined
    mockLinking = undefined
    mockRootState = STACK_AT_BLOCKER
    mockIsAccountRegistryLoading = false
  })

  /** The gate stands in only for a start it is owed, which is pending meanwhile. */
  const armGateOverPendingStart = (rendered: ReturnType<typeof render>) => {
    mockTwoFactorStartPending = true
    armGate(rendered)
  }

  /** Renders with the lock already lowered, as it is for everything but a cold start. */
  const renderUnlocked = async () => {
    const rendered = renderWrapper(<UnlockProbe />)
    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    return rendered
  }

  const armGate = (rendered: ReturnType<typeof render>) => {
    mockTwoFactorGateActive = true
    rerenderWrapper(rendered, <UnlockProbe />)
  }

  it("holds a payment link while a prompt holds the session start and opens it once the start is taken, letting the migration entry through meanwhile", async () => {
    mockTwoFactorStartPending = true
    mockTwoFactorGateActive = true
    const rendered = renderWrapper(<UnlockProbe />)
    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    receive(MIGRATION_DEEPLINK)
    expect(listener).toHaveBeenCalledWith(MIGRATION_DEEPLINK)

    mockTwoFactorStartPending = false
    mockTwoFactorGateActive = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** The countdown modal, and the flow it opened, hold the start without the gate. */
  it("holds a payment link while the countdown modal holds the session start", async () => {
    mockTwoFactorStartPending = true
    const rendered = await renderUnlocked()
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)

    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  /** The home takes a start that owes nothing only once it is focused and clear of
   *  other modals, which can be the whole session; nothing is shown for it meanwhile. */
  it("lets a payment link through while a pending start owes no prompt", async () => {
    mockTwoFactorStartPending = true
    mockTwoFactorPromptOwed = false
    const rendered = await renderUnlocked()
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)

    expect(listener).toHaveBeenCalledWith(PAYMENT_DEEPLINK)
  })

  it("drops a payment link while the blocker is up, which never lets the home back", async () => {
    mockBlockerVisible = true
    const rendered = renderWrapper(<UnlockProbe />)
    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)
    mockBlockerVisible = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  it("replays a queued migration link through the prompts, as it lets a live one through", async () => {
    const rendered = renderWrapper(<UnlockProbe />)
    const { receive } = subscribeToLinks()
    receive(MIGRATION_DEEPLINK)
    expect(Linking.openURL).not.toHaveBeenCalled()

    armGateOverPendingStart(rendered)
    unlock()

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(MIGRATION_DEEPLINK))
  })

  /** The accepted code ends the prompt while the key's backup is still up; a link let
   *  through then could close it before the key is kept. */
  it("keeps holding a link the prompt held while the key's backup is open, after the prompt ends", async () => {
    mockTwoFactorStartPending = true
    const rendered = await renderUnlocked()
    rerenderWrapper(rendered, <UnlockProbe />)
    const { receive } = subscribeToLinks()
    receive(PAYMENT_DEEPLINK)
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationBackup" }],
    })
    /** The unlock that covers the backup on a return from the background. */
    navigateTo({
      index: 2,
      routes: [
        { name: "Primary" },
        { name: "totpRegistrationBackup" },
        { name: "authenticationCheck" },
      ],
    })

    mockTwoFactorStartPending = false
    rerenderWrapper(rendered, <UnlockProbe />)
    await waitFor(() => expect(screen.getByTestId("lock-state")).toBeTruthy())
    expect(Linking.openURL).not.toHaveBeenCalled()

    navigateTo(STACK_AT_BLOCKER)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** A link to a screen below the backup, the home among them, would close it before
   *  the key is kept: a fresh one waits for the backup to be left. */
  it("holds a link that arrives while the key's backup is open, and opens it once left", async () => {
    await renderUnlocked()
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationBackup" }],
    })
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    navigateTo(STACK_AT_BLOCKER)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** The code's answer brings up the backup only while the code screen is there: a
   *  link that popped it to the home first would leave the key with no backup. */
  it("holds a link that arrives while a code is checked, and opens it once the check is answered", async () => {
    await renderUnlocked()
    navigateTo({
      index: 1,
      routes: [
        { name: "Primary" },
        { name: "totpRegistrationValidate", params: { isChecking: true } },
      ],
    })
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    navigateTo({
      index: 1,
      routes: [
        { name: "Primary" },
        { name: "totpRegistrationValidate", params: { isChecking: false } },
      ],
    })

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** Before a code is sent no authenticator is on, and a link costs only the progress. */
  it("opens a link that arrives on the code screen before a code is sent", async () => {
    await renderUnlocked()
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationValidate" }],
    })
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)

    expect(listener).toHaveBeenCalledWith(PAYMENT_DEEPLINK)
  })

  /** The migration link passes the prompts, but not the key's backup: it waits like any
   *  other, once, rather than going round between the queue and the listener. */
  it("holds the migration link while the key's backup is open, and opens it once left", async () => {
    await renderUnlocked()
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationBackup" }],
    })
    const { listener, receive } = subscribeToLinks()

    receive(MIGRATION_DEEPLINK)
    await act(async () => {})
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    navigateTo(STACK_AT_BLOCKER)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(MIGRATION_DEEPLINK))
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  /** The done screen takes the backup's place once the key is kept. */
  it("opens a link on the screen that follows the key's backup", async () => {
    await renderUnlocked()
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationDone" }],
    })
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)

    expect(listener).toHaveBeenCalledWith(PAYMENT_DEEPLINK)
  })

  it("keeps a link that waited only for the unlock until the key's backup is left", async () => {
    const rendered = renderWrapper(<UnlockProbe />)
    const { receive } = subscribeToLinks()
    receive(PAYMENT_DEEPLINK)
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationBackup" }],
    })

    unlock()
    rerenderWrapper(rendered, <UnlockProbe />)
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    expect(Linking.openURL).not.toHaveBeenCalled()

    navigateTo(STACK_AT_BLOCKER)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** A registration opened from the settings owes no prompt: a link that waited only
   *  for the unlock opens with it, as on any other screen. */
  it("opens a link that waited only for the unlock over an open registration", async () => {
    const rendered = renderWrapper(<UnlockProbe />)
    const { receive } = subscribeToLinks()
    receive(PAYMENT_DEEPLINK)
    navigateTo({
      index: 1,
      routes: [{ name: "Primary" }, { name: "totpRegistrationInitiate" }],
    })
    expect(Linking.openURL).not.toHaveBeenCalled()

    unlock()
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  it("holds a link while the session start is still being decided, and opens it once it is", async () => {
    mockTwoFactorStartPreparing = true
    const rendered = renderWrapper(<UnlockProbe />)
    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    mockTwoFactorStartPreparing = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() => expect(Linking.openURL).toHaveBeenCalledWith(PAYMENT_DEEPLINK))
  })

  /** blink-wip#2271: a bulletin's link and a push's both come in like any other link. */
  it("passes a bulletin's card/add-funds link straight to navigation once unlocked", async () => {
    const rendered = await renderUnlocked()
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive("blink://card/add-funds")

    expect(listener).toHaveBeenCalledWith("blink://card/add-funds")
  })

  it("keeps a push's card/add-funds link that arrives while locked, and opens it after the unlock", async () => {
    renderWrapper(<UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive("blink:/card/add-funds")
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    unlock()

    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith("blink:/card/add-funds"),
    )
  })

  /** Until the accounts are read, the card gate can't tell a custodial account from
   *  another and would drop a card link for good, so it waits for them. */
  it("holds a card link that arrives while the accounts load, and opens it once they have", async () => {
    const rendered = await renderUnlocked()
    mockIsAccountRegistryLoading = true
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive("blink://card/add-funds")
    expect(listener).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()

    mockIsAccountRegistryLoading = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith("blink://card/add-funds"),
    )
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  it("keeps a card link that waited for the unlock until the accounts are read", async () => {
    mockIsAccountRegistryLoading = true
    const rendered = renderWrapper(<UnlockProbe />)
    const { receive } = subscribeToLinks()
    receive("blink:/card/add-funds")

    unlock()
    await waitFor(() =>
      expect(screen.getByTestId("lock-state").props.children).toBe("unlocked"),
    )
    expect(Linking.openURL).not.toHaveBeenCalled()

    mockIsAccountRegistryLoading = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith("blink:/card/add-funds"),
    )
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  it("keeps a cold start's card link until the accounts are read", async () => {
    mockIsAccountRegistryLoading = true
    jest.mocked(Linking.getInitialURL).mockResolvedValueOnce("blink://card/add-funds")
    const rendered = await renderUnlocked()
    await act(async () => {
      await mockLinking?.getInitialURL?.()
    })
    expect(Linking.openURL).not.toHaveBeenCalled()

    mockIsAccountRegistryLoading = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith("blink://card/add-funds"),
    )
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
  })

  it("lets a link outside the card through while the accounts load", async () => {
    const rendered = await renderUnlocked()
    mockIsAccountRegistryLoading = true
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive(PAYMENT_DEEPLINK)

    expect(listener).toHaveBeenCalledWith(PAYMENT_DEEPLINK)
  })

  /** The newest link is the one the user asked for last, as with any queued link. */
  it("drops a card link still waiting for the accounts once a newer link opens", async () => {
    const rendered = await renderUnlocked()
    mockIsAccountRegistryLoading = true
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive("blink://card/add-funds")
    receive(PAYMENT_DEEPLINK)
    expect(listener).toHaveBeenCalledWith(PAYMENT_DEEPLINK)

    mockIsAccountRegistryLoading = false
    rerenderWrapper(rendered, <UnlockProbe />)
    await act(async () => {})

    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  /** The migration link passes the two-factor prompts, which hold any other link; a
   *  card link they hold keeps waiting for them, the accounts or not. */
  it("keeps a card link the two-factor prompts hold as well when the migration link opens", async () => {
    mockTwoFactorStartPending = true
    mockTwoFactorGateActive = true
    mockIsAccountRegistryLoading = true
    const rendered = await renderUnlocked()
    rerenderWrapper(rendered, <UnlockProbe />)
    const { listener, receive } = subscribeToLinks()

    receive("blink://card/add-funds")
    receive(MIGRATION_DEEPLINK)
    expect(listener).toHaveBeenCalledWith(MIGRATION_DEEPLINK)

    mockTwoFactorStartPending = false
    mockTwoFactorGateActive = false
    mockIsAccountRegistryLoading = false
    rerenderWrapper(rendered, <UnlockProbe />)

    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith("blink://card/add-funds"),
    )
  })
})

describe("NavigationContainerWrapper card links", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockBlockerVisible = false
    mockLinking = undefined
    mockIsAccountRegistryLoading = false
    mockIsSelfCustodial = false
    mockIsCustodialAccountConfirmed = true
  })

  afterAll(() => {
    mockIsSelfCustodial = false
    mockIsCustodialAccountConfirmed = true
  })

  const resolveLink = (path: string) =>
    mockLinking?.getStateFromPath?.(path, mockLinking.config)

  /** The card exists in custodial mode only: unless the account is known to be
   *  custodial, nothing of it opens, from a link either, as the home already shows
   *  nothing of it there. */
  const CARD_PATHS = [
    "card",
    "card/details",
    "card/onboarding",
    "card/onboarding/approved",
    "/card/onboarding",
  ]
  CARD_PATHS.forEach((path) =>
    it(`opens nothing at ${path} in non-custodial mode`, () => {
      mockIsCustodialAccountConfirmed = false
      mockIsSelfCustodial = true
      renderWrapper(<Text>child</Text>)

      expect(mockLinking?.getStateFromPath).toBeDefined()
      expect(resolveLink(path)).toBeUndefined()
    }),
  )

  /** Right after a switch to a self-custodial account, or with no mnemonic, the wallet
   *  is Unavailable and `isSelfCustodial` reads false while the outgoing custodial
   *  session can still be authed. Live and queued links both resolve here. */
  it("opens nothing at a card link while the self-custodial wallet is unavailable", () => {
    mockIsCustodialAccountConfirmed = false
    mockIsSelfCustodial = false
    renderWrapper(<Text>child</Text>)

    expect(resolveLink("card/onboarding")).toBeUndefined()
  })

  /** A persisted self-custodial selection that the loaded registry no longer holds
   *  reads as a custodial placeholder in `useActiveWallet`; the account is not known to
   *  be custodial, so the link stays closed. */
  it("opens nothing at a card link when the selection matches no loaded account", () => {
    mockIsCustodialAccountConfirmed = false
    mockIsSelfCustodial = false
    renderWrapper(<Text>child</Text>)

    expect(resolveLink("card/onboarding")).toBeUndefined()
  })

  it("opens the card link again once the account is confirmed custodial", () => {
    mockIsCustodialAccountConfirmed = false
    const rendered = renderWrapper(<Text>child</Text>)
    expect(resolveLink("card/onboarding")).toBeUndefined()

    mockIsCustodialAccountConfirmed = true
    rerenderWrapper(rendered, <Text>child</Text>)

    expect(resolveLink("card/onboarding")).toMatchObject({
      routes: [expect.objectContaining({ name: "cardOnboardingWelcomeScreen" })],
    })
  })

  it("still opens the links outside the card in non-custodial mode", () => {
    mockIsCustodialAccountConfirmed = false
    mockIsSelfCustodial = true
    renderWrapper(<Text>child</Text>)

    expect(resolveLink("settings")).toMatchObject({
      routes: [expect.objectContaining({ name: "settings" })],
    })
  })

  it("opens the card links in custodial mode", () => {
    renderWrapper(<Text>child</Text>)

    expect(resolveLink("card/onboarding")).toMatchObject({
      routes: [expect.objectContaining({ name: "cardOnboardingWelcomeScreen" })],
    })
  })
})
