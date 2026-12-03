import { useCallback } from "react"

import { useLanguageQuery, useUserUpdateLanguageMutation } from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  chosenCustodialLanguage,
  withoutPhoneLanguageSent,
} from "@app/store/persistent-state/phone-language-sent"
import {
  getSelfCustodialLanguage,
  withSelfCustodialLanguage,
} from "@app/store/persistent-state/self-custodial-language"
import { AccountType } from "@app/types/wallet"
import { languageWrites } from "@app/utils/language-writes"

import { useAccountRegistry } from "./use-account-registry"

type EffectiveLanguageReturn = {
  language: string
  setLanguage: (language: string) => Promise<void>
  loading: boolean
}

export const useEffectiveLanguage = (): EffectiveLanguageReturn => {
  const { activeAccount } = useAccountRegistry()
  const isSelfCustodial = activeAccount?.type === AccountType.SelfCustodial

  const isAuthed = useIsAuthed()
  const { persistentState, updateState } = usePersistentStateContext()

  const { data, loading: queryLoading } = useLanguageQuery({
    fetchPolicy: "cache-first",
    skip: !isAuthed || isSelfCustodial,
  })
  const [updateLanguageMutation, { loading: mutationLoading }] =
    useUserUpdateLanguageMutation()

  const me = data?.me

  const setLanguageSelfCustodial = useCallback(
    async (language: string) => {
      updateState((prev) => prev && withSelfCustodialLanguage(prev, language))
    },
    [updateState],
  )

  /** A pick takes its turn with the phone-language sync and supersedes it. Once core
   *  saved it, what was sent for the member no longer stands for Default, whether or not
   *  anything was sent, and even if it's the same language. */
  const setLanguageCustodial = useCallback(
    (language: string) =>
      languageWrites.writePick(async () => {
        const { data: result } = await updateLanguageMutation({
          variables: { input: { language } },
        })
        const payload = result?.userUpdateLanguage
        const isSaved = payload?.errors.length === 0
        const pickedBy = isSaved ? payload?.user?.id : undefined
        if (!pickedBy) return
        updateState((prev) => prev && withoutPhoneLanguageSent(prev, pickedBy))
      }),
    [updateLanguageMutation, updateState],
  )

  if (isSelfCustodial) {
    return {
      language: getSelfCustodialLanguage(persistentState),
      setLanguage: setLanguageSelfCustodial,
      loading: false,
    }
  }

  return {
    language: me ? chosenCustodialLanguage(persistentState, me) : "DEFAULT",
    setLanguage: setLanguageCustodial,
    loading: queryLoading || mutationLoading,
  }
}
