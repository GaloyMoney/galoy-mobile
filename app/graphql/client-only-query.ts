import { CountryCode } from "libphonenumber-js/mobile"
import { Region } from "react-native-maps"

import { ApolloClient, gql } from "@apollo/client"

import {
  BetaDocument,
  BetaQuery,
  CountryCodeDocument,
  CountryCodeQuery,
  InnerCircleValueDocument,
  InnerCircleValueQuery,
  IntroducingCirclesModalShownDocument,
  IntroducingCirclesModalShownQuery,
  RegionDocument,
  RegionQuery,
  UpgradeModalLastShownAtDocument,
  UpgradeModalLastShownAtQuery,
  DeviceSessionCountDocument,
  DeviceSessionCountQuery,
  TxLastSeenDocument,
  TxLastSeenQuery,
  WalletCurrency,
} from "./generated"

export default gql`
  # Legacy read-only source for the "always hide balance" setting, which now lives in
  # PersistentState. Kept so HideAmountContainer can adopt the value one last time for
  # users upgrading from an older build; removable after a couple of releases.
  query hideBalance {
    hideBalance @client
  }

  query beta {
    beta @client
  }

  query countryCode {
    countryCode @client
  }

  query region {
    region @client {
      latitude
      longitude
      latitudeDelta
      longitudeDelta
    }
  }

  query introducingCirclesModalShown {
    introducingCirclesModalShown @client
  }

  query innerCircleValue {
    innerCircleValue @client
  }

  query upgradeModalLastShownAt {
    upgradeModalLastShownAt @client
  }

  query deviceSessionCount {
    deviceSessionCount @client
  }

  # Legacy read-only source for the keypad currency, which now lives in PersistentState.
  # Kept so usePreferredAmountCurrency can still read a choice an older build left here;
  # removable after a couple of releases.
  query preferredAmountCurrency {
    preferredAmountCurrency @client
  }

  query txLastSeen($accountId: ID!) {
    txLastSeen(accountId: $accountId) @client {
      accountId
      btcId
      usdId
    }
  }
`

export const activateBeta = (client: ApolloClient<unknown>, status: boolean) => {
  try {
    client.writeQuery<BetaQuery>({
      query: BetaDocument,
      data: {
        __typename: "Query",
        beta: status,
      },
    })
  } catch {
    console.warn("impossible to update beta")
  }
}

export const updateCountryCode = (
  client: ApolloClient<unknown>,
  countryCode: CountryCode,
) => {
  try {
    client.writeQuery<CountryCodeQuery>({
      query: CountryCodeDocument,
      data: {
        __typename: "Query",
        countryCode,
      },
    })
  } catch {
    console.warn("impossible to update country code")
  }
}

export const updateMapLastCoords = (client: ApolloClient<unknown>, region: Region) => {
  try {
    client.writeQuery<RegionQuery>({
      query: RegionDocument,
      data: {
        __typename: "Query",
        region: {
          __typename: "Region",
          ...region,
        },
      },
    })
  } catch {
    console.warn("impossible to update map last coords")
  }
}

export const setIntroducingCirclesModalShown = (client: ApolloClient<unknown>) => {
  try {
    client.writeQuery<IntroducingCirclesModalShownQuery>({
      query: IntroducingCirclesModalShownDocument,
      data: {
        __typename: "Query",
        introducingCirclesModalShown: true,
      },
    })
  } catch {
    console.warn("unable to update introducingCirclesModalShown")
  }
}

export const setInnerCircleCachedValue = (
  client: ApolloClient<unknown>,
  innerCircleValue: number,
) => {
  try {
    client.writeQuery<InnerCircleValueQuery>({
      query: InnerCircleValueDocument,
      data: {
        __typename: "Query",
        innerCircleValue,
      },
    })
  } catch {
    console.warn("unable to update InnerCircleValueDocument")
  }
}

export const setUpgradeModalLastShownAt = (
  client: ApolloClient<unknown>,
  isoDatetime: string | null,
): string | null => {
  try {
    client.writeQuery<UpgradeModalLastShownAtQuery>({
      query: UpgradeModalLastShownAtDocument,
      data: {
        __typename: "Query",
        upgradeModalLastShownAt: isoDatetime,
      },
    })
    return isoDatetime
  } catch {
    return null
  }
}

export const setDeviceSessionCount = (
  client: ApolloClient<unknown>,
  count: number,
): number | null => {
  try {
    client.writeQuery<DeviceSessionCountQuery>({
      query: DeviceSessionCountDocument,
      data: { __typename: "Query", deviceSessionCount: count },
    })
    return count
  } catch {
    return null
  }
}

export const updateDeviceSessionCount = (
  client: ApolloClient<unknown>,
  { reset = false }: { reset?: boolean } = {},
): number | null => {
  if (reset) return setDeviceSessionCount(client, 0)

  const prev =
    client.readQuery<DeviceSessionCountQuery>({
      query: DeviceSessionCountDocument,
    })?.deviceSessionCount ?? 0

  return setDeviceSessionCount(client, prev + 1)
}

export const markTxLastSeenId = ({
  client,
  accountId,
  currency,
  id,
}: {
  client: ApolloClient<unknown>
  accountId: string
  currency: WalletCurrency
  id: string
}): string | null => {
  try {
    if (!id) return null

    const prev = client.readQuery<TxLastSeenQuery>({
      query: TxLastSeenDocument,
      variables: { accountId },
    })

    client.writeQuery<TxLastSeenQuery>({
      query: TxLastSeenDocument,
      variables: { accountId },
      data: {
        __typename: "Query",
        txLastSeen: {
          __typename: "TxLastSeen",
          accountId,
          btcId: currency === WalletCurrency.Btc ? id : prev?.txLastSeen?.btcId ?? "",
          usdId: currency === WalletCurrency.Usd ? id : prev?.txLastSeen?.usdId ?? "",
        },
      },
    })

    return id
  } catch (err) {
    console.error("Failed to mark transaction as seen:", err)
    return null
  }
}
