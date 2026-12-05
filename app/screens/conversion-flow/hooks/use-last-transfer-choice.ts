import { useCallback, useState } from "react"

import { usePersistentStateContext } from "@app/store/persistent-state"
import {
  getLastTransferChoice,
  LastTransferChoice,
  withLastTransferChoice,
} from "@app/store/persistent-state/last-transfer-choice"

/**
 * The choices the user last left Transfer on, read once: the screen opens on them, and
 * what the user picks from here on is saved for the next visit, not applied again.
 */
export const useLastTransferChoice = () => {
  const { persistentState, updateState } = usePersistentStateContext()
  const [openingChoice] = useState(() => getLastTransferChoice(persistentState))

  const saveChoice = useCallback(
    (choice: LastTransferChoice) =>
      updateState((prev) => prev && withLastTransferChoice(prev, choice)),
    [updateState],
  )

  return { openingChoice, saveChoice }
}
