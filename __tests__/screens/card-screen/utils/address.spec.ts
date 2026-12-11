import { it } from "@jest/globals"
import {
  validateAddress,
  isAddressValid,
  addressToLines,
  romanize,
  romanizeAddress,
  toShippingAddressInput,
  AddressFields,
  ValidationMessages,
} from "@app/screens/card-screen/utils/address"
import { ShippingAddress } from "@app/screens/card-screen/types"

jest.mock(
  "@app/utils/address-metadata",
  () =>
    jest.requireActual<typeof import("../helpers/mock-address-metadata")>(
      "../helpers/mock-address-metadata",
    ).mockAddressMetadata,
)

const messages: ValidationMessages = {
  required: "Required",
  minChars: ({ min }) => `Min ${min} chars`,
  maxChars: ({ max }) => `Max ${max} chars`,
  noPOBoxes: "No PO Boxes",
  addressCharacters: "Address characters only",
  nameCharacters: "Name characters only",
  invalidPostalCode: "Invalid postal code",
  invalidRegion: "Invalid region",
}

const validAddress: ShippingAddress = {
  firstName: "Satoshi",
  lastName: "Nakamoto",
  line1: "123 Main Street",
  line2: "",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  countryCode: "US",
}

describe("validateAddress", () => {
  it("returns no errors for a complete valid address", () => {
    const { errors, isValid } = validateAddress(validAddress, messages)
    expect(errors).toEqual({})
    expect(isValid).toBe(true)
  })

  describe("name fields", () => {
    it("flags firstName when too short", () => {
      const { errors } = validateAddress({ ...validAddress, firstName: "S" }, messages)
      expect(errors.firstName).toBe("Min 2 chars")
      expect(errors.lastName).toBeUndefined()
    })

    it("flags lastName when too short", () => {
      const { errors } = validateAddress({ ...validAddress, lastName: "N" }, messages)
      expect(errors.lastName).toBe("Min 2 chars")
      expect(errors.firstName).toBeUndefined()
    })

    it("skips name validation when checkFullName is false", () => {
      const address = { ...validAddress, firstName: "", lastName: "" }
      const { errors, isValid } = validateAddress(address, messages, {
        checkFullName: false,
      })
      expect(errors.firstName).toBeUndefined()
      expect(errors.lastName).toBeUndefined()
      expect(isValid).toBe(true)
    })
  })

  describe("address lines", () => {
    it("does not flag line1 with 1 character (minLength is 1)", () => {
      const { errors } = validateAddress({ ...validAddress, line1: "A" }, messages)
      expect(errors.line1).toBeUndefined()
    })

    it("flags line1 when it contains a PO Box", () => {
      const { errors } = validateAddress(
        { ...validAddress, line1: "PO Box 123" },
        messages,
      )
      expect(errors.line1).toBe("No PO Boxes")
    })

    it("detects multilingual PO Box patterns in line1", () => {
      const patterns = [
        "P.O. Box 123",
        "Post Office Box 100",
        "Boîte postale 42",
        "Apartado postal 100",
        "Postfach 1234",
      ]
      for (const pattern of patterns) {
        const { errors } = validateAddress({ ...validAddress, line1: pattern }, messages)
        expect(errors.line1).toBe("No PO Boxes")
      }
    })

    it("flags line2 when it contains a PO Box", () => {
      const { errors } = validateAddress(
        { ...validAddress, line2: "P.O. Box 456" },
        messages,
      )
      expect(errors.line2).toBe("No PO Boxes")
    })

    it("does not flag empty line2", () => {
      const { errors } = validateAddress({ ...validAddress, line2: "" }, messages)
      expect(errors.line2).toBeUndefined()
    })
  })

  describe("city", () => {
    it("does not flag city with 1 character (minLength is 1)", () => {
      const { errors } = validateAddress({ ...validAddress, city: "X" }, messages)
      expect(errors.city).toBeUndefined()
    })
  })

  describe("postal code", () => {
    it("flags postalCode as required when empty for supported country", () => {
      const { errors } = validateAddress({ ...validAddress, postalCode: "" }, messages)
      expect(errors.postalCode).toBe("Required")
    })

    it("flags postalCode as invalid for bad format", () => {
      const { errors } = validateAddress(
        { ...validAddress, postalCode: "ABCDE" },
        messages,
      )
      expect(errors.postalCode).toBe("Invalid postal code")
    })

    it("flags an empty postalCode for a country with no postal format too", () => {
      const { errors, isValid } = validateAddress(
        { ...validAddress, countryCode: "XYZ", postalCode: "" },
        messages,
      )
      expect(errors.postalCode).toBe("Required")
      expect(isValid).toBe(false)
    })

    it("does not flag valid postalCode for unsupported country", () => {
      const { errors } = validateAddress(
        { ...validAddress, countryCode: "XYZ", postalCode: "12345" },
        messages,
      )
      expect(errors.postalCode).toBeUndefined()
    })

    it("validates Canadian postal code format", () => {
      const { errors } = validateAddress(
        { ...validAddress, countryCode: "CA", postalCode: "K1A 0B1" },
        messages,
      )
      expect(errors.postalCode).toBeUndefined()
    })

    it("flags invalid Canadian postal code", () => {
      const { errors } = validateAddress(
        { ...validAddress, countryCode: "CA", postalCode: "12345" },
        messages,
      )
      expect(errors.postalCode).toBe("Invalid postal code")
    })
  })

  describe("country", () => {
    it("flags countryCode when empty", () => {
      const { errors } = validateAddress({ ...validAddress, countryCode: "" }, messages)
      expect(errors.countryCode).toBe("Required")
    })
  })

  /** blink-card refuses a physical shipment without any of these, whatever the
   *  country's format leaves out. */
  describe("a part the country's format leaves out", () => {
    const partsLeftOut: {
      countryCode: string
      field: "postalCode" | "city" | "region"
      value: string
    }[] = [
      { countryCode: "SV", field: "postalCode", value: "1101" },
      { countryCode: "JP", field: "city", value: "Shibuya" },
      { countryCode: "GB", field: "region", value: "England" },
    ]

    it.each(partsLeftOut)(
      "flags an empty $field in $countryCode",
      ({ countryCode, field }) => {
        const address = { ...validAddress, countryCode, [field]: "" }

        expect(validateAddress(address, messages).errors[field]).toBe("Required")
      },
    )

    it.each(partsLeftOut)(
      "takes the $field in $countryCode once it is given",
      ({ countryCode, field, value }) => {
        const address = { ...validAddress, countryCode, [field]: value }

        expect(validateAddress(address, messages).errors[field]).toBeUndefined()
      },
    )
  })

  /** Rain ships only to plain Latin letters, numbers and its punctuation, and takes
   *  names of letters, spaces and hyphens; the checks run on what is sent. */
  describe("Rain's characters and lengths", () => {
    it("accepts accented letters, which are sent romanized", () => {
      const { errors, isValid } = validateAddress(
        { ...validAddress, firstName: "José", lastName: "Núñez", line1: "12 Rue Hélène" },
        messages,
      )
      expect(errors).toEqual({})
      expect(isValid).toBe(true)
    })

    it("accepts every punctuation mark Rain takes in an address", () => {
      const { errors } = validateAddress(
        { ...validAddress, line1: "Apt #4, 2° (rear) O'Neil & Co./B-1." },
        messages,
      )
      expect(errors.line1).toBeUndefined()
    })

    it("flags another script, which cannot be romanized", () => {
      const { errors } = validateAddress({ ...validAddress, city: "Москва" }, messages)
      expect(errors.city).toBe("Address characters only")
    })

    it("flags punctuation Rain does not take", () => {
      const { errors } = validateAddress(
        { ...validAddress, line2: "Floor 3 @ the back" },
        messages,
      )
      expect(errors.line2).toBe("Address characters only")
    })

    it("flags a typed region in another script", () => {
      const { errors } = validateAddress(
        { ...validAddress, countryCode: "SV", region: "Сан-Сальвадор" },
        messages,
      )
      expect(errors.region).toBe("Address characters only")
    })

    it("flags digits or punctuation in a name", () => {
      const { errors } = validateAddress(
        { ...validAddress, firstName: "R2", lastName: "O'Neil" },
        messages,
      )
      expect(errors.firstName).toBe("Name characters only")
      expect(errors.lastName).toBe("Name characters only")
    })

    it("accepts names with spaces and hyphens", () => {
      const { errors } = validateAddress(
        { ...validAddress, firstName: "Mary Ann", lastName: "Smith-Jones" },
        messages,
      )
      expect(errors.firstName).toBeUndefined()
      expect(errors.lastName).toBeUndefined()
    })

    it("caps each name at 50 characters, counted as sent", () => {
      const fifty = "A".repeat(50)
      const { errors } = validateAddress(
        { ...validAddress, firstName: fifty, lastName: `${"A".repeat(49)}ß` },
        messages,
      )
      expect(errors.firstName).toBeUndefined()
      expect(errors.lastName).toBe("Max 50 chars")
    })

    it("caps the postal code at 9 characters", () => {
      const { errors } = validateAddress(
        { ...validAddress, countryCode: "XYZ", postalCode: "1234567890" },
        messages,
      )
      expect(errors.postalCode).toBe("Max 9 chars")
    })
  })

  describe("multiple errors", () => {
    it("flags all invalid fields at once", () => {
      const { errors, isValid } = validateAddress(
        {
          firstName: "",
          lastName: "",
          line1: "PO Box 1",
          line2: "",
          city: "",
          region: "",
          postalCode: "ABCDE",
          countryCode: "US",
        },
        messages,
      )
      expect(errors.firstName).toBeDefined()
      expect(errors.lastName).toBeDefined()
      expect(errors.line1).toBeDefined()
      expect(errors.city).toBeDefined()
      expect(errors.postalCode).toBeDefined()
      expect(isValid).toBe(false)
    })
  })
})

describe("isAddressValid", () => {
  it("returns true for a complete valid address", () => {
    expect(isAddressValid(validAddress)).toBe(true)
  })

  it("returns false when any field is invalid", () => {
    expect(isAddressValid({ ...validAddress, firstName: "A" })).toBe(false)
  })

  it("returns false for a name longer than Rain takes", () => {
    expect(isAddressValid({ ...validAddress, lastName: "A".repeat(51) })).toBe(false)
  })

  it("returns true without checking fullName when checkFullName is false", () => {
    const address = { ...validAddress, firstName: "", lastName: "" }
    expect(isAddressValid(address, { checkFullName: false })).toBe(true)
  })
})

describe("addressToLines", () => {
  const fullAddress: AddressFields = {
    firstName: "Satoshi",
    lastName: "Nakamoto",
    line1: "123 Main Street",
    line2: "Apt 4B",
    city: "New York",
    region: "NY",
    postalCode: "10001",
    country: "United States",
    countryCode: "US",
  }

  it("returns all lines including full name by default", () => {
    expect(addressToLines(fullAddress)).toEqual([
      "Satoshi Nakamoto",
      "123 Main Street",
      "Apt 4B",
      "New York, NY, 10001",
      "United States",
    ])
  })

  it("excludes full name when includeFullName is false", () => {
    expect(addressToLines(fullAddress, false)).toEqual([
      "123 Main Street",
      "Apt 4B",
      "New York, NY, 10001",
      "United States",
    ])
  })

  it("omits line2 when null", () => {
    const address = { ...fullAddress, line2: null }
    const lines = addressToLines(address)

    expect(lines).not.toContain(null)
    expect(lines).toHaveLength(4)
  })

  it("omits line2 when empty string", () => {
    const address = { ...fullAddress, line2: "" }
    const lines = addressToLines(address)

    expect(lines).not.toContain("")
    expect(lines).toHaveLength(4)
  })

  it("falls back to countryCode label when country is null", () => {
    const address = { ...fullAddress, country: null }
    const lines = addressToLines(address)

    expect(lines[lines.length - 1]).toBe("United States")
  })

  it("handles missing firstName gracefully", () => {
    const address = { ...fullAddress, firstName: null }
    const lines = addressToLines(address)

    expect(lines[0]).toBe("Nakamoto")
  })

  it("handles missing lastName gracefully", () => {
    const address = { ...fullAddress, lastName: null }
    const lines = addressToLines(address)

    expect(lines[0]).toBe("Satoshi")
  })
})

describe("romanize", () => {
  it("drops the accents", () => {
    expect(romanize("José Núñez, São Paulo, Mönchengladbach")).toBe(
      "Jose Nunez, Sao Paulo, Monchengladbach",
    )
  })

  it("spells out the letters that carry no accent", () => {
    expect(romanize("Straße Łódź Ağrı Ærø Œuvre Đà Þór")).toBe(
      "Strasse Lodz Agri AEro OEuvre Da Thor",
    )
  })

  it("turns the typographic marks phones type into plain ones", () => {
    expect(romanize("O’Neil ‘B’ Bà Rịa–Vũng Tàu — 2ʼ")).toBe(
      "O'Neil 'B' Ba Ria-Vung Tau - 2'",
    )
  })

  it("leaves other scripts for the validation to point out", () => {
    expect(romanize("Москва 東京")).toBe("Москва 東京")
  })
})

describe("romanizeAddress", () => {
  it("romanizes every line and keeps the country code", () => {
    expect(
      romanizeAddress({
        firstName: "José",
        lastName: "Núñez",
        line1: "Calle Ñandú 5",
        line2: "Piso 2°",
        city: "Bogotá",
        region: "Bogotá",
        postalCode: "110111",
        countryCode: "CO",
      }),
    ).toEqual({
      firstName: "Jose",
      lastName: "Nunez",
      line1: "Calle Nandu 5",
      line2: "Piso 2°",
      city: "Bogota",
      region: "Bogota",
      postalCode: "110111",
      countryCode: "CO",
    })
  })
})

describe("toShippingAddressInput", () => {
  const address: ShippingAddress = {
    ...validAddress,
    firstName: "José",
    line1: "12 Rue Hélène",
  }

  it("sends the romanized address with the name and the phone", () => {
    expect(toShippingAddressInput(address, "+15555550100")).toEqual({
      firstName: "Jose",
      lastName: "Nakamoto",
      line1: "12 Rue Helene",
      line2: "",
      city: "New York",
      region: "NY",
      postalCode: "10001",
      countryCode: "US",
      phoneNumber: "+15555550100",
    })
  })

  /** The checks run on the trimmed value, so the trimmed value is what goes: a 9-character
   *  postal code pasted with a trailing space passes and is sent at Rain's limit. */
  it("sends what the checks passed, trimmed, at Rain's postal code limit", () => {
    const pasted: ShippingAddress = {
      ...validAddress,
      countryCode: "BR",
      region: "SP",
      line1: " 12 Rua Sé ",
      postalCode: "12345-678 ",
    }

    expect(validateAddress(pasted, messages).isValid).toBe(true)
    expect(toShippingAddressInput(pasted, "")).toEqual(
      expect.objectContaining({ line1: "12 Rua Se", postalCode: "12345-678" }),
    )
  })

  /** El Salvador's postal codes ship as "CP 1101", and members know them as "1101". */
  describe("El Salvador's postal code", () => {
    const salvadoran: ShippingAddress = {
      ...validAddress,
      countryCode: "SV",
      region: "San Salvador",
      postalCode: "1101",
    }

    it("takes the digits alone and sends them with CP before them", () => {
      expect(validateAddress(salvadoran, messages).isValid).toBe(true)
      expect(toShippingAddressInput(salvadoran, "").postalCode).toBe("CP 1101")
    })

    it("sends one typed with CP as it is", () => {
      const typedWithPrefix = { ...salvadoran, postalCode: "CP 1101" }

      expect(validateAddress(typedWithPrefix, messages).isValid).toBe(true)
      expect(toShippingAddressInput(typedWithPrefix, "").postalCode).toBe("CP 1101")
    })

    it.each(["cp 1101", "CP1101", "C.P. 1101", "c.p.1101"])(
      "reads %s as CP 1101",
      (typed) => {
        const typedPrefix = { ...salvadoran, postalCode: typed }

        expect(validateAddress(typedPrefix, messages).isValid).toBe(true)
        expect(toShippingAddressInput(typedPrefix, "").postalCode).toBe("CP 1101")
      },
    )

    /** The prefix makes it longer, but the format is what's wrong. */
    it("calls too many digits an invalid postal code, not too long", () => {
      const tooManyDigits = { ...salvadoran, postalCode: "1234567" }

      expect(validateAddress(tooManyDigits, messages).errors.postalCode).toBe(
        "Invalid postal code",
      )
    })

    it("flags digits that aren't a postal code there", () => {
      const notSalvadoran = { ...salvadoran, postalCode: "9999" }

      expect(validateAddress(notSalvadoran, messages).errors.postalCode).toBe(
        "Invalid postal code",
      )
    })

    it("adds nothing to digits typed for another country", () => {
      expect(toShippingAddressInput(validAddress, "").postalCode).toBe("10001")
    })
  })

  it("leaves the name out when the flow does not ask for it", () => {
    const input = toShippingAddressInput(address, "+15555550100", {
      includeFullName: false,
    })

    expect(input).not.toHaveProperty("firstName")
    expect(input).not.toHaveProperty("lastName")
    expect(input.line1).toBe("12 Rue Helene")
  })

  it("sends no phone for an account without one, so blink-card uses the cardholder's", () => {
    const input = toShippingAddressInput(address, "")

    expect(input).not.toHaveProperty("phoneNumber")
    expect(input.line1).toBe("12 Rue Helene")
  })
})
