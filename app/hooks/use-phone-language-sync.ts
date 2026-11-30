import { useEffect, useRef, useState } from "react"
import { AppState } from "react-native"

import { useLanguageQuery, useUserUpdateLanguageMutation } from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  chosenCustodialLanguage,
  withPhoneLanguageSent,
} from "@app/store/persistent-state/phone-language-sent"
import { AccountType } from "@app/types/wallet"
import { reportError } from "@app/utils/error-logging"
import { detectDefaultLocale } from "@app/utils/locale-detector"

import { useAccountRegistry } from "./use-account-registry"
import { useInFlightGuard } from "./use-in-flight-guard"

/**
 * Sends core the phone's language while the member's app language is Default, the same
 * way a pick does, so pushes and bulletins come in the language the app shows. Core only
 * learns a language from a pick, so on Default it had none and wrote in English.
 *
 * Sent again whenever the phone's language moves away from what core holds: checked on
 * launch and on each return to the foreground, where a language changed in the phone's
 * settings shows up. A pick is never overwritten, since core holding anything but what
 * was sent for the member is a pick.
 *
 * A language core refuses is not asked for again until the next launch, while a request
 * that never reached it is retried on the next return to the foreground.
 */
export const usePhoneLanguageSync = (): void => {
  const { activeAccount } = useAccountRegistry()
  const isSelfCustodial = activeAccount?.type === AccountType.SelfCustodial
  const isAuthed = useIsAuthed()
  const { persistentState, updateState } = usePersistentStateContext()

  const { data } = useLanguageQuery({
    fetchPolicy: "cache-first",
    skip: !isAuthed || isSelfCustodial,
  })
  const [updateLanguage] = useUserUpdateLanguageMutation()
  const guard = useInFlightGuard()
  const refusedRef = useRef(new Set<string>())

  /** Bumped on each return to the foreground, which re-reads the phone's language and
   *  re-runs a sync that failed. Nothing renders from it. */
  const [foregroundCount, setForegroundCount] = useState(0)
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") setForegroundCount((count) => count + 1)
    })
    return () => subscription.remove()
  }, [])

  const me = data?.me
  const userId = me?.id
  const phoneLanguage = detectDefaultLocale()
  const isOnDefault = Boolean(
    me && chosenCustodialLanguage(persistentState, me) === "DEFAULT",
  )
  const isSyncDue = isOnDefault && me?.language !== phoneLanguage

  useEffect(() => {
    if (!isSyncDue || !userId) return
    const request = `${userId}:${phoneLanguage}`
    if (refusedRef.current.has(request)) return

    guard.run(async () => {
      try {
        const { data: result } = await updateLanguage({
          variables: { input: { language: phoneLanguage } },
        })
        const payload = result?.userUpdateLanguage
        if (!payload) return
        if (payload.errors.length > 0) {
          refusedRef.current.add(request)
          reportError("phone language sync", new Error(payload.errors[0].message))
          return
        }
        updateState((prev) => prev && withPhoneLanguageSent(prev, userId, phoneLanguage))
      } catch (err) {
        reportError("phone language sync", err)
      }
    })
  }, [
    isSyncDue,
    userId,
    phoneLanguage,
    updateLanguage,
    updateState,
    guard,
    foregroundCount,
  ])
}
