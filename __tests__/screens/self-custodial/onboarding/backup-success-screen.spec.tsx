import { it } from "@jest/globals"
import React from "react"
import { render, act } from "@testing-library/react-native"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { i18nObject } from "@app/i18n/i18n-util"

import {
  SUCCESS_SHORT_HOLD_MS,
  successScreenExitMs,
} from "@app/components/success-screen"
import { BackupSuccessScreen } from "@app/screens/self-custodial/onboarding/backup-success-screen"
import { ContextForScreen } from "../../helper"
import { flushEffects } from "../../../helpers/flush-effects"

const mockClearCheckpoint = jest.fn()
jest.mock("@app/screens/account-migration/hooks", () => ({
  ...jest.requireActual("@app/screens/account-migration/hooks"),
  useMigrationCheckpoint: () => ({
    clearCheckpoint: mockClearCheckpoint,
  }),
}))

const mockDispatch = jest.fn()
type BeforeRemoveEvent = {
  data: { action: { type: string } }
  preventDefault: () => void
}
let mockBeforeRemove: ((event: BeforeRemoveEvent) => void) | null = null
const mockAddListener = jest.fn(
  (_name: string, listener: (event: BeforeRemoveEvent) => void) => {
    mockBeforeRemove = listener
    return () => {
      mockBeforeRemove = null
    }
  },
)
const mockRouteParams = jest.fn<
  { reBackup?: boolean; message?: string } | undefined,
  []
>()
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ dispatch: mockDispatch, addListener: mockAddListener }),
  useRoute: () => ({ params: mockRouteParams() }),
  CommonActions: {
    reset: (config: { index: number; routes: Array<{ name: string }> }) => ({
      type: "RESET",
      payload: config,
    }),
  },
}))

loadLocale("en")
const LL = i18nObject("en")

const SUCCESS_DELAY = successScreenExitMs(SUCCESS_SHORT_HOLD_MS)

describe("BackupSuccessScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRouteParams.mockReturnValue(undefined)
    mockBeforeRemove = null
  })

  it("renders success message", async () => {
    const { getByText } = render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )

    expect(getByText(LL.BackupScreen.ManualBackup.Success.title())).toBeTruthy()
    await flushEffects()
  })

  it("renders generic success copy when reBackup param is true", async () => {
    mockRouteParams.mockReturnValue({ reBackup: true })

    const { getByText, queryByText } = render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )

    expect(getByText(LL.common.success())).toBeTruthy()
    expect(queryByText(LL.BackupScreen.ManualBackup.Success.title())).toBeNull()
    await flushEffects()
  })

  it("uses the caller-supplied message when provided, regardless of reBackup", async () => {
    mockRouteParams.mockReturnValue({
      reBackup: true,
      message: LL.BackupScreen.ManualBackup.Success.testSuccess(),
    })

    const { getByText, queryByText } = render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )

    expect(getByText(LL.BackupScreen.ManualBackup.Success.testSuccess())).toBeTruthy()
    expect(queryByText(LL.common.success())).toBeNull()
    await flushEffects()
  })

  it("falls back to onboarding copy when neither reBackup nor message are set", async () => {
    mockRouteParams.mockReturnValue({})

    const { getByText } = render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )

    expect(getByText(LL.BackupScreen.ManualBackup.Success.title())).toBeTruthy()
    await flushEffects()
  })

  it("renders without crashing", async () => {
    const { toJSON } = render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )

    expect(toJSON()).toBeTruthy()
    await flushEffects()
  })

  it("holds the screen 2 s after the badge settles and then navigates home", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )
    await flushEffects()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY - 1)
    })
    expect(mockDispatch).not.toHaveBeenCalled()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    jest.useRealTimers()

    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "RESET",
        payload: { index: 0, routes: [{ name: "Primary" }] },
      }),
    )
  })

  it("leaves any pending migration checkpoint untouched", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] })
    render(
      <ContextForScreen>
        <BackupSuccessScreen />
      </ContextForScreen>,
    )
    await flushEffects()

    act(() => {
      jest.advanceTimersByTime(SUCCESS_DELAY)
    })
    jest.useRealTimers()

    expect(mockClearCheckpoint).not.toHaveBeenCalled()
  })
  /** Leaving clears the reset to Primary this screen holds, and every way here lands
   *  with the flow already over: a restore's terms behind it, the account already
   *  active. So the user's back goes home at once instead. */
  describe("on the user's back", () => {
    const HOME_RESET = expect.objectContaining({
      type: "RESET",
      payload: { index: 0, routes: [{ name: "Primary" }] },
    })

    const removeWith = (type: string) => {
      const preventDefault = jest.fn()
      act(() => {
        mockBeforeRemove?.({ data: { action: { type } }, preventDefault })
      })
      return preventDefault
    }

    it.each(["GO_BACK", "POP"])("goes home at once on %s", async (type) => {
      render(
        <ContextForScreen>
          <BackupSuccessScreen />
        </ContextForScreen>,
      )
      await flushEffects()
      mockDispatch.mockClear()

      const preventDefault = removeWith(type)

      expect(preventDefault).toHaveBeenCalledTimes(1)
      expect(mockDispatch).toHaveBeenCalledTimes(1)
      expect(mockDispatch).toHaveBeenCalledWith(HOME_RESET)
    })

    /** The reset it dispatches is a removal too, and so is a logout or a gate: those
     *  go through untouched, or going home would refuse itself. */
    it("lets a removal the app dispatched through", async () => {
      render(
        <ContextForScreen>
          <BackupSuccessScreen />
        </ContextForScreen>,
      )
      await flushEffects()
      mockDispatch.mockClear()

      const preventDefault = removeWith("RESET")

      expect(preventDefault).not.toHaveBeenCalled()
      expect(mockDispatch).not.toHaveBeenCalled()
    })

    it("stops listening once the screen is gone", async () => {
      const { unmount } = render(
        <ContextForScreen>
          <BackupSuccessScreen />
        </ContextForScreen>,
      )
      await flushEffects()

      unmount()

      expect(mockBeforeRemove).toBeNull()
    })
  })
})
