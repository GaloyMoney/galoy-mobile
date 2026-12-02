import {
  type BreezSdkInterface,
  type Network,
} from "@breeztech/breez-sdk-spark-react-native"

import { PaymentType } from "@blinkbitcoin/blink-client"

import { parseSparkAddress } from "@app/self-custodial/bridge"
import { wrapDestination } from "@app/self-custodial/payment-details/wrap-destination"
import { isIssuedOnchainAddressOf } from "@app/self-custodial/storage/onchain-address-history"

import { parseDestination } from "./index"
import {
  InvalidDestinationReason,
  isUnresolvedUsername,
  type ParseDestinationParams,
  type ParseDestinationResult,
} from "./index.types"
import { resolveSparkDestination } from "./spark"
import { resolveUsername } from "./resolve-username"

export type SparkSession = {
  sdk: BreezSdkInterface | null
  network: Network
  /**
   * The account the SDK is connected as, whose issued on-chain addresses are its own.
   * Required, null before the SDK is connected, so a caller cannot leave the own-address
   * check out by omission.
   */
  accountId: string | null
}

/**
 * Rejects an on-chain destination that is one of the wallet's own deposit addresses.
 * The check reads only what the receive screen recorded, so an address it cannot place
 * goes through as before.
 */
const rejectOwnOnchainAddress = async (
  destination: ParseDestinationResult,
  accountId: string | null,
): Promise<ParseDestinationResult> => {
  if (!accountId) return destination
  if (!destination.valid) return destination
  const { validDestination } = destination
  if (validDestination.paymentType !== PaymentType.Onchain) return destination
  const isOwnAddress = await isIssuedOnchainAddressOf(accountId, validDestination.address)
  if (!isOwnAddress) return destination
  return {
    valid: false,
    invalidReason: InvalidDestinationReason.OwnOnchainAddress,
    invalidPaymentDestination: validDestination,
  }
}

/**
 * parseDestination with account-aware resolution: a custodial sender re-tries a Blink
 * username that is not a custodial account as a lightning address over LNURL; a
 * self-custodial sender resolves and wraps through the connected SDK.
 * Surrounding whitespace is trimmed off the raw input before any parsing.
 */
export const resolveDestination = async (
  rawParams: ParseDestinationParams,
  session: SparkSession,
  lnAddressHostname: string,
): Promise<ParseDestinationResult> => {
  const params = { ...rawParams, rawInput: rawParams.rawInput.trim() }
  const { sdk, network, accountId } = session
  if (!sdk) {
    const parsed = await parseDestination(params)
    if (isUnresolvedUsername(parsed)) {
      return parseDestination({ ...params, preferLnurlForInternalHandles: true })
    }
    return parsed
  }

  const sparkParsed = await parseSparkAddress(sdk, params.rawInput, network)
  if (sparkParsed) {
    return wrapDestination(resolveSparkDestination(sparkParsed), sdk)
  }

  /**
   * A self-custodial wallet has no token for the intraledger mutation a Blink handle
   * would otherwise resolve to, so its own accounts are paid over lightning like
   * anyone else's. Its domains are declared for the same reason the flag is set: they
   * are what lets a Blink pay code be recognised as naming an account rather than
   * being fetched as an opaque lnurl, which is what showed the pay host on screen.
   */
  const selfCustodialParams = {
    ...params,
    preferLnurlForInternalHandles: true,
    canPayIntraledger: false,
  }
  const parsed = await parseDestination(selfCustodialParams)
  const destination = await resolveUsername(parsed, lnAddressHostname, (rawInput) =>
    parseDestination({ ...selfCustodialParams, rawInput }),
  )
  const checked = await rejectOwnOnchainAddress(destination, accountId)
  return wrapDestination(checked, sdk)
}
