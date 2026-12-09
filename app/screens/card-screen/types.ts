export type ShippingAddress = {
  firstName: string
  lastName: string
  line1: string
  line2: string
  city: string
  region: string
  postalCode: string
  countryCode: string
}

export const CardDesign = {
  BlinkOrange: "Blink Orange",
} as const

export type CardDesignType = (typeof CardDesign)[keyof typeof CardDesign]

/** Cards ship by courier. Snail mail is shown, greyed, as an option not offered. */
export const Delivery = {
  Courier: "courier",
  SnailMail: "snailMail",
} as const

export type DeliveryType = (typeof Delivery)[keyof typeof Delivery]

export const EMPTY_ADDRESS: ShippingAddress = {
  firstName: "",
  lastName: "",
  line1: "",
  line2: "",
  city: "",
  region: "",
  postalCode: "",
  countryCode: "",
}

export const WalletAddResult = {
  /** The wallet took the card and blink-card recorded it. */
  Added: "added",
  /** The wallet holds the card, but blink-card has not recorded it yet. */
  Unconfirmed: "unconfirmed",
  Cancelled: "cancelled",
  /** The sheet closed without the card, and the wallet may still be provisioning a token
   *  for it, or could not say: the card is watched until the wallet answers. */
  Pending: "pending",
  Busy: "busy",
  /** The answer came once the screen or the card that asked for it had moved on. */
  Stale: "stale",
} as const

export type WalletAddResult = (typeof WalletAddResult)[keyof typeof WalletAddResult]

/** What the wallet on this device says about taking the card. */
export const WalletEligibility = {
  /** Not answered yet. */
  Checking: "checking",
  Eligible: "eligible",
  /** No wallet here takes cards: a build without the SDK, a phone without a wallet, or
   *  one that takes no payment passes. */
  Unavailable: "unavailable",
  /** The wallet already holds the card. */
  AlreadyHeld: "alreadyHeld",
  /** Google Wallet is still provisioning a token for the card. */
  Pending: "pending",
  /** The check failed, which says nothing about the wallet. */
  Error: "error",
} as const

export type WalletEligibility = (typeof WalletEligibility)[keyof typeof WalletEligibility]

export type WalletCard = {
  cardId: string
  lastFour: string
}

/** The cardholder's address and phone on file, which Google Pay asks for so the user
 *  does not have to type them. An empty second line means there is none. */
export type CardholderAddress = {
  name: string
  line1: string
  line2: string
  city: string
  region: string
  postalCode: string
  countryCode: string
  phoneNumber?: string
}

/** What a device wallet needs to take a card: the card as Rain's processor knows it, its
 *  short-lived secret, the name the wallet shows, and, for Google Pay, the cardholder's
 *  address when Rain has one. */
export type CardProvisioningData = {
  /** The id the wallet SDK takes, which is not the app's card id. */
  processorCardId: string
  cardSecret: string
  displayName: string
  address?: CardholderAddress
}

export type FetchCardProvisioningData = (cardId: string) => Promise<CardProvisioningData>

/** Whether a screen that asked for a wallet add is still in front with that card. */
export type IsAskerInFront = () => boolean

/** A wallet on the device that can take the card: Apple Pay on iOS, Google Pay on
 *  Android. Its sheet opens only while a screen that asked for it is still in front,
 *  which it checks right before showing the sheet, and otherwise the add is stale. */
export type DeviceWallet = {
  eligibility: (card: WalletCard) => Promise<WalletEligibility>
  add: (
    card: WalletCard,
    data: CardProvisioningData,
    isAskerInFront: IsAskerInFront,
  ) => Promise<WalletAddResult>
}
