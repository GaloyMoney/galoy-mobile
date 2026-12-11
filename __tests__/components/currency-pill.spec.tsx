import * as React from "react"
import { Text as ReactNativeText } from "react-native"
import { render } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { CurrencyPill } from "@app/components/atomic/currency-pill"

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: {
      common: {
        bitcoin: () => "Bitcoin",
        dollar: () => "Dollar",
        all: () => "All",
        card: () => "Card",
      },
    },
  }),
}))

jest.mock("@rn-vui/themed", () => {
  return {
    Text: (props: React.ComponentProps<typeof ReactNativeText>) => (
      <ReactNativeText {...props} />
    ),
    useTheme: () => ({
      theme: {
        colors: {
          backgroundDefault: "backgroundDefault",
          staticWhite: "staticWhite",
          accent: "accent",
          staticSuccess: "staticSuccess",
          textSecondary: "textSecondary",
          textDisabled: "textDisabled",
          neutral: "neutral",
          transparent: "transparent",
        },
      },
    }),
    makeStyles: () => () => ({
      container: {},
      text: {},
      outlinedContainer: {},
      outlinedText: {},
    }),
  }
})

describe("CurrencyPill", () => {
  it("renders BTC and USD labels by default", () => {
    const { getByText } = render(
      <>
        <CurrencyPill currency={WalletCurrency.Btc} />
        <CurrencyPill currency={WalletCurrency.Usd} />
      </>,
    )

    expect(getByText("Bitcoin")).toBeTruthy()
    expect(getByText("Dollar")).toBeTruthy()
  })

  it("renders custom label for ALL", () => {
    const { getByText } = render(<CurrencyPill currency={"ALL"} label="Todos" />)

    expect(getByText("Todos")).toBeTruthy()
  })

  it("keeps a multi-word label on one line, with no space to wrap at", () => {
    const { getByText } = render(<CurrencyPill currency={"ALL"} label="All accounts" />)

    // The default normalizer collapses whitespace, and \s matches U+00A0, so match exactly.
    const exact = { normalizer: (text: string) => text }
    expect(getByText(`All${String.fromCharCode(0xa0)}accounts`, exact)).toBeTruthy()
  })

  it("outlined variant renders with custom label", () => {
    const { getByText } = render(<CurrencyPill variant="outlined" label="USD" />)

    expect(getByText("USD")).toBeTruthy()
  })

  it("outlined variant renders without currency prop", () => {
    const { getByText } = render(<CurrencyPill variant="outlined" label="SAT" />)

    expect(getByText("SAT")).toBeTruthy()
  })

  it("outlined variant with BTC currency but label overrides", () => {
    const { getByText, queryByText } = render(
      <CurrencyPill currency={WalletCurrency.Btc} variant="outlined" label="Custom" />,
    )

    expect(getByText("Custom")).toBeTruthy()
    expect(queryByText("Bitcoin")).toBeNull()
  })

  it("outlined variant with no label renders empty text", () => {
    const { getByText } = render(<CurrencyPill variant="outlined" />)

    expect(getByText("")).toBeTruthy()
  })

  it("renders Card label for CARD currency", () => {
    const { getByText } = render(<CurrencyPill currency={"CARD"} />)

    expect(getByText("Card")).toBeTruthy()
  })
})
