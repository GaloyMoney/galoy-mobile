import { Wallet, WalletCurrency } from "@app/graphql/generated"

type ConvertWalletFragment = Pick<Wallet, "id" | "balance" | "walletCurrency">

type InitialConvertWallets = {
  initialFromWallet: ConvertWalletFragment
  initialToWallet: ConvertWalletFragment
}

/**
 * The wallets the convert screen opens with. A migration conversion empties dollars into
 * bitcoin, so it opens USD to BTC. Every other entry opens in the direction the user last
 * flipped to, whatever the balances: it is their choice. Without one, it opens BTC to USD,
 * or USD to BTC when the bitcoin balance is empty. Undefined until both wallets are known,
 * matching the convert hook's "no wallets yet" state.
 */
export const resolveInitialConvertWallets = (
  btcWallet: ConvertWalletFragment | undefined,
  usdWallet: ConvertWalletFragment | undefined,
  {
    isMigrationConversion,
    lastFromCurrency,
  }: { isMigrationConversion: boolean; lastFromCurrency?: WalletCurrency },
): InitialConvertWallets | undefined => {
  if (!btcWallet || !usdWallet) return undefined

  const opensFromUsd =
    isMigrationConversion ||
    (lastFromCurrency ? lastFromCurrency === WalletCurrency.Usd : btcWallet.balance === 0)

  return opensFromUsd
    ? { initialFromWallet: usdWallet, initialToWallet: btcWallet }
    : { initialFromWallet: btcWallet, initialToWallet: usdWallet }
}
