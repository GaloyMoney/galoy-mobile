import { WalletCurrency } from "@app/graphql/generated"
import { resolveInitialConvertWallets } from "@app/screens/conversion-flow/migration-convert-wallets"

const btcWallet = { id: "btc-1", balance: 1000, walletCurrency: WalletCurrency.Btc }
const usdWallet = { id: "usd-1", balance: 500, walletCurrency: WalletCurrency.Usd }

describe("resolveInitialConvertWallets", () => {
  it("is undefined until both wallets are known", () => {
    expect(
      resolveInitialConvertWallets(undefined, usdWallet, {
        isMigrationConversion: false,
      }),
    ).toBeUndefined()
    expect(
      resolveInitialConvertWallets(btcWallet, undefined, {
        isMigrationConversion: false,
      }),
    ).toBeUndefined()
  })

  it("opens USD to BTC for a migration conversion", () => {
    expect(
      resolveInitialConvertWallets(btcWallet, usdWallet, { isMigrationConversion: true }),
    ).toEqual({
      initialFromWallet: usdWallet,
      initialToWallet: btcWallet,
    })
  })

  it("keeps the BTC to USD default for a plain conversion", () => {
    expect(
      resolveInitialConvertWallets(btcWallet, usdWallet, {
        isMigrationConversion: false,
      }),
    ).toEqual({
      initialFromWallet: btcWallet,
      initialToWallet: usdWallet,
    })
  })

  it("opens USD to BTC when that was the last direction", () => {
    expect(
      resolveInitialConvertWallets(btcWallet, usdWallet, {
        isMigrationConversion: false,
        lastFromCurrency: WalletCurrency.Usd,
      }),
    ).toEqual({ initialFromWallet: usdWallet, initialToWallet: btcWallet })
  })

  it("keeps BTC to USD when that was the last direction", () => {
    expect(
      resolveInitialConvertWallets(btcWallet, usdWallet, {
        isMigrationConversion: false,
        lastFromCurrency: WalletCurrency.Btc,
      }),
    ).toEqual({ initialFromWallet: btcWallet, initialToWallet: usdWallet })
  })

  it("keeps the last direction even when its source is empty", () => {
    const emptyBtcWallet = { ...btcWallet, balance: 0 }

    expect(
      resolveInitialConvertWallets(emptyBtcWallet, usdWallet, {
        isMigrationConversion: false,
        lastFromCurrency: WalletCurrency.Btc,
      }),
    ).toEqual({ initialFromWallet: emptyBtcWallet, initialToWallet: usdWallet })
  })

  it("opens USD to BTC without a last direction when the bitcoin balance is empty", () => {
    const emptyBtcWallet = { ...btcWallet, balance: 0 }

    expect(
      resolveInitialConvertWallets(emptyBtcWallet, usdWallet, {
        isMigrationConversion: false,
      }),
    ).toEqual({ initialFromWallet: usdWallet, initialToWallet: emptyBtcWallet })
  })

  it("opens USD to BTC for a migration conversion whatever the last direction", () => {
    expect(
      resolveInitialConvertWallets(btcWallet, usdWallet, {
        isMigrationConversion: true,
        lastFromCurrency: WalletCurrency.Btc,
      }),
    ).toEqual({ initialFromWallet: usdWallet, initialToWallet: btcWallet })
  })
})
