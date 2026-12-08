import { useCallback, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"

import {
  useLanguageLazyQuery,
  useLanguageQuery,
  useUserUpdateLanguageMutation,
} from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  chosenCustodialLanguage,
  withPhoneLanguageSent,
} from "@app/store/persistent-state/phone-language-sent"
import { AccountType } from "@app/types/wallet"
import { reportError } from "@app/utils/error-logging"
import { IsCurrent, languageWrites } from "@app/utils/language-writes"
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
 * was sent for the member is a pick. The cached language only says a sync may be due:
 * core is asked first, and nothing is sent when it can't be.
 *
 * A pick asked for meanwhile wins: a sync waits for the write before it and stops once a
 * pick comes after it. A sync asked for while one runs is run once that one is done,
 * with the phone's language and member of that moment.
 *
 * A language core refuses is not asked for again until the next launch, while a request
 * that never reached it is retried on the next return to the foreground.
 */
export const usePhoneLanguageSync = (): void => {
  const { activeAccount } = useAccountRegistry()
  const isSelfCustodial = activeAccount?.type === AccountType.SelfCustodial
  const isAuthed = useIsAuthed()
  const isCustodialSession = isAuthed && !isSelfCustodial
  const { persistentState, updateState } = usePersistentStateContext()

  const { data } = useLanguageQuery({
    fetchPolicy: "cache-first",
    skip: !isCustodialSession,
  })
  const [readLanguage] = useLanguageLazyQuery({ fetchPolicy: "network-only" })
  const [updateLanguage] = useUserUpdateLanguageMutation()
  const guard = useInFlightGuard()
  const refusedRef = useRef(new Set<string>())
  const isAskedAgainRef = useRef(false)

  /** Bumped on each return to the foreground, which re-reads the phone's language and
   *  re-runs a sync that failed. Nothing renders from it. */
  const [foregroundCount, setForegroundCount] = useState(0)
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (status) => {
      if (status === "active") setForegroundCount((count) => count + 1)
    })
    return () => subscription.remove()
  }, [])

  const cached = data?.me
  const userId = cached?.id
  const phoneLanguage = detectDefaultLocale()

  /** What a sync aims at as of the last render. Read again after each wait, since the
   *  member, the phone's language or what was sent can move meanwhile. */
  const latestRef = useRef({ userId, phoneLanguage, persistentState })
  latestRef.current = { userId, phoneLanguage, persistentState }

  const isCachedOnDefault = Boolean(
    cached && chosenCustodialLanguage(persistentState, cached) === "DEFAULT",
  )
  const isSyncMaybeDue = isCachedOnDefault && cached?.language !== phoneLanguage

  /** Asks core where the member stands, and sends the phone's language only while core
   *  still reads as Default for them. Records it only while no pick or other member came
   *  in meanwhile. */
  const syncOnce = useCallback(
    async (isCurrent: IsCurrent) => {
      const { data: fresh, error } = await readLanguage()
      if (error) throw error
      const me = fresh?.me
      if (!me) return
      const latest = latestRef.current
      const isStillWanted = me.id === latest.userId && isCurrent()
      if (!isStillWanted) return

      const request = `${me.id}:${latest.phoneLanguage}`
      const isOnDefault =
        chosenCustodialLanguage(latest.persistentState, me) === "DEFAULT"
      const isDue = isOnDefault && me.language !== latest.phoneLanguage
      const isToSend = isDue && !refusedRef.current.has(request)
      if (!isToSend) return

      const { data: result } = await updateLanguage({
        variables: { input: { language: latest.phoneLanguage } },
      })
      const payload = result?.userUpdateLanguage
      if (!payload) return
      if (payload.errors.length > 0) {
        refusedRef.current.add(request)
        reportError("phone language sync", new Error(payload.errors[0].message))
        return
      }

      const isStillTheirs = isCurrent() && latestRef.current.userId === me.id
      if (!isStillTheirs) return
      updateState(
        (prev) => prev && withPhoneLanguageSent(prev, me.id, latest.phoneLanguage),
      )
    },
    [readLanguage, updateLanguage, updateState],
  )

  /** One sync at a time; one asked for meanwhile runs once more after it. */
  const sync = useCallback(async () => {
    if (guard.isRunning()) {
      isAskedAgainRef.current = true
      return
    }
    await guard.run(async () => {
      do {
        isAskedAgainRef.current = false
        try {
          await languageWrites.writePhoneLanguage(syncOnce)
        } catch (err) {
          reportError("phone language sync", err)
        }
      } while (isAskedAgainRef.current)
    })
  }, [guard, syncOnce])

  useEffect(() => {
    if (!isSyncMaybeDue) return
    if (refusedRef.current.has(`${userId}:${phoneLanguage}`)) return
    sync()
  }, [isSyncMaybeDue, userId, phoneLanguage, foregroundCount, sync])
}
