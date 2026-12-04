import { recordAppError, toError } from "@app/utils/error-reporting"

import {
  WalletAddResult,
  WalletEligibility,
  type FetchCardProvisioningData,
  type WalletCard,
} from "../types"
import { deviceWalletFor } from "./device-wallets"
import { getMeaWalletSdk } from "./meawallet-sdk"

/** Records with blink-card that the wallet holds the card; throws when it is not
 *  recorded. */
export type ConfirmWalletAdd = (cardId: string) => Promise<void>

/** Whether the screen that asked for a wallet add is still in front with that card. */
type IsAskerInFront = () => boolean

/** What a wallet add asks of the app: blink-card's wallet data for the card, its record
 *  of the add, and whether the screen that asked is still in front. */
type WalletAddCallbacks = {
  fetchData: FetchCardProvisioningData
  confirm: ConfirmWalletAdd
  isAskerInFront: IsAskerInFront
}

/**
 * Boundary with the device wallet (Apple Pay on iOS, Google Pay on Android), backed by
 * the MeaWallet SDK. A build without the SDK has no wallet to offer.
 */
export const checkWalletEligibility = async (
  card: WalletCard,
): Promise<WalletEligibility> => {
  const sdk = await getMeaWalletSdk()
  if (!sdk) return WalletEligibility.Unavailable
  return deviceWalletFor(sdk).eligibility(card)
}

type PendingWork = {
  cardId: string
  result: Promise<WalletAddResult>
  askers: IsAskerInFront[]
}

/** The device shows one wallet sheet at a time, whichever screen asks for it: work for
 *  the card already in hand joins it, so every screen that asked shares one add and one
 *  record, and work for another card is turned away as busy. */
let pendingWork: PendingWork | undefined

const joinOrStart = (
  cardId: string,
  isAskerInFront: IsAskerInFront,
  work: (isAnyAskerInFront: IsAskerInFront) => Promise<WalletAddResult>,
): Promise<WalletAddResult> => {
  if (pendingWork?.cardId === cardId) {
    pendingWork.askers.push(isAskerInFront)
    return pendingWork.result
  }
  if (pendingWork) return Promise.resolve(WalletAddResult.Busy)

  const askers = [isAskerInFront]
  const isAnyAskerInFront = () => askers.some((isInFront) => isInFront())
  /** Reported here, once, since every screen that joined it gets the same failure. */
  const result = work(isAnyAskerInFront)
    .catch((err) => {
      recordAppError(toError(err))
      throw err
    })
    .finally(() => {
      pendingWork = undefined
    })
  pendingWork = { cardId, result, askers }
  return result
}

/** The wallet holds the card whatever blink-card answers, so a failed record leaves the
 *  add unconfirmed rather than failed: only the record is tried again. */
const recordCardInWallet = async (
  cardId: string,
  confirm: ConfirmWalletAdd,
): Promise<WalletAddResult> => {
  try {
    await confirm(cardId)
    return WalletAddResult.Added
  } catch (err) {
    recordAppError(toError(err))
    return WalletAddResult.Unconfirmed
  }
}

const provisionCard = async (
  card: WalletCard,
  { fetchData, confirm, isAskerInFront }: WalletAddCallbacks,
): Promise<WalletAddResult> => {
  const sdk = await getMeaWalletSdk()
  if (!sdk) throw new Error("This build carries no device wallet SDK")
  const data = await fetchData(card.cardId)
  /** A card switched, or a screen left, while the SDK and the data loaded opens no wallet
   *  sheet over whatever is in front now, and records nothing. */
  if (!isAskerInFront()) return WalletAddResult.Stale
  const result = await deviceWalletFor(sdk).add(card, data)
  if (result !== WalletAddResult.Added) return result
  return recordCardInWallet(card.cardId, confirm)
}

/** Pushes the card to the wallet, then records it with blink-card. The wallet sheet only
 *  opens while a screen that asked for it is still in front with the card. */
export const addCardToWallet = (
  card: WalletCard,
  { isAskerInFront, ...callbacks }: WalletAddCallbacks,
): Promise<WalletAddResult> =>
  joinOrStart(card.cardId, isAskerInFront, (isAnyAskerInFront) =>
    provisionCard(card, { ...callbacks, isAskerInFront: isAnyAskerInFront }),
  )

/** A record asks for no wallet sheet, so one that joins an add never keeps it coming. */
const asksForNoSheet: IsAskerInFront = () => false

/** Records a card the wallet already holds, without pushing it to the wallet again. */
export const confirmCardInWallet = (
  card: WalletCard,
  confirm: ConfirmWalletAdd,
): Promise<WalletAddResult> =>
  joinOrStart(card.cardId, asksForNoSheet, () => recordCardInWallet(card.cardId, confirm))
