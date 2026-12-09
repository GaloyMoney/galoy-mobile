import React from "react"
import { render, screen } from "@testing-library/react-native"

import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"
import { PriceHistoryScreen } from "@app/screens/price"

import { ContextForScreen } from "../helper"

jest.mock("@app/components/price-history", () => ({
  PriceHistory: () => null,
}))

jest.mock("@app/graphql/level-context", () => ({
  ...jest.requireActual("@app/graphql/level-context"),
  useLevel: () => ({ isAtLeastLevelTwo: true }),
}))

loadLocale("en")
const LL = i18nObject("en")

describe("PriceHistoryScreen", () => {
  it("hides the Buy and sell button while the feature is unavailable", () => {
    render(
      <ContextForScreen>
        <PriceHistoryScreen />
      </ContextForScreen>,
    )

    expect(screen.queryByText(LL.PriceHistoryScreen.buyAndSell())).toBeNull()
  })
})
