import { renderHook } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { useTransferSides } from "@app/screens/conversion-flow/hooks/use-transfer-sides"
import { TransferWallet } from "@app/screens/conversion-flow/hooks/use-transfer-wallets"
import { CARD } from "@app/types/amounts"

const btcSide: TransferWallet = {
  id: "btc-wallet",
  balance: 22,
  walletCurrency: WalletCurrency.Btc,
  kind: WalletCurrency.Btc,
}
const usdSide: TransferWallet = {
  id: "usd-wallet",
  balance: 5233,
  walletCurrency: WalletCurrency.Usd,
  kind: WalletCurrency.Usd,
}
const cardSide = (balance: number): TransferWallet => ({
  id: "card-1",
  balance,
  walletCurrency: WalletCurrency.Btc,
  kind: CARD,
})

type Input = Parameters<typeof useTransferSides>[0]

const setWallets = jest.fn()
const saveChoice = jest.fn()

const sidesFor = (overrides: Partial<Input> = {}) =>
  renderHook(() =>
    useTransferSides({
      transferWallets: {
        [WalletCurrency.Btc]: btcSide,
        [WalletCurrency.Usd]: usdSide,
        [CARD]: cardSide(125000),
      },
      fromWallet: cardSide(125000),
      toWallet: btcSide,
      setWallets,
      saveChoice,
      ...overrides,
    }),
  ).result.current

describe("useTransferSides", () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it("brings a balance that moved after it was chosen into its side", () => {
    sidesFor({ fromWallet: cardSide(0) })

    expect(setWallets).toHaveBeenCalledWith({
      fromWallet: cardSide(125000),
      toWallet: btcSide,
    })
  })

  it("leaves sides that hold what their balances hold now", () => {
    sidesFor()

    expect(setWallets).not.toHaveBeenCalled()
  })

  it("leaves the sides alone while a balance is not offered", () => {
    sidesFor({
      fromWallet: cardSide(0),
      transferWallets: {
        [WalletCurrency.Btc]: btcSide,
        [WalletCurrency.Usd]: usdSide,
        [CARD]: undefined,
      },
    })

    expect(setWallets).not.toHaveBeenCalled()
  })

  it("does nothing before both sides are chosen", () => {
    sidesFor({ fromWallet: undefined, toWallet: undefined })

    expect(setWallets).not.toHaveBeenCalled()
  })

  it("saves a wallet chosen as the source", () => {
    sidesFor().saveSource(usdSide)

    expect(saveChoice).toHaveBeenCalledWith({ fromCurrency: WalletCurrency.Usd })
  })

  it("never saves the card as the source", () => {
    sidesFor().saveSource(cardSide(125000))

    expect(saveChoice).not.toHaveBeenCalled()
  })
})
