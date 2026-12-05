import { ConvertInputType } from "@app/components/transfer-amount-input"
import { WalletCurrency } from "@app/graphql/generated"
import { resolveInitialTransferInput } from "@app/screens/conversion-flow/initial-transfer-input"

describe("resolveInitialTransferInput", () => {
  it("keeps the display currency field when nothing was chosen and it is shown", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: undefined,
        isCurrencyVisible: true,
        fromCurrency: WalletCurrency.Btc,
      }),
    ).toBe(ConvertInputType.CURRENCY)
  })

  it("keeps the From field when nothing was chosen and the display field is hidden", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: undefined,
        isCurrencyVisible: false,
        fromCurrency: WalletCurrency.Btc,
      }),
    ).toBe(ConvertInputType.FROM)
  })

  it("focuses From when the last-typed wallet currency is the source", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: WalletCurrency.Usd,
        isCurrencyVisible: true,
        fromCurrency: WalletCurrency.Usd,
      }),
    ).toBe(ConvertInputType.FROM)
  })

  it("focuses To when the last-typed wallet currency is the destination", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: WalletCurrency.Btc,
        isCurrencyVisible: true,
        fromCurrency: WalletCurrency.Usd,
      }),
    ).toBe(ConvertInputType.TO)
  })

  it("focuses the display currency field when that was last typed in", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: "display",
        isCurrencyVisible: true,
        fromCurrency: WalletCurrency.Btc,
      }),
    ).toBe(ConvertInputType.CURRENCY)
  })

  it("falls back to From when the display field was last typed in but is now hidden", () => {
    expect(
      resolveInitialTransferInput({
        lastInputCurrency: "display",
        isCurrencyVisible: false,
        fromCurrency: WalletCurrency.Btc,
      }),
    ).toBe(ConvertInputType.FROM)
  })
})
