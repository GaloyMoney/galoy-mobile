import { it } from "@jest/globals"
import { renderHook, act } from "@testing-library/react-native"

import { useAddToWallet } from "@app/screens/card-screen/hooks/use-add-to-wallet"
import { WalletAddResult, WalletEligibility } from "@app/screens/card-screen/types"

const mockClient = { name: "apollo-client" }
jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useApolloClient: () => mockClient,
}))

const mockConfirmWalletAdd = jest.fn()
jest.mock("@app/graphql/generated", () => ({
  ...jest.requireActual("@app/graphql/generated"),
  useCardWalletAddConfirmMutation: () => [mockConfirmWalletAdd],
}))

const mockFetchCardProvisioningData = jest.fn()
jest.mock("@app/screens/card-screen/utils/card-provisioning-data", () => ({
  fetchCardProvisioningData: (...args: readonly unknown[]) =>
    mockFetchCardProvisioningData(...args),
}))

const mockCheckWalletEligibility = jest.fn()
const mockAddCardToWallet = jest.fn()
const mockConfirmCardInWallet = jest.fn()
jest.mock("@app/screens/card-screen/utils/wallet-provisioning", () => ({
  checkWalletEligibility: (...args: readonly unknown[]) =>
    mockCheckWalletEligibility(...args),
  addCardToWallet: (...args: readonly unknown[]) => mockAddCardToWallet(...args),
  confirmCardInWallet: (...args: readonly unknown[]) => mockConfirmCardInWallet(...args),
}))

let mockIsFocused = true
/** One navigation object per screen, as react-navigation keeps it across draws. */
const mockNavigation = { isFocused: () => mockIsFocused }
jest.mock("@react-navigation/native", () => ({
  useNavigation: () => mockNavigation,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: { errors: { unexpectedError: () => "Unexpected error occurred" } },
  }),
}))

const mockToastShow = jest.fn()
jest.mock("@app/utils/toast", () => ({
  toastShow: (...args: readonly unknown[]) => mockToastShow(...args),
}))

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const renderWithCard = async (cardId = "card-1", lastFour = "4242") => {
  const hook = renderHook(
    ({ id, digits }: { id: string | undefined; digits: string | undefined }) =>
      useAddToWallet(id, digits),
    { initialProps: { id: cardId, digits: lastFour } },
  )
  await act(async () => {})
  return hook
}

/** A card the hook has not recorded yet in this run, since recorded cards are kept for
 *  the whole run of the app. */
let heldCardCount = 0
const newHeldCardId = () => {
  heldCardCount += 1
  return `held-card-${heldCardCount}`
}

describe("useAddToWallet", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsFocused = true
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Eligible)
    mockConfirmCardInWallet.mockResolvedValue(WalletAddResult.Added)
    mockConfirmWalletAdd.mockResolvedValue({
      data: { cardWalletAddConfirm: { id: "card-1", walletAddedAt: "2026-11-30" } },
    })
  })

  describe("eligibility", () => {
    it("cannot add without a card and never asks the wallet", async () => {
      const { result } = renderHook(() => useAddToWallet(undefined, undefined))
      await act(async () => {})

      expect(result.current.canAddToWallet).toBe(false)
      expect(mockCheckWalletEligibility).not.toHaveBeenCalled()
    })

    it("cannot add without the last four digits and never asks the wallet", async () => {
      const { result } = renderHook(() => useAddToWallet("card-1", undefined))
      await act(async () => {})

      expect(result.current.canAddToWallet).toBe(false)
      expect(mockCheckWalletEligibility).not.toHaveBeenCalled()
    })

    it("can add once the wallet accepts the card", async () => {
      const { result } = await renderWithCard()

      expect(mockCheckWalletEligibility).toHaveBeenCalledWith({
        cardId: "card-1",
        lastFour: "4242",
      })
      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isWalletUnavailable).toBe(false)
    })

    it("is unavailable only when the wallet cannot take cards at all", async () => {
      mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Unavailable)

      const { result } = await renderWithCard()

      expect(result.current.canAddToWallet).toBe(false)
      expect(result.current.isWalletUnavailable).toBe(true)
    })

    it("keeps the button to try again when the wallet check fails", async () => {
      mockCheckWalletEligibility.mockRejectedValue(new Error("wallet unreachable"))

      const { result } = await renderWithCard()

      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isWalletUnavailable).toBe(false)
    })

    it("neither offers nor passes over a card Google is still provisioning", async () => {
      mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Pending)

      const { result } = await renderWithCard()

      expect(result.current.canAddToWallet).toBe(false)
      expect(result.current.isWalletUnavailable).toBe(false)
      expect(mockConfirmCardInWallet).not.toHaveBeenCalled()
    })

    it("is not known to be unavailable while the wallet is still checking", async () => {
      mockCheckWalletEligibility.mockReturnValue(deferred<WalletEligibility>().promise)

      const { result } = await renderWithCard()

      expect(result.current.canAddToWallet).toBe(false)
      expect(result.current.isWalletUnavailable).toBe(false)
    })

    it("ignores the answer for a card that is no longer shown", async () => {
      const staleCheck = deferred<WalletEligibility>()
      mockCheckWalletEligibility.mockReturnValueOnce(staleCheck.promise)
      mockCheckWalletEligibility.mockResolvedValueOnce(WalletEligibility.Unavailable)

      const { result, rerender } = await renderWithCard("card-1")
      rerender({ id: "card-2", digits: "4242" })
      await act(async () => {
        staleCheck.resolve(WalletEligibility.Eligible)
      })

      expect(mockCheckWalletEligibility).toHaveBeenLastCalledWith({
        cardId: "card-2",
        lastFour: "4242",
      })
      expect(result.current.canAddToWallet).toBe(false)
    })
  })

  describe("a card the wallet already holds", () => {
    beforeEach(() => {
      mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.AlreadyHeld)
    })

    it("is recorded with blink-card, never pushed to the wallet again", async () => {
      const cardId = newHeldCardId()

      const { result } = await renderWithCard(cardId)

      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
      expect(mockConfirmCardInWallet).toHaveBeenCalledWith(
        { cardId, lastFour: "4242" },
        expect.any(Function),
      )
      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.canAddToWallet).toBe(false)
      expect(result.current.isWalletUnavailable).toBe(false)
    })

    it("is recorded once per run, however many screens show it", async () => {
      const cardId = newHeldCardId()

      await renderWithCard(cardId)
      await renderWithCard(cardId)

      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
    })

    it("is recorded again by the next screen when the record failed", async () => {
      const cardId = newHeldCardId()
      mockConfirmCardInWallet.mockResolvedValueOnce(WalletAddResult.Unconfirmed)

      await renderWithCard(cardId)
      await renderWithCard(cardId)

      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(2)
    })

    it("says so when the record fails, and the button retries only the record", async () => {
      mockConfirmCardInWallet.mockResolvedValueOnce(WalletAddResult.Unconfirmed)
      const { result } = await renderWithCard(newHeldCardId())
      await act(async () => {})

      expect(result.current.canAddToWallet).toBe(true)
      expect(mockToastShow).toHaveBeenCalledTimes(1)

      let answer: WalletAddResult | undefined
      await act(async () => {
        answer = await result.current.addToWallet()
      })

      expect(answer).toBe(WalletAddResult.Added)
      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(2)
      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.canAddToWallet).toBe(false)
    })

    it("keeps the button quietly while the wallet is busy with another card", async () => {
      mockConfirmCardInWallet.mockResolvedValueOnce(WalletAddResult.Busy)

      const { result } = await renderWithCard(newHeldCardId())
      await act(async () => {})

      expect(result.current.canAddToWallet).toBe(true)
      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("keeps the record retry when the retry finds the wallet busy", async () => {
      mockConfirmCardInWallet
        .mockResolvedValueOnce(WalletAddResult.Unconfirmed)
        .mockResolvedValueOnce(WalletAddResult.Busy)
      const { result } = await renderWithCard(newHeldCardId())
      await act(async () => {})

      await act(async () => {
        await result.current.addToWallet()
      })
      expect(result.current.canAddToWallet).toBe(true)

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(3)
      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.canAddToWallet).toBe(false)
    })

    it("keeps the record retry when the add it joined came too late to open", async () => {
      mockConfirmCardInWallet
        .mockResolvedValueOnce(WalletAddResult.Unconfirmed)
        .mockResolvedValueOnce(WalletAddResult.Stale)
      const { result } = await renderWithCard(newHeldCardId())
      await act(async () => {})

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.canAddToWallet).toBe(true)
    })

    it("keeps a failed record's error off a screen the user moved on from", async () => {
      mockIsFocused = false
      mockConfirmCardInWallet.mockResolvedValueOnce(WalletAddResult.Unconfirmed)

      const { result } = await renderWithCard(newHeldCardId())
      await act(async () => {})

      expect(result.current.canAddToWallet).toBe(true)
      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("never records a card switched in after one the wallet holds", async () => {
      const heldCardId = newHeldCardId()
      const { rerender } = await renderWithCard(heldCardId)
      const nextCardCheck = deferred<WalletEligibility>()
      mockCheckWalletEligibility.mockReturnValueOnce(nextCardCheck.promise)

      rerender({ id: "card-next", digits: "5555" })
      await act(async () => {})

      expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
      expect(mockConfirmCardInWallet).toHaveBeenCalledWith(
        { cardId: heldCardId, lastFour: "4242" },
        expect.any(Function),
      )
    })
  })

  describe("addToWallet", () => {
    it("marks the card as being added until the wallet answers", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result } = await renderWithCard()

      act(() => {
        result.current.addToWallet()
      })

      expect(result.current.isAdding).toBe(true)

      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      expect(result.current.isAdding).toBe(false)
    })

    it("stops offering the card once the wallet holds it and blink-card recorded it", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Added)
      const { result } = await renderWithCard()

      let answer: WalletAddResult | undefined
      await act(async () => {
        answer = await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).toHaveBeenCalledWith(
        { cardId: "card-1", lastFour: "4242" },
        {
          fetchData: expect.any(Function),
          confirm: expect.any(Function),
          isAskerInFront: expect.any(Function),
        },
      )
      expect(answer).toBe(WalletAddResult.Added)
      expect(result.current.canAddToWallet).toBe(false)
    })

    it("keeps offering the card when the user cancels", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Cancelled)
      const { result } = await renderWithCard()

      let answer: WalletAddResult | undefined
      await act(async () => {
        answer = await result.current.addToWallet()
      })

      expect(answer).toBe(WalletAddResult.Cancelled)
      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isAdding).toBe(false)
      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("shows an error and keeps offering the card when adding fails", async () => {
      mockAddCardToWallet.mockRejectedValue(new Error("provisioning failed"))
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Unexpected error occurred" }),
      )
      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isAdding).toBe(false)
    })

    it("keeps offering the card quietly while the wallet is busy with another one", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Busy)
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isAdding).toBe(false)
      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("starts one wallet add at a time and stays busy until it answers", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result } = await renderWithCard()

      await act(async () => {
        result.current.addToWallet()
        await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).toHaveBeenCalledTimes(1)
      expect(result.current.isAdding).toBe(true)

      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      expect(result.current.isAdding).toBe(false)
    })

    describe("the wallet sheet", () => {
      const pressAdd = async (hook: Awaited<ReturnType<typeof renderWithCard>>) => {
        mockAddCardToWallet.mockResolvedValue(WalletAddResult.Added)
        await act(async () => {
          await hook.result.current.addToWallet()
        })
        const [, { isAskerInFront }] = mockAddCardToWallet.mock.calls[0]
        return isAskerInFront as () => boolean
      }

      it("may open while the screen is in front, and not once it is left or gone", async () => {
        const hook = await renderWithCard()
        const isAskerInFront = await pressAdd(hook)

        expect(isAskerInFront()).toBe(true)
        mockIsFocused = false
        expect(isAskerInFront()).toBe(false)
        mockIsFocused = true
        expect(isAskerInFront()).toBe(true)
        hook.unmount()
        expect(isAskerInFront()).toBe(false)
      })

      it("may not open once another card is switched in", async () => {
        const hook = await renderWithCard("card-1")
        const isAskerInFront = await pressAdd(hook)

        hook.rerender({ id: "card-2", digits: "4242" })
        await act(async () => {})

        expect(isAskerInFront()).toBe(false)
      })
    })

    it("does nothing without a card", async () => {
      const { result } = renderHook(() => useAddToWallet(undefined, undefined))
      await act(async () => {})

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.isAdding).toBe(false)
    })

    it("asks blink-card for the wallet's data through the app's client", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Added)
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })
      const [, { fetchData }] = mockAddCardToWallet.mock.calls[0]
      fetchData("card-1")

      expect(mockFetchCardProvisioningData).toHaveBeenCalledWith(mockClient, "card-1")
    })
  })

  describe("blink-card's record of the add", () => {
    const confirmOfFirstAdd = async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Added)
      const { result } = await renderWithCard()
      await act(async () => {
        await result.current.addToWallet()
      })
      const [, { confirm }] = mockAddCardToWallet.mock.calls[0]
      return confirm as (cardId: string) => Promise<void>
    }

    it("records the card through cardWalletAddConfirm", async () => {
      const confirm = await confirmOfFirstAdd()

      await confirm("card-1")

      expect(mockConfirmWalletAdd).toHaveBeenCalledWith({
        variables: { input: { cardId: "card-1" } },
      })
    })

    it("fails the record when blink-card answers without the date it was added", async () => {
      const confirm = await confirmOfFirstAdd()
      mockConfirmWalletAdd.mockResolvedValue({
        data: { cardWalletAddConfirm: { id: "card-1", walletAddedAt: null } },
      })

      await expect(confirm("card-1")).rejects.toThrow()
    })

    it("stays on the step, says so, and retries only the record", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Unconfirmed)
      const { result } = await renderWithCard()

      let answer: WalletAddResult | undefined
      await act(async () => {
        answer = await result.current.addToWallet()
      })

      expect(answer).toBe(WalletAddResult.Unconfirmed)
      expect(mockToastShow).toHaveBeenCalledTimes(1)
      expect(result.current.canAddToWallet).toBe(true)

      await act(async () => {
        answer = await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).toHaveBeenCalledTimes(1)
      expect(mockConfirmCardInWallet).toHaveBeenCalledWith(
        { cardId: "card-1", lastFour: "4242" },
        expect.any(Function),
      )
      expect(answer).toBe(WalletAddResult.Added)
      expect(result.current.canAddToWallet).toBe(false)
    })
  })

  describe("a wallet check that failed", () => {
    beforeEach(() => {
      mockCheckWalletEligibility.mockRejectedValueOnce(new Error("wallet unreachable"))
    })

    it("asks the wallet again on the next press, then adds the card", async () => {
      mockAddCardToWallet.mockResolvedValue(WalletAddResult.Added)
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(2)
      expect(mockAddCardToWallet).toHaveBeenCalledTimes(1)
      expect(result.current.canAddToWallet).toBe(false)
    })

    it("passes over a wallet the second check finds unavailable", async () => {
      mockCheckWalletEligibility.mockResolvedValueOnce(WalletEligibility.Unavailable)
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(result.current.isWalletUnavailable).toBe(true)
    })

    it("says so and keeps the button when the wallet still cannot be asked", async () => {
      mockCheckWalletEligibility.mockRejectedValueOnce(new Error("wallet unreachable"))
      const { result } = await renderWithCard()

      await act(async () => {
        await result.current.addToWallet()
      })

      expect(mockAddCardToWallet).not.toHaveBeenCalled()
      expect(mockToastShow).toHaveBeenCalledTimes(1)
      expect(result.current.canAddToWallet).toBe(true)
    })

    it("keeps a late second check off a card switched in meanwhile", async () => {
      const secondCheck = deferred<WalletEligibility>()
      mockCheckWalletEligibility.mockReturnValueOnce(secondCheck.promise)
      const { result, rerender } = await renderWithCard("card-1")

      let press: Promise<WalletAddResult | undefined> | undefined
      await act(async () => {
        press = result.current.addToWallet()
      })
      rerender({ id: "card-2", digits: "4242" })
      await act(async () => {})
      await act(async () => {
        secondCheck.resolve(WalletEligibility.Unavailable)
        await press
      })

      expect(result.current.isWalletUnavailable).toBe(false)
      expect(result.current.canAddToWallet).toBe(true)
    })

    /** The wallet sheet would add a card that is no longer the one in front. */
    describe("a second check that says Eligible late", () => {
      const pressWithLateEligible = async () => {
        const secondCheck = deferred<WalletEligibility>()
        mockCheckWalletEligibility.mockReturnValueOnce(secondCheck.promise)
        const hook = await renderWithCard("card-1")
        let press: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
        await act(async () => {
          press = hook.result.current.addToWallet()
        })
        const answerEligible = async () => {
          let answer: WalletAddResult | undefined
          await act(async () => {
            secondCheck.resolve(WalletEligibility.Eligible)
            answer = await press
          })
          return answer
        }
        return { ...hook, answerEligible }
      }

      it("opens no wallet sheet for a card switched in meanwhile", async () => {
        const { rerender, answerEligible } = await pressWithLateEligible()
        rerender({ id: "card-2", digits: "4242" })
        await act(async () => {})

        await answerEligible()

        expect(mockAddCardToWallet).not.toHaveBeenCalled()
      })

      it("opens no wallet sheet once the screen is left", async () => {
        const { answerEligible } = await pressWithLateEligible()
        mockIsFocused = false

        const answer = await answerEligible()

        expect(answer).toBe(WalletAddResult.Stale)
        expect(mockAddCardToWallet).not.toHaveBeenCalled()
      })

      it("opens no wallet sheet once the screen is gone", async () => {
        const { unmount, answerEligible } = await pressWithLateEligible()
        unmount()

        await answerEligible()

        expect(mockAddCardToWallet).not.toHaveBeenCalled()
      })
    })
  })

  describe("an answer that comes late", () => {
    it("is stale once the screen is left, and stops offering the card", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result } = await renderWithCard()

      let answer: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
      act(() => {
        answer = result.current.addToWallet()
      })
      mockIsFocused = false
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      await expect(answer).resolves.toBe(WalletAddResult.Stale)
      expect(result.current.canAddToWallet).toBe(false)
    })

    it("is stale once the screen is gone", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result, unmount } = await renderWithCard()

      let answer: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
      act(() => {
        answer = result.current.addToWallet()
      })
      unmount()
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      await expect(answer).resolves.toBe(WalletAddResult.Stale)
    })

    it("is stale for a card switched mid-add, which stays offered", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result, rerender } = await renderWithCard("card-1")

      let answer: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
      act(() => {
        answer = result.current.addToWallet()
      })
      rerender({ id: "card-2", digits: "4242" })
      await act(async () => {})
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      await expect(answer).resolves.toBe(WalletAddResult.Stale)
      expect(result.current.canAddToWallet).toBe(true)
      expect(result.current.isAdding).toBe(false)
    })

    it("is stale for an unconfirmed add too, and raises no toast elsewhere", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(pendingAdd.promise)
      const { result } = await renderWithCard()

      let answer: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
      act(() => {
        answer = result.current.addToWallet()
      })
      mockIsFocused = false
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Unconfirmed)
      })

      await expect(answer).resolves.toBe(WalletAddResult.Stale)
      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("drops the error of an add whose card is no longer shown", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(
        pendingAdd.promise.then(() => Promise.reject(new Error("provisioning failed"))),
      )
      const { result, rerender } = await renderWithCard("card-1")

      act(() => {
        result.current.addToWallet()
      })
      rerender({ id: "card-2", digits: "4242" })
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      expect(mockToastShow).not.toHaveBeenCalled()
    })

    it("keeps the error off a screen the user moved on from", async () => {
      const pendingAdd = deferred<WalletAddResult>()
      mockAddCardToWallet.mockReturnValue(
        pendingAdd.promise.then(() => Promise.reject(new Error("provisioning failed"))),
      )
      const { result } = await renderWithCard()

      act(() => {
        result.current.addToWallet()
      })
      mockIsFocused = false
      await act(async () => {
        pendingAdd.resolve(WalletAddResult.Added)
      })

      expect(mockToastShow).not.toHaveBeenCalled()
      expect(result.current.isAdding).toBe(false)
    })
  })
})

/** Google settles a token it is still provisioning on its own, so the wallet is looked
 *  at again while the screen is in front, and the card is recorded once it lands. */
describe("useAddToWallet for a card Google is still provisioning", () => {
  const RECHECK_MS = 3000
  const waitForRecheck = async () => {
    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockIsFocused = true
    mockCheckWalletEligibility
      .mockReset()
      .mockResolvedValueOnce(WalletEligibility.Pending)
    mockConfirmCardInWallet.mockResolvedValue(WalletAddResult.Added)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("says so, and records the card once it lands, never adding it", async () => {
    mockCheckWalletEligibility
      .mockResolvedValueOnce(WalletEligibility.Pending)
      .mockResolvedValue(WalletEligibility.AlreadyHeld)
    const cardId = newHeldCardId()

    const { result } = await renderWithCard(cardId)
    expect(result.current.isWalletSettling).toBe(true)
    await waitForRecheck()
    expect(result.current.isWalletSettling).toBe(true)
    expect(mockConfirmCardInWallet).not.toHaveBeenCalled()
    await waitForRecheck()
    await waitForRecheck()

    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(3)
    expect(result.current.isWalletSettling).toBe(false)
    expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
    expect(mockConfirmCardInWallet).toHaveBeenCalledWith(
      { cardId, lastFour: "4242" },
      expect.any(Function),
    )
    expect(mockAddCardToWallet).not.toHaveBeenCalled()
    expect(result.current.canAddToWallet).toBe(false)
  })

  it("offers the add once Google drops the token", async () => {
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Eligible)

    const { result } = await renderWithCard()
    expect(result.current.canAddToWallet).toBe(false)
    await waitForRecheck()

    expect(result.current.isWalletSettling).toBe(false)
    expect(result.current.canAddToWallet).toBe(true)
  })

  /** A failed check is no news about a token Google is still provisioning. */
  it("keeps watching through a failed check, and records the card once it lands", async () => {
    mockCheckWalletEligibility
      .mockResolvedValueOnce(WalletEligibility.Error)
      .mockResolvedValue(WalletEligibility.AlreadyHeld)
    const cardId = newHeldCardId()

    const { result } = await renderWithCard(cardId)
    await waitForRecheck()
    expect(result.current.isWalletSettling).toBe(true)
    expect(result.current.canAddToWallet).toBe(false)
    await waitForRecheck()

    expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
    expect(mockAddCardToWallet).not.toHaveBeenCalled()
    expect(result.current.isWalletSettling).toBe(false)
  })

  it("is never pushed to the wallet while it is watched", async () => {
    const { result } = await renderWithCard()

    let answer: WalletAddResult | undefined = WalletAddResult.Added
    await act(async () => {
      answer = await result.current.addToWallet()
    })

    expect(answer).toBeUndefined()
    expect(mockAddCardToWallet).not.toHaveBeenCalled()
  })

  it("waits while the screen is not in front, and looks again once it is", async () => {
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.Eligible)
    const { result } = await renderWithCard()
    mockIsFocused = false

    await waitForRecheck()
    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(1)

    mockIsFocused = true
    await waitForRecheck()
    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(2)
    expect(result.current.canAddToWallet).toBe(true)
  })

  it("stops looking once the screen is gone", async () => {
    const { unmount } = await renderWithCard()
    unmount()

    await waitForRecheck()

    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(1)
  })

  it("stops watching a card switched out, even when its last check answers late", async () => {
    const lateCheck = deferred<WalletEligibility>()
    mockCheckWalletEligibility
      .mockReturnValueOnce(lateCheck.promise)
      .mockResolvedValue(WalletEligibility.Eligible)
    const { rerender } = await renderWithCard("card-1")
    await waitForRecheck()
    rerender({ id: "card-2", digits: "4242" })
    await act(async () => {
      lateCheck.resolve(WalletEligibility.Pending)
    })

    await waitForRecheck()
    await waitForRecheck()

    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(3)
  })

  it("keeps a late answer for a card switched out off the card switched in", async () => {
    const lateCheck = deferred<WalletEligibility>()
    mockCheckWalletEligibility
      .mockReturnValueOnce(lateCheck.promise)
      .mockResolvedValueOnce(WalletEligibility.Eligible)
    const { result, rerender } = await renderWithCard("card-1")
    await waitForRecheck()

    rerender({ id: "card-2", digits: "4242" })
    await act(async () => {})
    expect(result.current.canAddToWallet).toBe(true)
    await act(async () => {
      lateCheck.resolve(WalletEligibility.AlreadyHeld)
    })

    expect(result.current.canAddToWallet).toBe(true)
    expect(mockConfirmCardInWallet).not.toHaveBeenCalled()
  })
})

/** Where the card stands is still being worked out: nothing that moves the member on
 *  should go ahead of it. */
describe("useAddToWallet while where the card stands is settling", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockIsFocused = true
    mockCheckWalletEligibility.mockReset().mockResolvedValue(WalletEligibility.Eligible)
    mockConfirmCardInWallet.mockReset().mockResolvedValue(WalletAddResult.Added)
  })

  it("is settling while the wallet is first asked, and stays so for a token Google is still provisioning", async () => {
    const firstCheck = deferred<WalletEligibility>()
    mockCheckWalletEligibility.mockReturnValueOnce(firstCheck.promise)

    const { result } = await renderWithCard()
    expect(result.current.isWalletSettling).toBe(true)
    await act(async () => {
      firstCheck.resolve(WalletEligibility.Pending)
    })

    expect(result.current.isWalletSettling).toBe(true)
    expect(result.current.canAddToWallet).toBe(false)
  })

  it("is not settling without a card to ask about", async () => {
    const { result } = renderHook(() => useAddToWallet(undefined, undefined))
    await act(async () => {})

    expect(result.current.isWalletSettling).toBe(false)
  })

  it("is settling until blink-card answers the record of a card already held", async () => {
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.AlreadyHeld)
    const record = deferred<WalletAddResult>()
    mockConfirmCardInWallet.mockReturnValueOnce(record.promise)

    const { result } = await renderWithCard(newHeldCardId())
    expect(result.current.isWalletSettling).toBe(true)
    await act(async () => {
      record.resolve(WalletAddResult.Unconfirmed)
    })

    expect(result.current.isWalletSettling).toBe(false)
    expect(result.current.canAddToWallet).toBe(true)
  })

  it("leaves the record owed when the add it joined fails", async () => {
    mockCheckWalletEligibility.mockResolvedValue(WalletEligibility.AlreadyHeld)
    mockConfirmCardInWallet.mockRejectedValueOnce(new Error("provisioning unavailable"))

    const { result } = await renderWithCard(newHeldCardId())

    expect(result.current.isWalletSettling).toBe(false)
    expect(result.current.canAddToWallet).toBe(true)
    expect(mockToastShow).toHaveBeenCalledTimes(1)
  })

  it("is settling while an add runs", async () => {
    const pendingAdd = deferred<WalletAddResult>()
    mockAddCardToWallet.mockReturnValueOnce(pendingAdd.promise)
    const { result } = await renderWithCard()

    let press: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
    await act(async () => {
      press = result.current.addToWallet()
    })
    expect(result.current.isWalletSettling).toBe(true)
    await act(async () => {
      pendingAdd.resolve(WalletAddResult.Added)
      await press
    })

    expect(result.current.isWalletSettling).toBe(false)
  })

  it.each([
    WalletEligibility.Eligible,
    WalletEligibility.Error,
    WalletEligibility.Unavailable,
  ])("is settled once the wallet answers %s", async (answer) => {
    mockCheckWalletEligibility.mockResolvedValue(answer)

    const { result } = await renderWithCard()

    expect(result.current.isWalletSettling).toBe(false)
  })
})

/** The wallet is asked again inside the add every screen shares, once its sheet closes
 *  without the card, so the screen takes that answer rather than asking on its own. */
describe("useAddToWallet once the wallet's sheet closes without the card", () => {
  const RECHECK_MS = 3000
  const waitForRecheck = async () => {
    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS)
    })
  }

  const closeTheSheet = async (cardId = "card-1") => {
    const hook = await renderWithCard(cardId)
    let answer: WalletAddResult | undefined
    await act(async () => {
      answer = await hook.result.current.addToWallet()
    })
    return { ...hook, answer }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mockIsFocused = true
    mockCheckWalletEligibility.mockReset().mockResolvedValue(WalletEligibility.Eligible)
    mockConfirmCardInWallet.mockReset().mockResolvedValue(WalletAddResult.Added)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it("offers the card again when nothing was left behind, without asking the wallet itself", async () => {
    mockAddCardToWallet.mockResolvedValueOnce(WalletAddResult.Cancelled)

    const { result, answer } = await closeTheSheet()

    expect(answer).toBe(WalletAddResult.Cancelled)
    expect(mockCheckWalletEligibility).toHaveBeenCalledTimes(1)
    expect(result.current.canAddToWallet).toBe(true)
    expect(result.current.isWalletSettling).toBe(false)
  })

  it("watches a token left behind instead of pushing the card again", async () => {
    mockAddCardToWallet.mockResolvedValueOnce(WalletAddResult.Pending)

    const { result, answer } = await closeTheSheet()
    await act(async () => {
      await result.current.addToWallet()
    })

    expect(answer).toBe(WalletAddResult.Pending)
    expect(mockAddCardToWallet).toHaveBeenCalledTimes(1)
    expect(result.current.canAddToWallet).toBe(false)
    expect(result.current.isWalletSettling).toBe(true)
    expect(mockToastShow).not.toHaveBeenCalled()
  })

  /** The wallet could not say after the sheet closed, then a failed check, then the
   *  token lands: the card stays watched throughout and is recorded once. */
  it("keeps watching through failed checks, and records the card once it lands, pushing once", async () => {
    mockAddCardToWallet.mockResolvedValueOnce(WalletAddResult.Pending)
    const cardId = newHeldCardId()
    const { result } = await closeTheSheet(cardId)
    mockCheckWalletEligibility
      .mockResolvedValueOnce(WalletEligibility.Error)
      .mockResolvedValue(WalletEligibility.AlreadyHeld)

    await waitForRecheck()
    expect(result.current.isWalletSettling).toBe(true)
    expect(result.current.canAddToWallet).toBe(false)
    await waitForRecheck()

    expect(mockConfirmCardInWallet).toHaveBeenCalledTimes(1)
    expect(mockConfirmCardInWallet).toHaveBeenCalledWith(
      { cardId, lastFour: "4242" },
      expect.any(Function),
    )
    expect(mockAddCardToWallet).toHaveBeenCalledTimes(1)
    expect(result.current.isWalletSettling).toBe(false)
    expect(result.current.canAddToWallet).toBe(false)
  })

  it("keeps a token left behind off a card switched in meanwhile", async () => {
    const add = deferred<WalletAddResult>()
    mockAddCardToWallet.mockReturnValueOnce(add.promise)
    const { result, rerender } = await renderWithCard("card-1")
    let press: Promise<WalletAddResult | undefined> = Promise.resolve(undefined)
    await act(async () => {
      press = result.current.addToWallet()
    })

    rerender({ id: "card-2", digits: "1111" })
    await act(async () => {
      add.resolve(WalletAddResult.Pending)
      await press
    })

    expect(result.current.isWalletSettling).toBe(false)
    expect(result.current.canAddToWallet).toBe(true)
  })
})
