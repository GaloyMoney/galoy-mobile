/**
 * Runs one guarded send per account and destination at a time.
 *
 * Each send reads what the one before it left, stores its own attempt, and only then goes
 * out. Two at once could both read that nothing is held before either stores anything,
 * and both go out under different keys, which no backend dedupe stops: a sender who left
 * review while a send was in flight can start another to the same destination. So a send
 * waits for every earlier one to its destination to finish, however it finished.
 *
 * A repeat of a send still queued or running (`sameSendKey`, its idempotency key: the same
 * send asked again before the first answered) joins it and answers with its outcome,
 * rather than going out again.
 */
export type DestinationTurns = <T>(
  destinationKey: string,
  sameSendKey: string,
  run: () => Promise<T>,
) => Promise<T>

const noop = () => undefined

export const createDestinationTurns = (): DestinationTurns => {
  /** The end of the queue to each destination: settles once its last send has finished. */
  const queues = new Map<string, Promise<void>>()
  /** Each send queued or running, by destination and key: what a repeat of it joins. */
  const running = new Map<string, Promise<unknown>>()

  return <T>(destinationKey: string, sameSendKey: string, run: () => Promise<T>) => {
    const sendKey = `${destinationKey}\n${sameSendKey}`
    const joined = running.get(sendKey)
    if (joined) return joined as Promise<T>

    const turn = queues.get(destinationKey) ?? Promise.resolve()
    const result = turn.then(run)
    const finished = result.then(noop, noop)
    queues.set(destinationKey, finished)
    running.set(sendKey, result)
    /** A repeat joins rather than replacing it, so the send is still the one held. */
    finished.then(() => {
      if (queues.get(destinationKey) === finished) queues.delete(destinationKey)
      running.delete(sendKey)
    })
    return result
  }
}

/** The turns every custodial send of this app launch takes. */
export const destinationTurns = createDestinationTurns()
