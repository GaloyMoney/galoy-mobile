import {
  getPostalCodeRegex,
  getPostalNameType,
  getRegionsByCountry,
  getStateNameType,
} from "@app/utils/address-metadata"
import { ShippingAddress } from "@app/screens/card-screen/types"

/** The characters Rain ships with: plain Latin letters, numbers and its punctuation in
 *  the address, and only letters, spaces and hyphens in the recipient's name. */
export const CharacterSet = {
  Address: "address",
  Name: "name",
} as const

export type CharacterSetType = (typeof CharacterSet)[keyof typeof CharacterSet]

export const ALLOWED_CHARACTERS: Record<CharacterSetType, RegExp> = {
  [CharacterSet.Address]: /^[A-Za-z0-9 .,#'/&()°-]*$/,
  [CharacterSet.Name]: /^[A-Za-z -]*$/,
}

/** Rain's limits on what it ships to. */
const NAME_MAX_LENGTH = 50
const POSTAL_CODE_MAX_LENGTH = 9

export type FieldRule = {
  required: boolean
  minLength?: number
  maxLength?: number
  characters?: CharacterSetType
  pattern?: RegExp
  noPOBox?: boolean
  enum?: string[]
}

export type AddressSchema = {
  fields: Record<keyof ShippingAddress, FieldRule>
  stateNameType: string
  postalNameType: string
  hasRegions: boolean
}

/**
 * Rain ships a card only to an address with a street, a city, a region and a postal
 * code, and blink-card refuses one without them, whatever the country's own format
 * leaves out. The country's metadata gives only the formats: the region list, the
 * postal pattern and the labels.
 */
export const buildAddressSchema = (countryCode: string): AddressSchema => {
  const regions = getRegionsByCountry(countryCode)
  const postalRegex = getPostalCodeRegex(countryCode)

  return {
    fields: {
      firstName: {
        required: true,
        minLength: 2,
        maxLength: NAME_MAX_LENGTH,
        characters: CharacterSet.Name,
      },
      lastName: {
        required: true,
        minLength: 2,
        maxLength: NAME_MAX_LENGTH,
        characters: CharacterSet.Name,
      },
      line1: {
        required: true,
        minLength: 1,
        noPOBox: true,
        characters: CharacterSet.Address,
      },
      line2: { required: false, noPOBox: true, characters: CharacterSet.Address },
      city: {
        required: true,
        minLength: 1,
        characters: CharacterSet.Address,
      },
      region: {
        required: true,
        characters: CharacterSet.Address,
        ...(regions.length > 0 ? { enum: regions.map((r) => r.value) } : {}),
      },
      postalCode: {
        required: true,
        maxLength: POSTAL_CODE_MAX_LENGTH,
        characters: CharacterSet.Address,
        ...(postalRegex ? { pattern: postalRegex } : {}),
      },
      countryCode: { required: true },
    },
    stateNameType: getStateNameType(countryCode),
    postalNameType: getPostalNameType(countryCode),
    hasRegions: regions.length > 0,
  }
}
