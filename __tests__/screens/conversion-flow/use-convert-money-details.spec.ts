import { renderHook } from "@testing-library/react-native"

import { Wallet, WalletCurrency } from "@app/graphql/generated"
import { useConvertMoneyDetails } from "@app/screens/conversion-flow/use-convert-money-details"

jest.mock("@app/hooks/use-price-conversion", () => ({
  usePriceConversion: () => ({
    convertMoneyAmount: jest.fn((amount) => amount),
    convertMoneyAmountWithRounding: jest.fn((amount) => amount),
  }),
}))

jest.mock("@app/hooks/use-display-currency", () => ({
  useDisplayCurrency: () => ({
    zeroDisplayAmount: { amount: 0, currency: "DisplayCurrency", currencyCode: "USD" },
  }),
}))

type WalletFragment = Pick<Wallet, "id" | "balance" | "walletCurrency">

const emptyBtcWallet: WalletFragment = {
  id: "btc-1",
  balance: 0,
  walletCurrency: WalletCurrency.Btc,
}
const usdWallet: WalletFragment = {
  id: "usd-1",
  balance: 500,
  walletCurrency: WalletCurrency.Usd,
}

describe("useConvertMoneyDetails", () => {
  it("opens in the direction it is given, even from an empty balance", () => {
    const { result } = renderHook(() =>
      useConvertMoneyDetails({
        initialFromWallet: emptyBtcWallet,
        initialToWallet: usdWallet,
      }),
    )

    expect(result.current.fromWallet).toBe(emptyBtcWallet)
    expect(result.current.toWallet).toBe(usdWallet)
  })

  it("keeps the extra fields of each side", () => {
    const btcSide = { ...emptyBtcWallet, balance: 22, kind: "BTC" }
    const cardSide = {
      id: "card-1",
      balance: 125000,
      walletCurrency: WalletCurrency.Btc,
      kind: "CARD",
    }
    const { result } = renderHook(() =>
      useConvertMoneyDetails({ initialFromWallet: btcSide, initialToWallet: cardSide }),
    )

    expect(result.current.toWallet?.kind).toBe("CARD")
  })

  it("has no wallets until they are known", () => {
    const { result } = renderHook(() => useConvertMoneyDetails())

    expect(result.current.fromWallet).toBeUndefined()
  })
})
