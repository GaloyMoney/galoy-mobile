import { readString, saveString } from "@app/utils/storage"

/**
 * Whether this install has told the user that self-custodial notes to self stay on this
 * phone. One flag for the device, not per account: the notice says the same for every
 * wallet. App storage, so a reinstall clears it along with the notes it warns about.
 */
const NOTICE_SEEN_KEY = "selfCustodialTransactionLabelNoticeSeen"

/** A read that fails answers "seen": the notice is a courtesy, never worth repeating. */
export const hasSeenTransactionLabelNotice = async (): Promise<boolean> => {
  const read = await readString(NOTICE_SEEN_KEY)
  return read.status !== "absent"
}

export const markTransactionLabelNoticeSeen = (): Promise<boolean> =>
  saveString(NOTICE_SEEN_KEY, "1")
