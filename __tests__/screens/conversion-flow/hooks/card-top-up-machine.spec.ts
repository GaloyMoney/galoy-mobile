import { CardCollateralDepositIntentStatus, TxStatus } from "@app/graphql/generated"
import {
  CARD_TOP_UP_RULE_OUT_MS,
  onDepositCreated,
  onDepositStatus,
  onKeptUnreadable,
  onOutcomeShown,
  onPaymentAnswer,
  onSwipe,
  onWalletRecord,
  TopUpContext,
  TopUpState,
} from "@app/screens/conversion-flow/hooks/card-top-up-machine"
import { CardTopUpAttempt } from "@app/screens/conversion-flow/hooks/card-transfer-attempt"

const NOW = Date.parse("2026-12-11T12:00:00Z")
const PAYABLE_UNTIL = "2026-12-11T13:00:00Z"
const EXPIRED_AT = "2026-12-11T11:00:00Z"
const LONG_AGO = NOW - CARD_TOP_UP_RULE_OUT_MS - 1
const JUST_NOW = NOW - 1000

const attempt = (overrides: Partial<CardTopUpAttempt> = {}): CardTopUpAttempt => ({
  intentId: "intent-0",
  destination: "lnbc-kept",
  amountSats: 21420,
  expiresAt: PAYABLE_UNTIL,
  walletId: "btc-wallet",
  sentAtMs: LONG_AGO,
  ...overrides,
})
const paid = (overrides: Partial<CardTopUpAttempt> = {}) =>
  attempt({ paidAs: "done", isOutcomeShown: true, ...overrides })

const state = (
  current: CardTopUpAttempt | null,
  withSupport: CardTopUpAttempt | null = null,
): TopUpState => ({ current, withSupport })

const ctx = (overrides: Partial<TopUpContext> = {}): TopUpContext => ({
  request: { walletId: "btc-wallet", amountSats: 21420 },
  nowMs: NOW,
  ...overrides,
})
const anotherAmount = ctx({ request: { walletId: "btc-wallet", amountSats: 5000 } })
const goAheadFor = (intentId: string) =>
  ctx({ acknowledgement: { kind: "failedDeposit", intentId } })

const { Consumed, Processing, Failed, Pending, Expired } =
  CardCollateralDepositIntentStatus
const beforeMove = (status: CardCollateralDepositIntentStatus | undefined) => ({
  status,
  isAfterAlreadyPaid: false,
})
const afterAlreadyPaid = (status: CardCollateralDepositIntentStatus | undefined) => ({
  status,
  isAfterAlreadyPaid: true,
})

describe("card top-up machine", () => {
  describe("onSwipe", () => {
    it("starts a new deposit with nothing kept", () => {
      expect(onSwipe(state(null), ctx())).toEqual({
        state: state(null),
        step: { kind: "create" },
      })
    })

    it("pays the kept invoice again on a retry of the same move, kept with the time it goes out", () => {
      const resent = attempt({ sentAtMs: NOW })
      expect(onSwipe(state(attempt()), ctx())).toEqual({
        state: state(resent),
        step: { kind: "pay", attempt: resent, isResent: true },
      })
    })

    it("asks blink-card about the kept deposit before another amount", () => {
      expect(onSwipe(state(attempt()), anotherAmount).step).toEqual({
        kind: "readDeposit",
        attempt: attempt(),
        isAfterAlreadyPaid: false,
      })
    })

    it("asks blink-card about the kept deposit before the same move from another wallet", () => {
      const fromDollar = ctx({ request: { walletId: "usd-wallet", amountSats: 21420 } })
      expect(onSwipe(state(attempt()), fromDollar).step.kind).toBe("readDeposit")
    })

    it("asks blink-card about a kept deposit whose invoice can't be paid anymore", () => {
      const expired = attempt({ expiresAt: EXPIRED_AT })
      expect(onSwipe(state(expired), ctx()).step.kind).toBe("readDeposit")
    })

    it("shows a paid deposit whose outcome wasn't seen as done, keeping it as seen", () => {
      const unseen = paid({ isOutcomeShown: false })
      expect(onSwipe(state(unseen), ctx())).toEqual({
        state: state(paid()),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("shows one on its way whose outcome wasn't seen as still being confirmed", () => {
      const unseen = paid({ paidAs: "onItsWay", isOutcomeShown: false })
      expect(onSwipe(state(unseen), ctx())).toEqual({
        state: state(paid({ paidAs: "onItsWay" })),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })

    it("asks blink-card about a paid deposit the member saw before anything more moves", () => {
      expect(onSwipe(state(paid()), ctx()).step).toEqual({
        kind: "readDeposit",
        attempt: paid(),
        isAfterAlreadyPaid: false,
      })
    })

    it("asks the member before a new deposit while one is with support", () => {
      const failed = attempt({ amountSats: 5000 })
      expect(onSwipe(state(null, failed), ctx())).toEqual({
        state: state(null, failed),
        step: {
          kind: "ask",
          acknowledgement: { kind: "failedDeposit", intentId: "intent-0" },
          pendingAmountSats: 5000,
        },
      })
    })

    it("starts a new deposit on the member's go-ahead for the one with support", () => {
      const failed = attempt()
      expect(onSwipe(state(null, failed), goAheadFor("intent-0")).step).toEqual({
        kind: "create",
      })
    })

    it("asks again when the go-ahead was for another deposit", () => {
      expect(onSwipe(state(null, attempt()), goAheadFor("intent-9")).step.kind).toBe(
        "ask",
      )
    })
  })

  describe("onKeptUnreadable", () => {
    it("asks the member before a move replaces what can't be read", () => {
      expect(onKeptUnreadable(state(null), ctx())).toEqual({
        state: state(null),
        step: { kind: "ask", acknowledgement: { kind: "unreadable" } },
      })
    })

    it("goes on as the swipe on the member's go-ahead", () => {
      const goAhead = ctx({ acknowledgement: { kind: "unreadable" } })
      expect(onKeptUnreadable(state(null), goAhead).step).toEqual({ kind: "create" })
    })
  })

  describe("onDepositStatus, read before a move", () => {
    it("forgets a deposit never known paid that blink-card credited, and tells it went through", () => {
      expect(onDepositStatus(state(attempt()), beforeMove(Consumed), ctx())).toEqual({
        state: state(null),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("forgets a paid deposit blink-card credited, and goes on with the move", () => {
      expect(onDepositStatus(state(paid()), beforeMove(Consumed), ctx())).toEqual({
        state: state(null),
        step: { kind: "create" },
      })
    })

    it("keeps a deposit blink-card is crediting, and the member tries again later", () => {
      expect(onDepositStatus(state(attempt()), beforeMove(Processing), ctx())).toEqual({
        state: state(attempt()),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })

    it("lets the one with support go once the deposit sent on its go-ahead reads paid", () => {
      const failed = attempt({ intentId: "intent-f" })
      const sent = attempt({ intentId: "intent-1" })
      expect(
        onDepositStatus(state(sent, failed), beforeMove(Processing), ctx()).state,
      ).toEqual(state(sent))
      expect(onDepositStatus(state(sent, failed), beforeMove(Consumed), ctx())).toEqual({
        state: state(null),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("keeps one it couldn't credit with support, and asks the member", () => {
      expect(onDepositStatus(state(paid()), beforeMove(Failed), ctx())).toEqual({
        state: state(null, paid()),
        step: {
          kind: "ask",
          acknowledgement: { kind: "failedDeposit", intentId: "intent-0" },
          pendingAmountSats: 21420,
        },
      })
    })

    it("starts a new deposit for a failed one on the member's go-ahead for it", () => {
      expect(
        onDepositStatus(state(attempt()), beforeMove(Failed), goAheadFor("intent-0")),
      ).toEqual({ state: state(null, attempt()), step: { kind: "create" } })
    })

    it("keeps a paid deposit still waiting for its payment, and the member tries again later", () => {
      expect(onDepositStatus(state(paid()), beforeMove(Pending), ctx()).step).toEqual({
        kind: "tell",
        message: { kind: "pending" },
      })
    })

    const lateOrUnknown = [Expired, undefined]
    lateOrUnknown.forEach((status) =>
      it(`forgets a paid deposit that reads ${status ?? "unknown"}, and goes on with the move`, () => {
        expect(onDepositStatus(state(paid()), beforeMove(status), ctx())).toEqual({
          state: state(null),
          step: { kind: "create" },
        })
      }),
    )

    const waitingOrUnknown = [Pending, Expired, undefined]
    waitingOrUnknown.forEach((status) =>
      it(`asks the wallet about an unpaid deposit that reads ${status ?? "unknown"}`, () => {
        expect(onDepositStatus(state(attempt()), beforeMove(status), ctx())).toEqual({
          state: state(attempt()),
          step: { kind: "readWallet", attempt: attempt() },
        })
      }),
    )
  })

  describe("onDepositStatus, read after the invoice came back already paid", () => {
    it("ends the move as done when blink-card credited it, kept as paid and not seen", () => {
      expect(
        onDepositStatus(state(attempt()), afterAlreadyPaid(Consumed), ctx()),
      ).toEqual({
        state: state(attempt({ paidAs: "done", isOutcomeShown: false })),
        step: { kind: "succeed", outcome: "done" },
      })
    })

    const notYetCredited = [Processing, Pending, Expired, undefined]
    notYetCredited.forEach((status) =>
      it(`ends the move on its way when it reads ${status ?? "unknown"}`, () => {
        expect(
          onDepositStatus(state(attempt()), afterAlreadyPaid(status), ctx()),
        ).toEqual({
          state: state(attempt({ paidAs: "onItsWay", isOutcomeShown: false })),
          step: { kind: "succeed", outcome: "onItsWay" },
        })
      }),
    )

    it("asks the member when blink-card couldn't credit it", () => {
      expect(
        onDepositStatus(state(attempt()), afterAlreadyPaid(Failed), ctx()).step.kind,
      ).toBe("ask")
    })
  })

  describe("onWalletRecord", () => {
    it("keeps a deposit the wallet paid as paid and seen, telling it went through", () => {
      expect(onWalletRecord(state(attempt()), TxStatus.Success, ctx())).toEqual({
        state: state(paid()),
        step: { kind: "tell", message: { kind: "arrived" } },
      })
    })

    it("lets the one with support go once the wallet paid the deposit sent on its go-ahead", () => {
      const failed = attempt({ intentId: "intent-f" })
      expect(
        onWalletRecord(state(attempt(), failed), TxStatus.Success, ctx()).state,
      ).toEqual(state(paid()))
    })

    it("keeps one whose payment is on its way, and the member tries again later", () => {
      expect(onWalletRecord(state(attempt()), TxStatus.Pending, ctx())).toEqual({
        state: state(attempt()),
        step: { kind: "tell", message: { kind: "pending" } },
      })
    })

    it("keeps one sent too recently to rule out, and the member tries again later", () => {
      const recent = attempt({ sentAtMs: JUST_NOW })
      expect(onWalletRecord(state(recent), undefined, ctx()).step).toEqual({
        kind: "tell",
        message: { kind: "pending" },
      })
    })

    it("reads a send time ahead of the phone's clock as recent", () => {
      const ahead = attempt({ sentAtMs: NOW + 1000 })
      expect(onWalletRecord(state(ahead), undefined, ctx()).step.kind).toBe("tell")
    })

    it("forgets one nothing left the wallet for, and goes on with the move", () => {
      expect(onWalletRecord(state(attempt()), undefined, ctx())).toEqual({
        state: state(null),
        step: { kind: "create" },
      })
    })

    it("asks about the one with support once the kept one is ruled out", () => {
      const failed = attempt({ intentId: "intent-f", amountSats: 5000 })
      expect(onWalletRecord(state(attempt(), failed), undefined, ctx()).step).toEqual({
        kind: "ask",
        acknowledgement: { kind: "failedDeposit", intentId: "intent-f" },
        pendingAmountSats: 5000,
      })
    })
  })

  describe("onDepositCreated", () => {
    it("keeps the new deposit as the current one before paying it", () => {
      const created = attempt({ intentId: "intent-1", sentAtMs: NOW })
      const failed = attempt({ intentId: "intent-f" })
      expect(onDepositCreated(state(null, failed), created)).toEqual({
        state: state(created, failed),
        step: { kind: "pay", attempt: created, isResent: false },
      })
    })
  })

  describe("onPaymentAnswer", () => {
    it("keeps a paid deposit as paid and not seen, ending the move as done", () => {
      expect(
        onPaymentAnswer(state(attempt()), { kind: "paid", outcome: "done" }, false),
      ).toEqual({
        state: state(attempt({ paidAs: "done", isOutcomeShown: false })),
        step: { kind: "succeed", outcome: "done" },
      })
    })

    it("lets the one with support go once the deposit sent on its go-ahead is paid", () => {
      const failed = attempt({ intentId: "intent-f" })
      const sent = attempt({ intentId: "intent-1" })
      expect(
        onPaymentAnswer(state(sent, failed), { kind: "paid", outcome: "onItsWay" }, false)
          .state,
      ).toEqual(
        state(
          attempt({ intentId: "intent-1", paidAs: "onItsWay", isOutcomeShown: false }),
        ),
      )
    })

    it("asks blink-card about an invoice that came back already paid", () => {
      expect(onPaymentAnswer(state(attempt()), { kind: "alreadyPaid" }, true)).toEqual({
        state: state(attempt()),
        step: { kind: "readDeposit", attempt: attempt(), isAfterAlreadyPaid: true },
      })
    })

    it("forgets a first send answered unpaid, keeping the one with support", () => {
      const failed = attempt({ intentId: "intent-f" })
      expect(
        onPaymentAnswer(
          state(attempt(), failed),
          { kind: "unpaid", failure: "No route" },
          false,
        ),
      ).toEqual({
        state: state(null, failed),
        step: { kind: "tell", message: { kind: "failure", text: "No route" } },
      })
    })

    it("keeps a resend answered unpaid, since the first send may still land", () => {
      expect(onPaymentAnswer(state(attempt()), { kind: "unpaid" }, true)).toEqual({
        state: state(attempt()),
        step: { kind: "tell", message: { kind: "error" } },
      })
    })

    it("keeps a payment without an answer, telling its failure", () => {
      expect(
        onPaymentAnswer(
          state(attempt()),
          { kind: "noAnswer", isGivenUp: false, failure: "Network request failed" },
          false,
        ),
      ).toEqual({
        state: state(attempt()),
        step: {
          kind: "tell",
          message: { kind: "failure", text: "Network request failed" },
        },
      })
    })

    it("keeps one given up at its deadline, as still being confirmed", () => {
      expect(
        onPaymentAnswer(state(attempt()), { kind: "noAnswer", isGivenUp: true }, false)
          .step,
      ).toEqual({ kind: "tell", message: { kind: "pending" } })
    })
  })

  describe("onOutcomeShown", () => {
    it("keeps that the member saw a paid deposit", () => {
      const unseen = paid({ isOutcomeShown: false })
      expect(onOutcomeShown(state(unseen), "intent-0")).toEqual(state(paid()))
    })

    it("leaves a deposit kept since, of another move, as it is", () => {
      const unseen = paid({ isOutcomeShown: false })
      expect(onOutcomeShown(state(unseen), "intent-9")).toEqual(state(unseen))
    })

    it("leaves an unpaid deposit as it is", () => {
      expect(onOutcomeShown(state(attempt()), "intent-0")).toEqual(state(attempt()))
    })

    it("leaves nothing kept as it is", () => {
      expect(onOutcomeShown(state(null), "intent-0")).toEqual(state(null))
    })
  })

  describe("with nothing current, as when what's kept changed meanwhile", () => {
    it("goes on as the swipe after a deposit read", () => {
      expect(onDepositStatus(state(null), beforeMove(Consumed), ctx()).step).toEqual({
        kind: "create",
      })
    })

    it("goes on as the swipe after a wallet read", () => {
      expect(onWalletRecord(state(null), TxStatus.Success, ctx()).step).toEqual({
        kind: "create",
      })
    })

    it("ends a paid move as paid", () => {
      expect(
        onPaymentAnswer(state(null), { kind: "paid", outcome: "done" }, false),
      ).toEqual({
        state: state(null),
        step: { kind: "succeed", outcome: "done" },
      })
      expect(onPaymentAnswer(state(null), { kind: "alreadyPaid" }, true).step).toEqual({
        kind: "succeed",
        outcome: "done",
      })
    })
  })
})
