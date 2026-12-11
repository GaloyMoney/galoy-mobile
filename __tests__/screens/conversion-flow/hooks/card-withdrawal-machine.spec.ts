import { CardCollateralWithdrawalStatus } from "@app/graphql/generated"
import { CardWithdrawalAttempt } from "@app/screens/conversion-flow/hooks/card-transfer-attempt"
import {
  CARD_WITHDRAWAL_RETRY_MS,
  onAnswer,
  onKeptUnreadable,
  onMinted,
  onOutcomeShown,
  onSwipe,
  WithdrawalAnswer,
  WithdrawalContext,
  WithdrawalRefusal,
} from "@app/screens/conversion-flow/hooks/card-withdrawal-machine"

const NOW = Date.parse("2026-12-11T12:00:00Z")

const attempt = (
  overrides: Partial<CardWithdrawalAttempt> = {},
): CardWithdrawalAttempt => ({
  idempotencyKey: "key-0",
  amountSats: 21420,
  sentAtMs: NOW - 60_000,
  ...overrides,
})
const kept = (current: CardWithdrawalAttempt | null) => ({ current })

const ctx = (overrides: Partial<WithdrawalContext> = {}): WithdrawalContext => ({
  amountSats: 21420,
  nowMs: NOW,
  ...overrides,
})

const { Completed, Processing, InReview, Refused } = CardCollateralWithdrawalStatus
const status = (value: CardCollateralWithdrawalStatus): WithdrawalAnswer => ({
  kind: "status",
  status: value,
})
const refusal = (code: string): WithdrawalAnswer => ({
  kind: "refusal",
  code,
  message: "",
})

describe("card withdrawal machine", () => {
  describe("onSwipe", () => {
    it("sends a new move with nothing kept", () => {
      expect(onSwipe(kept(null), ctx())).toEqual({
        state: kept(null),
        step: { kind: "sendNew" },
      })
    })

    it("sends the kept key again on a retry of the same amount soon after, kept with the time it goes out", () => {
      const resent = attempt({ sentAtMs: NOW })
      expect(onSwipe(kept(attempt()), ctx())).toEqual({
        state: kept(resent),
        step: { kind: "send", attempt: resent, phase: "retry" },
      })
    })

    it("asks for the kept move before another amount", () => {
      expect(onSwipe(kept(attempt()), ctx({ amountSats: 5000 })).step).toEqual({
        kind: "send",
        attempt: attempt(),
        phase: "settle",
      })
    })

    it("asks for the kept move before the same amount past the retry window", () => {
      const old = attempt({ sentAtMs: NOW - CARD_WITHDRAWAL_RETRY_MS - 1 })
      expect(onSwipe(kept(old), ctx()).step).toEqual({
        kind: "send",
        attempt: old,
        phase: "settle",
      })
    })

    it("shows a completed move whose outcome wasn't seen, and forgets it", () => {
      const unseen = attempt({ answeredAs: "done", isOutcomeShown: false })
      expect(onSwipe(kept(unseen), ctx())).toEqual({
        state: kept(null),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("shows one on its way whose outcome wasn't seen as still being confirmed, keeping it as seen", () => {
      const unseen = attempt({ answeredAs: "onItsWay", isOutcomeShown: false })
      expect(onSwipe(kept(unseen), ctx())).toEqual({
        state: kept(attempt({ answeredAs: "onItsWay", isOutcomeShown: true })),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })

    it("asks for one on its way the member saw before anything more moves", () => {
      const onItsWay = attempt({ answeredAs: "onItsWay", isOutcomeShown: true })
      expect(onSwipe(kept(onItsWay), ctx()).step).toEqual({
        kind: "send",
        attempt: onItsWay,
        phase: "settle",
      })
    })

    it("sends a new move past a completed one the member saw", () => {
      const done = attempt({ answeredAs: "done", isOutcomeShown: true })
      expect(onSwipe(kept(done), ctx())).toEqual({
        state: kept(null),
        step: { kind: "sendNew" },
      })
    })
  })

  describe("onKeptUnreadable", () => {
    it("asks the member before a move replaces what can't be read", () => {
      expect(onKeptUnreadable(ctx())).toEqual({
        state: kept(null),
        step: { kind: "ask", acknowledgement: { kind: "unreadable" } },
      })
    })

    it("sends a new move on the member's go-ahead", () => {
      const goAhead = ctx({ acknowledgement: { kind: "unreadable" } })
      expect(onKeptUnreadable(goAhead).step).toEqual({ kind: "sendNew" })
    })
  })

  describe("onMinted", () => {
    it("keeps the new move before it goes out", () => {
      const minted = attempt({ idempotencyKey: "key-1", sentAtMs: NOW })
      expect(onMinted(minted)).toEqual({
        state: kept(minted),
        step: { kind: "send", attempt: minted, phase: "new" },
      })
    })
  })

  describe("onAnswer, for the move swiped or its retry", () => {
    const phases = ["new", "retry"] as const
    phases.forEach((phase) => {
      const answer = (reply: WithdrawalAnswer) =>
        onAnswer(kept(attempt()), { answer: reply, phase }, ctx())

      it(`${phase}: keeps a completed move as answered and not seen, ending it as done`, () => {
        expect(answer(status(Completed))).toEqual({
          state: kept(attempt({ answeredAs: "done", isOutcomeShown: false })),
          step: { kind: "succeed", outcome: "done" },
        })
      })

      it(`${phase}: keeps one still being finished, ending it on its way`, () => {
        expect(answer(status(Processing))).toEqual({
          state: kept(attempt({ answeredAs: "onItsWay", isOutcomeShown: false })),
          step: { kind: "succeed", outcome: "onItsWay" },
        })
      })

      it(`${phase}: forgets one in review, telling it`, () => {
        expect(answer(status(InReview))).toEqual({
          state: kept(null),
          step: { kind: "tell", message: { kind: "inReview" } },
        })
      })

      it(`${phase}: forgets one refused by its status`, () => {
        expect(answer(status(Refused))).toEqual({
          state: kept(null),
          step: {
            kind: "tell",
            message: { kind: "refusal", code: WithdrawalRefusal.Refused, message: "" },
          },
        })
      })

      it(`${phase}: forgets one refused for good by its code`, () => {
        expect(answer(refusal(WithdrawalRefusal.InsufficientBalance))).toEqual({
          state: kept(null),
          step: {
            kind: "tell",
            message: {
              kind: "refusal",
              code: WithdrawalRefusal.InsufficientBalance,
              message: "",
            },
          },
        })
      })

      it(`${phase}: keeps one with another refusal, telling it`, () => {
        expect(answer(refusal("SERVICE_UNAVAILABLE"))).toEqual({
          state: kept(attempt()),
          step: {
            kind: "tell",
            message: { kind: "refusal", code: "SERVICE_UNAVAILABLE", message: "" },
          },
        })
      })

      it(`${phase}: keeps one answered without a withdrawal`, () => {
        expect(answer({ kind: "empty" })).toEqual({
          state: kept(attempt()),
          step: { kind: "tell", message: { kind: "error" } },
        })
      })

      it(`${phase}: keeps one without an answer, telling its failure`, () => {
        expect(
          answer({ kind: "noAnswer", isGivenUpAfterSent: false, failure: "offline" }),
        ).toEqual({
          state: kept(attempt()),
          step: { kind: "tell", message: { kind: "failure", text: "offline" } },
        })
      })

      it(`${phase}: keeps one given up after it went out, as still being confirmed`, () => {
        expect(answer({ kind: "noAnswer", isGivenUpAfterSent: true }).step).toEqual({
          kind: "tell",
          message: { kind: "pending" },
        })
      })
    })
  })

  describe("onAnswer, for the kept move asked before a new one", () => {
    const settle = (reply: WithdrawalAnswer, current = attempt()) =>
      onAnswer(
        kept(current),
        { answer: reply, phase: "settle" },
        ctx({ amountSats: 5000 }),
      )

    it("sends the new move once the kept one was refused for good", () => {
      expect(settle(refusal(WithdrawalRefusal.Disabled))).toEqual({
        state: kept(null),
        step: { kind: "sendNew" },
      })
      expect(settle(status(Refused)).step).toEqual({ kind: "sendNew" })
    })

    it("forgets one in review, telling it, and sends nothing", () => {
      expect(settle(status(InReview))).toEqual({
        state: kept(null),
        step: { kind: "tell", message: { kind: "inReview" } },
      })
    })

    it("keeps one still being finished as told, and sends nothing", () => {
      expect(settle(status(Processing))).toEqual({
        state: kept(attempt({ answeredAs: "onItsWay", isOutcomeShown: true })),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })

    it("forgets one completed the member was never told about, telling it went through", () => {
      expect(settle(status(Completed))).toEqual({
        state: kept(null),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("forgets one completed the member saw on its way, and sends the new move", () => {
      const seen = attempt({ answeredAs: "onItsWay", isOutcomeShown: true })
      expect(settle(status(Completed), seen)).toEqual({
        state: kept(null),
        step: { kind: "sendNew" },
      })
    })

    it("keeps one with another refusal, as an error", () => {
      expect(settle(refusal("SERVICE_UNAVAILABLE"))).toEqual({
        state: kept(attempt()),
        step: { kind: "tell", message: { kind: "error" } },
      })
    })

    it("keeps one answered without a withdrawal, as an error", () => {
      expect(settle({ kind: "empty" }).step).toEqual({
        kind: "tell",
        message: { kind: "error" },
      })
    })

    it("goes on as the swipe with nothing kept, as when what's kept changed meanwhile", () => {
      expect(
        onAnswer(kept(null), { answer: status(Completed), phase: "settle" }, ctx()).step,
      ).toEqual({ kind: "sendNew" })
    })

    it("keeps one without an answer", () => {
      expect(settle({ kind: "noAnswer", isGivenUpAfterSent: true })).toEqual({
        state: kept(attempt()),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })
  })

  describe("onOutcomeShown", () => {
    it("forgets a completed move once the member saw it", () => {
      expect(onOutcomeShown(kept(attempt({ answeredAs: "done" })), "key-0")).toEqual(
        kept(null),
      )
    })

    it("keeps one on its way as seen", () => {
      const onItsWay = attempt({ answeredAs: "onItsWay", isOutcomeShown: false })
      expect(onOutcomeShown(kept(onItsWay), "key-0")).toEqual(
        kept(attempt({ answeredAs: "onItsWay", isOutcomeShown: true })),
      )
    })

    it("leaves a move kept since, under another key, as it is", () => {
      const done = attempt({ answeredAs: "done", isOutcomeShown: false })
      expect(onOutcomeShown(kept(done), "key-9")).toEqual(kept(done))
    })

    it("leaves an unanswered move as it is", () => {
      expect(onOutcomeShown(kept(attempt()), "key-0")).toEqual(kept(attempt()))
    })
  })
})
