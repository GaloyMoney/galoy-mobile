import React, { useState, useEffect } from "react"
import { useNavigation } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles } from "@rn-vui/themed"
import { Screen } from "@app/components/screen"

import { useI18nContext } from "@app/i18n/i18n-react"
import { useAppConfig, useSaveSessionProfile } from "@app/hooks"
import { useAccountRegistry } from "@app/hooks/use-account-registry"
import { RootStackParamList } from "@app/navigation/stack-param-lists"
import { usePendingMigrationAccounts } from "@app/screens/account-migration/hooks"

import { ProfileRow } from "../../self-custodial/profile-row"
import { AccountDeleteContextProvider } from "../account-delete-context"

import { ProfileScreen } from "./profile"
import { fetchProfiles } from "./utils"
import { ScrollView, View } from "react-native"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { ctaBottomGap } from "@app/rne-theme/tokens"

export const SwitchAccount: React.FC = () => {
  const styles = useStyles()
  const { LL } = useI18nContext()
  const {
    appConfig: { token: currentToken },
  } = useAppConfig()
  const { saveProfile } = useSaveSessionProfile()

  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const { selfCustodialEntries, activeAccount } = useAccountRegistry()
  const { pendingAccountIds } = usePendingMigrationAccounts()

  /** Wallets provisioned mid-migration stay hidden until the flow activates them: an
   *  empty, unbacked account must never be switchable from here. */
  const visibleSelfCustodialEntries = selfCustodialEntries.filter(
    (entry) => entry.id === activeAccount?.id || !pendingAccountIds.has(entry.id),
  )

  const [profiles, setProfiles] = useState<ProfileProps[]>([])
  const [nextProfileToken, setNextProfileToken] = useState<string>()

  useEffect(() => {
    let isMounted = true

    const loadProfiles = async () => {
      let profilesList = await fetchProfiles(currentToken)
      if (profilesList.length === 0 && currentToken) {
        await saveProfile(currentToken)
        profilesList = await fetchProfiles(currentToken)
      }
      if (isMounted) {
        setProfiles(profilesList)
        setNextProfileToken(profilesList.find((profile) => !profile.selected)?.token)
      }
    }

    loadProfiles()
    return () => {
      isMounted = false
    }
  }, [saveProfile, currentToken])

  const handleAddNew = () => {
    navigation.navigate("getStarted")
  }

  return (
    <AccountDeleteContextProvider>
      <Screen keyboardShouldPersistTaps="handled">
        <ScrollView contentContainerStyle={styles.outer}>
          {profiles.map((profile, index) => (
            <ProfileScreen
              key={profile.accountId || profile.userId || index}
              {...profile}
              isFirstItem={index === 0}
              nextProfileToken={nextProfileToken}
            />
          ))}
          {visibleSelfCustodialEntries.map((entry, index) => (
            <ProfileRow
              key={entry.id}
              entry={entry}
              isFirstItem={profiles.length === 0 && index === 0}
            />
          ))}
        </ScrollView>
        <View style={styles.buttonsContainer}>
          <GaloyPrimaryButton
            onPress={handleAddNew}
            title={LL.ProfileScreen.addAccount()}
          />
        </View>
      </Screen>
    </AccountDeleteContextProvider>
  )
}

export const useStyles = makeStyles(() => ({
  outer: {
    marginTop: 4,
    paddingBottom: 20,
    flexDirection: "column",
  },
  buttonsContainer: {
    justifyContent: "flex-end",
    marginBottom: ctaBottomGap,
    marginHorizontal: 20,
  },
}))
