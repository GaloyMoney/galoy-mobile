import {
  chosenCustodialLanguage,
  getPhoneLanguageSent,
  withoutPhoneLanguageSent,
  withPhoneLanguageSent,
} from "@app/store/persistent-state/phone-language-sent"
import { PersistentState } from "@app/store/persistent-state/state-migrations"

const baseState: PersistentState = {
  schemaVersion: 24,
  galoyInstance: { id: "Main" },
  galoyAuthToken: "",
}

const withSent = (sent: Record<string, string>): PersistentState => ({
  ...baseState,
  phoneLanguageSentByUserId: sent,
})

describe("withPhoneLanguageSent", () => {
  it("records the language sent for the member", () => {
    const next = withPhoneLanguageSent(baseState, "user-1", "es")

    expect(getPhoneLanguageSent(next, "user-1")).toBe("es")
  })

  it("replaces what was sent before, once the phone's language changed", () => {
    const next = withPhoneLanguageSent(withSent({ "user-1": "es" }), "user-1", "fr")

    expect(getPhoneLanguageSent(next, "user-1")).toBe("fr")
  })

  it("keeps what was sent for the other members signed in on the phone", () => {
    const next = withPhoneLanguageSent(withSent({ "user-1": "es" }), "user-2", "de")

    expect(next.phoneLanguageSentByUserId).toEqual({ "user-1": "es", "user-2": "de" })
  })
})

describe("getPhoneLanguageSent", () => {
  it("is null for a member nothing was sent for", () => {
    expect(getPhoneLanguageSent(baseState, "user-1")).toBeNull()
  })
})

describe("withoutPhoneLanguageSent", () => {
  it("forgets what was sent for the member", () => {
    const next = withoutPhoneLanguageSent(
      withSent({ "user-1": "es", "user-2": "de" }),
      "user-1",
    )

    expect(next.phoneLanguageSentByUserId).toEqual({ "user-2": "de" })
  })

  it("leaves the state as it is when nothing was sent for the member", () => {
    const state = withSent({ "user-2": "de" })

    expect(withoutPhoneLanguageSent(state, "user-1")).toBe(state)
  })
})

describe("chosenCustodialLanguage", () => {
  it("reads a member core holds no language for as Default", () => {
    expect(chosenCustodialLanguage(baseState, { id: "user-1", language: "" })).toBe(
      "DEFAULT",
    )
    expect(
      chosenCustodialLanguage(baseState, { id: "user-1", language: "DEFAULT" }),
    ).toBe("DEFAULT")
  })

  it("reads core holding the phone's language sent for the member as Default", () => {
    const state = withSent({ "user-1": "es" })

    expect(chosenCustodialLanguage(state, { id: "user-1", language: "es" })).toBe(
      "DEFAULT",
    )
  })

  it("reads any other language core holds as the member's pick", () => {
    const state = withSent({ "user-1": "es" })

    expect(chosenCustodialLanguage(state, { id: "user-1", language: "fr" })).toBe("fr")
    expect(chosenCustodialLanguage(baseState, { id: "user-1", language: "es" })).toBe(
      "es",
    )
  })

  it("does not read what was sent for another member as this one's Default", () => {
    const state = withSent({ "user-2": "es" })

    expect(chosenCustodialLanguage(state, { id: "user-1", language: "es" })).toBe("es")
  })
})
