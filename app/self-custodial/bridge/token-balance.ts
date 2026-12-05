import {
  type BreezSdkInterface,
  type GetInfoResponse,
  type TokenBalance,
} from "@breeztech/breez-sdk-spark-react-native"

import { toNumber } from "@app/utils/helper"

import { SparkToken, sparkTokenIdentifier } from "../config"
import { recordErrorOnce } from "../logging"

const listTokenBalances = (info: GetInfoResponse): TokenBalance[] =>
  info.tokenBalances instanceof Map
    ? [...info.tokenBalances.values()]
    : Object.values(info.tokenBalances ?? {})

export const findUsdbToken = (info: GetInfoResponse): TokenBalance | undefined => {
  const expectedIdentifier = sparkTokenIdentifier()
  // No token on this network: there is no balance to find, and nothing to report.
  if (expectedIdentifier === null) return undefined
  const match = listTokenBalances(info).find(
    (token) => token.tokenMetadata?.identifier === expectedIdentifier,
  )
  if (!match) {
    // A wallet that never held USDB legitimately has no entry; see the
    // USD-history guard in wallet-snapshot.ts for the defect sub-case.
    recordErrorOnce(
      `spark-token-not-found:${expectedIdentifier}`,
      new Error(
        `Spark token ${expectedIdentifier} not present in tokenBalances response`,
      ),
      { expected: true },
    )
  }
  return match
}

/**
 * The USDB the wallet holds, in base units, by the SDK's own count: the balance on screen
 * is rounded to the cent, and an amount taken from it can ask for more than is there or
 * leave dust behind. 0 when the wallet holds none.
 */
export const fetchUsdbBalance = async (sdk: BreezSdkInterface): Promise<bigint> => {
  const usdb = findUsdbToken(await sdk.getInfo({ ensureSynced: false }))
  return usdb ? BigInt(toNumber(usdb.balance)) : 0n
}

export const fetchUsdbDecimals = async (sdk: BreezSdkInterface): Promise<number> => {
  const info = await sdk.getInfo({ ensureSynced: false })
  const token = findUsdbToken(info)
  if (!token) return SparkToken.DefaultDecimals
  const decimals = token.tokenMetadata?.decimals
  if (decimals === undefined) {
    recordErrorOnce(
      "spark-token-decimals-missing",
      new Error(
        `Spark token decimals missing from metadata; falling back to ${SparkToken.DefaultDecimals}`,
      ),
    )
    return SparkToken.DefaultDecimals
  }
  return decimals
}
