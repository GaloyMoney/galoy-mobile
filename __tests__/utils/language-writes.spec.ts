import { createLanguageWrites } from "@app/utils/language-writes"

/** A write that answers only when told to, so a test can hold it on its way. */
const deferred = () => {
  let answer: () => void = () => undefined
  const done = new Promise<void>((resolve) => {
    answer = resolve
  })
  return { done, answer }
}

describe("language writes", () => {
  it("runs a pick only after the write already on its way", async () => {
    const writes = createLanguageWrites()
    const order: string[] = []
    const sync = deferred()

    const syncing = writes.writePhoneLanguage(async () => {
      order.push("sync sent")
      await sync.done
      order.push("sync answered")
    })
    const picking = writes.writePick(async () => {
      order.push("pick sent")
    })
    await Promise.resolve()
    expect(order).toEqual(["sync sent"])

    sync.answer()
    await Promise.all([syncing, picking])

    expect(order).toEqual(["sync sent", "sync answered", "pick sent"])
  })

  it("tells a sync on its way that a pick came after it", async () => {
    const writes = createLanguageWrites()
    const sync = deferred()
    const seen: boolean[] = []

    const started = deferred()
    const syncing = writes.writePhoneLanguage(async (isCurrent) => {
      seen.push(isCurrent())
      started.answer()
      await sync.done
      seen.push(isCurrent())
    })
    await started.done
    const picking = writes.writePick(async () => undefined)
    sync.answer()
    await Promise.all([syncing, picking])

    expect(seen).toEqual([true, false])
  })

  it("tells a sync still waiting its turn that a pick came after it", async () => {
    const writes = createLanguageWrites()
    const first = deferred()
    let isWaitingSyncCurrent: boolean | undefined

    const syncing = writes.writePhoneLanguage(() => first.done)
    const waiting = writes.writePhoneLanguage(async (isCurrent) => {
      isWaitingSyncCurrent = isCurrent()
    })
    const picking = writes.writePick(async () => undefined)
    first.answer()
    await Promise.all([syncing, waiting, picking])

    expect(isWaitingSyncCurrent).toBe(false)
  })

  it("keeps a sync asked for after a pick current", async () => {
    const writes = createLanguageWrites()
    let isLaterSyncCurrent: boolean | undefined

    await writes.writePick(async () => undefined)
    await writes.writePhoneLanguage(async (isCurrent) => {
      isLaterSyncCurrent = isCurrent()
    })

    expect(isLaterSyncCurrent).toBe(true)
  })

  it("runs the next write after one that failed, and hands each its own answer", async () => {
    const writes = createLanguageWrites()

    const failing = writes.writePhoneLanguage(async () => {
      throw new Error("Network request failed")
    })
    const picking = writes.writePick(async () => "saved")

    await expect(failing).rejects.toThrow("Network request failed")
    await expect(picking).resolves.toBe("saved")
  })
})
