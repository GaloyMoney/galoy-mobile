/* eslint-disable camelcase */
import { describe, expect, it } from "@jest/globals"

import {
  regionCheckOutcome,
  ScRegionOutcome,
  type RegionCheckInputs,
} from "@app/self-custodial/region-check-outcome"

const lists = { sanctions: ["CU"], dollarBalance: ["AR"], transfer: ["VE"] }

const outcomeOf = (inputs: Partial<RegionCheckInputs>) =>
  regionCheckOutcome({ regionCountry: "SV", ipCountry: "SV", lists, ...inputs })

describe("regionCheckOutcome", () => {
  it("reports allowed only when both countries resolved and neither restricts", () => {
    expect(outcomeOf({})).toEqual({
      region_outcome: ScRegionOutcome.Allowed,
      dollar_balance_restricted: false,
      transfer_restricted: false,
    })
  })

  it.each([
    {
      $label: "a sanctioned server country",
      inputs: { regionCountry: "CU" },
      dollar: false,
      transfer: false,
    },
    {
      $label: "an IP country closing the dollar balance",
      inputs: { ipCountry: "AR" },
      dollar: true,
      transfer: false,
    },
    {
      $label: "an IP country closing transfers",
      inputs: { ipCountry: "VE" },
      dollar: false,
      transfer: true,
    },
    {
      $label: "a sanction while the IP lookup came back empty",
      inputs: { regionCountry: "CU", ipCountry: undefined },
      dollar: false,
      transfer: false,
    },
    {
      $label: "a closed gate while the server resolved no country",
      inputs: { regionCountry: undefined, ipCountry: "AR" },
      dollar: true,
      transfer: false,
    },
  ])("reports restricted for $label", ({ inputs, dollar, transfer }) => {
    expect(outcomeOf(inputs)).toEqual({
      region_outcome: ScRegionOutcome.Restricted,
      dollar_balance_restricted: dollar,
      transfer_restricted: transfer,
    })
  })

  it.each([
    { $label: "the IP lookup came back empty", inputs: { ipCountry: undefined } },
    { $label: "the server resolved no country", inputs: { regionCountry: undefined } },
    {
      $label: "neither resolved",
      inputs: { regionCountry: undefined, ipCountry: undefined },
    },
  ])("reports unknown, with both gates open, when $label", ({ inputs }) => {
    expect(outcomeOf(inputs)).toEqual({
      region_outcome: ScRegionOutcome.Unknown,
      dollar_balance_restricted: false,
      transfer_restricted: false,
    })
  })

  it("reads each list against its own country", () => {
    /** The server country is never checked against the gate lists, nor the IP country
     *  against the sanctions list. */
    expect(outcomeOf({ regionCountry: "AR", ipCountry: "CU" })).toEqual({
      region_outcome: ScRegionOutcome.Allowed,
      dollar_balance_restricted: false,
      transfer_restricted: false,
    })
  })

  it("matches a lower-case country against the lists", () => {
    expect(outcomeOf({ regionCountry: "cu" }).region_outcome).toBe(
      ScRegionOutcome.Restricted,
    )
  })

  it("never carries a country", () => {
    const params = outcomeOf({ regionCountry: "CU", ipCountry: "AR" })

    expect(Object.keys(params).sort()).toEqual([
      "dollar_balance_restricted",
      "region_outcome",
      "transfer_restricted",
    ])
    expect(JSON.stringify(params)).not.toMatch(/CU|AR/)
  })
})
