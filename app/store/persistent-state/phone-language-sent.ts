import { PersistentState } from "./state-migrations"

type CustodialLanguage = { id: string; language: string }

/**
 * The phone's language the app sent core for a member on Default. Core keeps a single
 * language per member and writes their notifications in it, so the app sends the phone's
 * while they follow the phone. Recording what was sent is what keeps that apart from a
 * pick: core holding exactly it means the member is still on Default.
 */
export const getPhoneLanguageSent = (
  state: PersistentState,
  userId: string,
): string | null => state.phoneLanguageSentByUserId?.[userId] ?? null

export const withPhoneLanguageSent = (
  state: PersistentState,
  userId: string,
  language: string,
): PersistentState => ({
  ...state,
  phoneLanguageSentByUserId: {
    ...state.phoneLanguageSentByUserId,
    [userId]: language,
  },
})

/** A pick replaces Default, so what was sent no longer stands for it. */
export const withoutPhoneLanguageSent = (
  state: PersistentState,
  userId: string,
): PersistentState => {
  const sent = state.phoneLanguageSentByUserId
  if (!sent?.[userId]) return state
  const { [userId]: _sent, ...others } = sent
  return { ...state, phoneLanguageSentByUserId: others }
}

/** The language as the member chose it: Default while core holds none, or holds the
 *  phone's language sent for them, and otherwise the language they picked. */
export const chosenCustodialLanguage = (
  state: PersistentState,
  { id, language }: CustodialLanguage,
): string => {
  const isOnDefault =
    !language || language === "DEFAULT" || language === getPhoneLanguageSent(state, id)
  return isOnDefault ? "DEFAULT" : language
}
