import { useCallback, useEffect } from "react"

import { StackActions, useNavigation } from "@react-navigation/native"

const BACKWARD_ACTIONS = ["GO_BACK", "POP"]

/**
 * Home once a send has gone out: the Home tab, selected explicitly. `popToTop` alone would
 * keep `Primary`'s nested state, so a send started from a contact on People would land back
 * on that contact. Back while a send is in flight, Sent's Close and the error sheet's Home
 * all leave this way.
 */
export const homeAfterSendAction = () => StackActions.popTo("Primary", { screen: "Home" })

/** Sent's Close: the Home tab, wherever the send started from. */
export const useGoHomeAfterSend = () => {
  const navigation = useNavigation()
  return useCallback(() => navigation.dispatch(homeAfterSendAction()), [navigation])
}

/**
 * While a send is in flight its outcome is not known yet, so back goes Home instead of
 * leaving review for a screen that could build the payment again: the header arrow, the
 * Android hardware back and the iOS swipe. Once the send has an outcome, back is given
 * back: a new amount or wallet to the same destination looks for this attempt before it
 * goes out, so it can't pay twice.
 *
 * Only backward actions are redirected: the reset to the completed screen goes through as
 * it is.
 */
export const useHomeOnBackWhileSending = (isSendInFlight: boolean) => {
  const navigation = useNavigation()

  useEffect(() => {
    if (!isSendInFlight) return
    navigation.setOptions({ gestureEnabled: false })

    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (!BACKWARD_ACTIONS.includes(event.data.action.type)) return
      event.preventDefault()
      navigation.dispatch(homeAfterSendAction())
    })
    /** React runs every cleanup of a commit before its effects, so a hold that takes over
     *  in the same commit (Sent's) still has the last word on the swipe. */
    return () => {
      unsubscribe()
      navigation.setOptions({ gestureEnabled: true })
    }
  }, [navigation, isSendInFlight])
}
