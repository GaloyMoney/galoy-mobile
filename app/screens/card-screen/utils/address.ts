import {
  ShippingAddress as GqlShippingAddress,
  ShippingAddressInput,
} from "@app/graphql/generated"
import { getCountryLabel } from "@app/utils/address-metadata"
import { ShippingAddress } from "@app/screens/card-screen/types"

import {
  ALLOWED_CHARACTERS,
  buildAddressSchema,
  CharacterSet,
  CharacterSetType,
  FieldRule,
} from "./address-schema"

const COMBINING_MARKS = /[̀-ͯ]/g

/** Letters that carry no accent to strip, and the typographic marks phones type for
 *  the plain ones Rain takes. */
const PLAIN_EQUIVALENTS: Record<string, string> = {
  "ß": "ss",
  "ẞ": "SS",
  "æ": "ae",
  "Æ": "AE",
  "œ": "oe",
  "Œ": "OE",
  "ø": "o",
  "Ø": "O",
  "ł": "l",
  "Ł": "L",
  "đ": "d",
  "Đ": "D",
  "ð": "d",
  "Ð": "D",
  "þ": "th",
  "Þ": "Th",
  "ı": "i",
  "‘": "'",
  "’": "'",
  "ʼ": "'",
  "–": "-",
  "—": "-",
}

const PLAIN_EQUIVALENT_PATTERN = new RegExp(
  `[${Object.keys(PLAIN_EQUIVALENTS).join("")}]`,
  "g",
)

/** Rain ships only to addresses in plain Latin letters, so accented letters become
 *  plain ones ("José" becomes "Jose"). Other scripts stay as they are, for the
 *  validation to point out. */
export const romanize = (text: string): string =>
  text
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .replace(PLAIN_EQUIVALENT_PATTERN, (char) => PLAIN_EQUIVALENTS[char])

type PostalCodePrefix = {
  /** How the prefix is written on a shipment. */
  shipped: string
  /** The ways members type it, which are read as the shipped one. */
  typed: RegExp
}

/** The prefix a country's postal codes carry on a shipment, which few members type: El
 *  Salvador's read "CP 1101", members know them as "1101", and those who add the prefix
 *  write it "cp 1101", "CP1101" or "C.P. 1101". */
const POSTAL_CODE_PREFIXES: Record<string, PostalCodePrefix> = {
  SV: { shipped: "CP ", typed: /^c\.?\s*p\.?\s*/i },
}

const DIGITS_ONLY = /^\d+$/

/** The postal code as the country writes it on a shipment: its digits, typed with or
 *  without the prefix, get the shipped prefix, and anything else is left as typed. */
const toShippedPostalCode = (countryCode: string, postalCode: string): string => {
  const prefix = POSTAL_CODE_PREFIXES[countryCode]
  if (!prefix) return postalCode
  const digits = postalCode.replace(prefix.typed, "")
  const isDigitsOnly = DIGITS_ONLY.test(digits)
  return isDigitsOnly ? `${prefix.shipped}${digits}` : postalCode
}

/** The address as it is checked, shown on Confirm and sent: trimmed, then romanized,
 *  with the postal code in the country's format, so a value the checks passed is the
 *  value blink-card gets. */
export const romanizeAddress = (address: ShippingAddress): ShippingAddress => ({
  firstName: romanize(address.firstName.trim()),
  lastName: romanize(address.lastName.trim()),
  line1: romanize(address.line1.trim()),
  line2: romanize(address.line2.trim()),
  city: romanize(address.city.trim()),
  region: romanize(address.region.trim()),
  postalCode: toShippedPostalCode(
    address.countryCode,
    romanize(address.postalCode.trim()),
  ),
  countryCode: address.countryCode,
})

/** The address as blink-card takes it, in the letters Rain ships with. Neither the form
 *  nor the design asks for a phone, so the account's phone goes with it. An account
 *  without one sends none, and blink-card ships with the phone Rain has for the
 *  cardholder. */
export const toShippingAddressInput = (
  address: ShippingAddress,
  phoneNumber: string,
  { includeFullName = true }: { includeFullName?: boolean } = {},
): ShippingAddressInput => {
  const { firstName, lastName, ...lines } = romanizeAddress(address)
  const fullName = includeFullName ? { firstName, lastName } : {}
  const hasPhone = phoneNumber.length > 0
  const phone = hasPhone ? { phoneNumber } : {}
  return { ...fullName, ...lines, ...phone }
}

// Multilingual PO Box patterns:
// English: P.O. Box, PO Box, POB, Post Office Box
// French: Boîte postale, Case postale, BP
// Spanish: Apartado, Apartado postal, Apdo
// German: Postfach
// Portuguese: Caixa postal, CP
const PO_BOX_REGEX =
  /\bP\.?\s*O\.?\s*B(ox)?\.?\b|Post\s*Office\s*Box|Bo[îi]te\s*postale|Case\s*postale|\bBP\s*\d|Apartado(\s*postal)?|\bApdo\.?\b|Postfach|Caixa\s*postal|\bCP\s*\d/i

const isPOBox = (value: string): boolean => PO_BOX_REGEX.test(value)

type FieldCheck = {
  trimmed: string
  raw: string
  /** What is sent for the field: trimmed, romanized and in the country's format. */
  sent: string
  rule: FieldRule
}

const CHARACTER_MESSAGES: Record<
  CharacterSetType,
  "addressCharacters" | "nameCharacters"
> = {
  [CharacterSet.Address]: "addressCharacters",
  [CharacterSet.Name]: "nameCharacters",
}

/** Rain's length, character and postal rules apply to what is sent. */
const validateField = (
  { trimmed, raw, sent, rule }: FieldCheck,
  messages: ValidationMessages,
): string | undefined => {
  if (rule.required && trimmed.length === 0) return messages.required
  if (trimmed.length === 0) return undefined

  if (rule.minLength && trimmed.length < rule.minLength)
    return messages.minChars({ min: rule.minLength })

  /** A postal code in the wrong format is wrong whatever its length. */
  if (rule.pattern && !rule.pattern.test(sent)) return messages.invalidPostalCode

  if (rule.maxLength && sent.length > rule.maxLength)
    return messages.maxChars({ max: rule.maxLength })

  if (rule.noPOBox && isPOBox(raw)) return messages.noPOBoxes

  if (rule.characters && !ALLOWED_CHARACTERS[rule.characters].test(sent))
    return messages[CHARACTER_MESSAGES[rule.characters]]

  if (rule.enum && !rule.enum.includes(trimmed)) return messages.invalidRegion

  return undefined
}

export type ValidationMessages = {
  required: string
  minChars: (params: { min: number }) => string
  maxChars: (params: { max: number }) => string
  noPOBoxes: string
  addressCharacters: string
  nameCharacters: string
  invalidPostalCode: string
  invalidRegion: string
}

export type AddressErrors = Partial<Record<keyof ShippingAddress, string>>

export type AddressValidation = {
  errors: AddressErrors
  isValid: boolean
}

export const validateAddress = (
  address: ShippingAddress,
  messages: ValidationMessages,
  { checkFullName = true }: { checkFullName?: boolean } = {},
): AddressValidation => {
  const schema = buildAddressSchema(address.countryCode)
  const sentAddress = romanizeAddress(address)
  const errors: AddressErrors = {}

  const fieldsToCheck: (keyof ShippingAddress)[] = checkFullName
    ? [
        "firstName",
        "lastName",
        "line1",
        "line2",
        "city",
        "region",
        "postalCode",
        "countryCode",
      ]
    : ["line1", "line2", "city", "region", "postalCode", "countryCode"]

  for (const field of fieldsToCheck) {
    const rule = schema.fields[field]
    const raw = address[field]
    const trimmed = raw.trim()
    const sent = sentAddress[field]
    const error = validateField({ trimmed, raw, sent, rule }, messages)
    if (error !== undefined) errors[field] = error
  }

  return {
    errors,
    isValid: Object.keys(errors).length === 0,
  }
}

const EMPTY_MESSAGES: ValidationMessages = {
  required: "",
  minChars: () => "",
  maxChars: () => "",
  noPOBoxes: "",
  addressCharacters: "",
  nameCharacters: "",
  invalidPostalCode: "",
  invalidRegion: "",
}

export const isAddressValid = (
  address: ShippingAddress,
  { checkFullName = true }: { checkFullName?: boolean } = {},
): boolean => validateAddress(address, EMPTY_MESSAGES, { checkFullName }).isValid

export type AddressFields = Pick<
  GqlShippingAddress,
  | "firstName"
  | "lastName"
  | "line1"
  | "line2"
  | "city"
  | "region"
  | "postalCode"
  | "country"
  | "countryCode"
>

export const addressToLines = (
  address: AddressFields,
  includeFullName = true,
): string[] =>
  [
    includeFullName
      ? [address.firstName, address.lastName].filter(Boolean).join(" ") || null
      : null,
    address.line1,
    address.line2 || null,
    [address.city, address.region, address.postalCode].filter(Boolean).join(", "),
    address.country ?? getCountryLabel(address.countryCode),
  ].filter((line): line is string => line !== null)
