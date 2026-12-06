import React, { useEffect, useLayoutEffect, useRef } from "react"
import { ActivityIndicator, Pressable, View } from "react-native"

import { RouteProp, useNavigation, useRoute } from "@react-navigation/native"
import { NativeStackNavigationProp } from "@react-navigation/native-stack"
import { makeStyles, Text, useTheme } from "@rn-vui/themed"

import { GaloyIcon } from "@app/components/atomic/galoy-icon"
import { GaloyPrimaryButton } from "@app/components/atomic/galoy-primary-button"
import { GaloyTertiaryButton } from "@app/components/atomic/galoy-tertiary-button"
import {
  HEADER_ICON_TOUCH_SIZE,
  headerRightNoGlass,
  noHeaderRight,
} from "@app/components/header-no-glass"
import { RichText } from "@app/components/rich-text"
import { WarningCard } from "@app/components/warning-card"
import { ScreenSecurityGate } from "@app/components/screen-security-gate"
import { SuggestionBar } from "@app/components/suggestion-bar"
import { useI18nContext } from "@app/i18n/i18n-react"
import {
  isPhraseStep,
  PhraseStep,
  RootStackParamList,
} from "@app/navigation/stack-param-lists"
import { radius } from "@app/rne-theme/radius"
import { reportError } from "@app/utils/error-logging"
import { testProps } from "@app/utils/testProps"

import {
  MnemonicWordInput,
  type MnemonicWordInputHandle,
} from "@app/components/mnemonic-word-input"
import { OnboardingScreenLayout } from "../layouts"
import { isValidStepTwoWords } from "../utils"

import { RestoreStatus, useRestorePhrase } from "./hooks/use-restore-phrase"

type RestorePhraseRouteProp = RouteProp<RootStackParamList, "selfCustodialRestorePhrase">

type RestorePhraseContentProps = {
  step: PhraseStep
  restore: ReturnType<typeof useRestorePhrase>
}

/** The gate mounts this only once the screenshot guard is actually on — the typed
 *  words and the header Paste action must not exist while registration is pending.
 *  The phrase state itself is held above the gate and handed in, so an unmount
 *  hides the words without destroying them. */
const RestorePhraseContent: React.FC<RestorePhraseContentProps> = ({ step, restore }) => {
  const { LL } = useI18nContext()
  const styles = useStyles()
  const {
    theme: { colors },
  } = useTheme()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  const {
    stepWords,
    offset,
    setActiveIndex,
    updateWord,
    handlePaste,
    handlePasteFromClipboard,
    suggestions,
    selectSuggestion,
    isWordInvalid,
    stepValid,
    allValid,
    isValid,
    validationError,
    status,
    isStep1,
    handleContinue,
    handleRestore,
    focusRequest,
    clearFocusRequest,
  } = restore

  /** A misspelt word is the more specific problem, so it is shown on its own. The
   *  phrase check waits for every word to be a real one: a half-typed last word is not
   *  a wrong phrase yet. */
  const hasInvalidWord = stepWords.some((_, i) => isWordInvalid(offset + i))
  const showInvalidPhrase =
    !hasInvalidWord && (Boolean(validationError) || (!isStep1 && allValid && !isValid))

  const inputRefs = useRef<Array<MnemonicWordInputHandle | null>>([])

  useEffect(() => {
    if (focusRequest === null) return
    const localIndex = focusRequest - offset
    inputRefs.current[localIndex]?.focus()
    clearFocusRequest()
  }, [focusRequest, clearFocusRequest, offset])

  const pasteLabel = LL.RestoreScreen.paste()

  const openSupport = () => navigation.navigate("onboarding", { screen: "supportScreen" })

  // Step 1 -> step 2 updates params on this same mounted screen, so the Paste
  // button installed during step 1 has to be cleared explicitly here.
  useLayoutEffect(() => {
    if (!isStep1) {
      navigation.setOptions(noHeaderRight)
      return undefined
    }
    navigation.setOptions(
      headerRightNoGlass(() => (
        <GaloyTertiaryButton
          clear
          title={pasteLabel}
          onPress={handlePasteFromClipboard}
          containerStyle={styles.headerButton}
          {...testProps("restore-paste-button")}
          accessibilityLabel={pasteLabel}
        />
      )),
    )
    /** Header options outlive the component that set them — the route keeps the
     *  last value and unmounting the setter does not revert it. Without this the
     *  gate would hide the inputs while leaving Paste live in the header, one tap
     *  away from the clipboard, exactly while the guard is off. */
    return () => navigation.setOptions(noHeaderRight)
  }, [navigation, isStep1, handlePasteFromClipboard, pasteLabel, styles])

  if (status === RestoreStatus.Restoring) {
    return (
      <OnboardingScreenLayout>
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" />
          <Text style={styles.loadingText} {...testProps("restoring-text")}>
            {LL.RestoreScreen.restoring()}
          </Text>
        </View>
      </OnboardingScreenLayout>
    )
  }

  if (status === RestoreStatus.Error) {
    return (
      <OnboardingScreenLayout
        footer={
          <GaloyPrimaryButton
            title={LL.common.tryAgain()}
            onPress={handleRestore}
            {...testProps("restore-retry-button")}
          />
        }
      >
        <Text type="h1" {...testProps("restore-error-title")}>
          {LL.RestoreScreen.restoreFailed()}
        </Text>
      </OnboardingScreenLayout>
    )
  }

  const stepContent: Record<PhraseStep, { subtitle: string; button: string }> = {
    [PhraseStep.First]: {
      subtitle: LL.RestoreScreen.phraseSubtitleStep1(),
      button: LL.RestoreScreen.nextWords(),
    },
    [PhraseStep.Second]: {
      subtitle: LL.RestoreScreen.phraseSubtitleStep2(),
      button: LL.RestoreScreen.restore(),
    },
  }

  const { subtitle, button: buttonTitle } = stepContent[step]
  const buttonDisabled = isStep1 ? !stepValid : !isValid

  return (
    <OnboardingScreenLayout
      scrollable
      avoidKeyboard
      keyboardShouldPersistTaps="handled"
      footer={
        <>
          <SuggestionBar suggestions={suggestions} onSelect={selectSuggestion} />
          <GaloyPrimaryButton
            title={buttonTitle}
            disabled={buttonDisabled}
            onPress={isStep1 ? handleContinue : handleRestore}
            {...testProps("restore-button")}
          />
        </>
      }
    >
      <Text style={styles.subtitle}>{subtitle}</Text>

      {isStep1 && (
        <View style={styles.warningCard}>
          <WarningCard title={LL.RestoreScreen.recognizePhraseTitle()}>
            {LL.RestoreScreen.recognizePhraseBody()}
          </WarningCard>
        </View>
      )}

      <View style={styles.inputList}>
        {stepWords.map((word, i) => {
          const globalIndex = offset + i
          return (
            <MnemonicWordInput
              key={globalIndex}
              ref={(handle) => {
                inputRefs.current[i] = handle
              }}
              index={globalIndex}
              value={word}
              placeholder={`${LL.RestoreScreen.enterWord()} ${globalIndex + 1}`}
              onChangeText={(text) => {
                if (globalIndex === 0 && handlePaste(text)) return
                updateWord(globalIndex, text)
                setActiveIndex(globalIndex)
              }}
              onFocus={() => setActiveIndex(globalIndex)}
              correct={!isStep1 && isValid}
              wrong={showInvalidPhrase || isWordInvalid(globalIndex)}
              testID={`restore-word-${globalIndex}`}
            />
          )
        })}
      </View>

      {isStep1 && (
        <Pressable
          onPress={() => navigation.navigate("selfCustodialSeedQrScanner")}
          style={({ pressed }) => [
            styles.scanButton,
            pressed && styles.scanButtonPressed,
          ]}
          accessibilityRole="button"
          {...testProps("restore-scan-seed-qr")}
        >
          <Text type="p3" bold color={colors.accent}>
            {LL.RestoreScreen.scanSeedQr()}
          </Text>
          <GaloyIcon name="qr-code" size={16} color={colors.accent} />
        </Pressable>
      )}

      <View style={styles.errorContainer}>
        {(hasInvalidWord || showInvalidPhrase) && (
          <>
            <GaloyIcon name="warning" size={14} color={colors.error} />
            {hasInvalidWord ? (
              <Text style={styles.errorText} {...testProps("restore-error")}>
                {LL.RestoreScreen.invalidWord()}
              </Text>
            ) : (
              <RichText
                text={validationError ?? LL.RestoreScreen.invalidPhrase()}
                style={styles.errorText}
                tags={{ link: { style: styles.errorLink, onPress: openSupport } }}
              />
            )}
          </>
        )}
      </View>
    </OnboardingScreenLayout>
  )
}

export const RestorePhraseScreen: React.FC = () => {
  /** Deep links and navigation-state rehydration can deliver missing or malformed params
   *  despite the route type; a bare destructure threw into the app-wide ErrorBoundary,
   *  replacing the whole navigation tree (#4070). Fall back to step 1, where a restore
   *  starts anyway. Step 2 is only valid together with the words entered on step 1 —
   *  without them it renders inputs 7-12 over a phrase that can never validate. */
  const { params } = useRoute<RestorePhraseRouteProp>()
  const stepParam = params?.step
  const wordsParam = params?.words
  const wordsOk = isValidStepTwoWords(wordsParam)
  const hasValidParams =
    isPhraseStep(stepParam) && (stepParam === PhraseStep.First || wordsOk)
  const step = hasValidParams ? stepParam : PhraseStep.First
  const initialWords = hasValidParams && wordsOk ? wordsParam : undefined
  const scannedWords = params?.scannedWords
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()

  useEffect(() => {
    if (hasValidParams) return
    reportError(
      "Restore phrase route params missing",
      new Error("Route delivered no valid step/words combination"),
      { dedupKey: "restore-phrase-params-missing", alwaysRecord: true },
    )
  }, [hasValidParams])

  /** Held above the gate deliberately. The gate unmounts its subtree every time it
   *  re-activates (a theme flip re-acquires the guard to apply the new mask color),
   *  and the words the user has already typed must survive that. Safe to run here
   *  because its one mount effect, in useBip39Input, only tracks whether the keyboard
   *  is up: the clipboard read and the restore both hang off presses, so nothing
   *  sensitive happens before the guard is on. */
  const restore = useRestorePhrase({ step, initialWords })
  const { handlePaste } = restore

  /** A SeedQR scan comes back as a paste of all 12 words, so it takes the same path:
   *  words filled, then on to step 2 for review. Cleared first so the words don't stay
   *  behind in this route's params. */
  useEffect(() => {
    if (!scannedWords) return
    navigation.setParams({ scannedWords: undefined })
    handlePaste(scannedWords.join(" "))
  }, [scannedWords, navigation, handlePaste])

  return (
    // Input-only screen: the user types a phrase they already hold. Failing closed
    // here would lock a reinstalling user out of their funds on a device where
    // registration never succeeds, so the gate degrades to mounting the content
    // unprotected after its retries are exhausted. Deliberately no user-facing
    // warning on that degraded path: the failure is reported through reportError,
    // and a screenshot-protection warning would read as an error in a flow where
    // nothing went wrong from the user's side. Backup-phrase-confirm stays
    // fail-closed on purpose — a blocked confirm strands no funds, since the user
    // still holds the phrase and can restart the backup.
    <ScreenSecurityGate failOpen>
      <RestorePhraseContent step={step} restore={restore} />
    </ScreenSecurityGate>
  )
}

const useStyles = makeStyles(({ colors }) => ({
  subtitle: {
    fontSize: 16,
    lineHeight: 22,
    color: colors.textMuted,
    marginBottom: 20,
  },
  warningCard: {
    marginBottom: 20,
  },
  inputList: {
    gap: 10,
  },
  scanButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderRadius: radius.default,
    backgroundColor: colors.surfaceInteractive,
  },
  scanButtonPressed: {
    backgroundColor: colors.surfacePressed,
  },
  // The header touch box. `hitSlop` can't reach past the native header item, so the
  // box itself grows, its text kept against the right edge where it was.
  headerButton: {
    marginRight: 16,
    minWidth: HEADER_ICON_TOUCH_SIZE,
    minHeight: HEADER_ICON_TOUCH_SIZE,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  errorContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 20,
    marginTop: 12,
  },
  errorText: {
    color: colors.error,
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  errorLink: {
    color: colors.error,
    textDecorationLine: "underline",
  },
  centerContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
  },
}))
