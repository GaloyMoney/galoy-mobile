/** Whether a phone-language sync still stands: false once a pick was asked for after it. */
export type IsCurrent = () => boolean

type LanguageWrites = {
  /**
   * A member's pick. It goes out after the write already on its way, so core gets it last,
   * and it supersedes every phone-language sync asked for before it.
   */
  writePick: <T>(write: () => Promise<T>) => Promise<T>
  /**
   * A phone-language sync, run after the writes asked for before it. `isCurrent` turns
   * false once a pick is asked for, so the sync can stop before it sends, and not record
   * itself as Default after.
   */
  writePhoneLanguage: <T>(write: (isCurrent: IsCurrent) => Promise<T>) => Promise<T>
}

const settle = () => undefined

/**
 * Core keeps one language per member, and both a pick and the phone-language sync write
 * it. Running them one at a time, in the order they were asked for, keeps the last one
 * asked for as the one core keeps.
 */
export const createLanguageWrites = (): LanguageWrites => {
  let previous: Promise<unknown> = Promise.resolve()
  let pickCount = 0

  const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
    const turn = previous.then(write)
    previous = turn.then(settle, settle)
    return turn
  }

  return {
    writePick: (write) => {
      pickCount += 1
      return inTurn(write)
    },
    writePhoneLanguage: (write) => {
      const picksBefore = pickCount
      return inTurn(() => write(() => pickCount === picksBefore))
    },
  }
}

/** One for the whole app, so every custodial language write takes its turn in it. */
export const languageWrites = createLanguageWrites()
