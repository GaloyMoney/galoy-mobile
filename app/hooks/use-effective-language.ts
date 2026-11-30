import { useCallback } from "react"

import { useLanguageQuery, useUserUpdateLanguageMutation } from "@app/graphql/generated"
import { useIsAuthed } from "@app/graphql/is-authed-context"
import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  chosenCustodialLanguage,
  getPhoneLanguageSent,
  withoutPhoneLanguageSent,
} from "@app/store/persistent-state/phone-language-sent"
import {
  getSelfCustodialLanguage,
  withSelfCustodialLanguage,
} from "@app/store/persistent-state/self-custodial-language"
import { AccountType } from "@app/types/wallet"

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
  const userId = me?.id
  const hasPhoneLanguageSent = Boolean(
    userId && getPhoneLanguageSent(persistentState, userId),
  )

  const setLanguageSelfCustodial = useCallback(
    async (language: string) => {
      updateState((prev) => prev && withSelfCustodialLanguage(prev, language))
    },
    [updateState],
  )

  const setLanguageCustodial = useCallback(
    async (language: string) => {
      const { data: result } = await updateLanguageMutation({
        variables: { input: { language } },
      })
      const isSaved = result?.userUpdateLanguage.errors.length === 0
      if (!isSaved || !userId || !hasPhoneLanguageSent) return
      updateState((prev) => prev && withoutPhoneLanguageSent(prev, userId))
    },
    [updateLanguageMutation, updateState, userId, hasPhoneLanguageSent],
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
