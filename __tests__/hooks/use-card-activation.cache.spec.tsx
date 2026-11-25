import React, { PropsWithChildren } from "react"
import { act, renderHook, waitFor } from "@testing-library/react-native"
import { MockedProvider, MockedResponse } from "@apollo/client/testing"

import { createCache } from "@app/graphql/cache"
import {
  CardActivationCompleteDocument,
  CardActivationDocument,
  CardActivationStep,
  CardActivationStepUpdateDocument,
  CardStatus,
  CardType,
} from "@app/graphql/generated"
import { useCardActivation } from "@app/hooks/use-card-activation"

jest.mock("@app/graphql/is-authed-context", () => ({
  useIsAuthed: () => true,
}))

jest.mock("@app/i18n/i18n-react", () => ({
  useI18nContext: () => ({
    LL: { errors: { unexpectedError: () => "Something went wrong" } },
  }),
}))

jest.mock("@app/utils/toast", () => ({
  toastShow: jest.fn(),
}))

const mockNavigation = {
  navigate: jest.fn(),
  replace: jest.fn(),
  dispatch: jest.fn(),
  isFocused: () => true,
}
jest.mock("@react-navigation/native", () => {
  const ReactActual = jest.requireActual("react")
  return {
    ...jest.requireActual("@react-navigation/native"),
    useNavigation: () => mockNavigation,
    useFocusEffect: (effect: () => void) => ReactActual.useEffect(effect, [effect]),
  }
})

const COMPLETED_AT = "2026-11-30T00:00:00Z"
/** The step update answers well after the completion, as a slow network can. */
const STEP_UPDATE_DELAY_MS = 150
/** So does a read of the activation sent before the completion. */
const READ_DELAY_MS = 150

const activationOf = (step: CardActivationStep, setupCompletedAt: string | null) => ({
  __typename: "CardActivation" as const,
  step,
  setupCompletedAt,
})

/** A member on the balance unit with a usable card, so the top-up screen in front
 *  brings their step to it. */
const activationQuery: MockedResponse = {
  request: { query: CardActivationDocument },
  result: {
    data: {
      me: {
        __typename: "User",
        id: "user-1",
        defaultAccount: {
          __typename: "ConsumerAccount",
          id: "acct-1",
          cardActivation: activationOf(CardActivationStep.BalanceUnit, null),
          cards: [
            {
              __typename: "Card",
              id: "card-virtual",
              cardType: CardType.Virtual,
              status: CardStatus.Active,
              pinSetAt: "2026-11-01T00:00:00Z",
              walletAddedAt: null,
            },
          ],
        },
      },
    },
  },
}

/** Executed by blink-card before the completion, so it still has no completion date. */
const lateStepUpdate: MockedResponse = {
  request: {
    query: CardActivationStepUpdateDocument,
    variables: { input: { step: CardActivationStep.TopUp } },
  },
  delay: STEP_UPDATE_DELAY_MS,
  result: {
    data: { cardActivationStepUpdate: activationOf(CardActivationStep.TopUp, null) },
  },
}

const completion: MockedResponse = {
  request: { query: CardActivationCompleteDocument },
  result: {
    data: {
      cardActivationComplete: activationOf(CardActivationStep.TopUp, COMPLETED_AT),
    },
  },
}

/** The same read, sent before the completion by another screen, answering after it. */
const lateActivationQuery: MockedResponse = { ...activationQuery, delay: READ_DELAY_MS }

const wrapperWith = (mocks: MockedResponse[]) => {
  const MockedApollo = ({ children }: PropsWithChildren) => (
    <MockedProvider mocks={mocks} cache={createCache()}>
      {children}
    </MockedProvider>
  )
  return MockedApollo
}

const Wrapper = wrapperWith([activationQuery, lateStepUpdate, completion])

const waitPast = (ms: number) =>
  act(
    () =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }),
  )

describe("useCardActivation on the Apollo cache", () => {
  it("stays complete when an older step update answers after the completion", async () => {
    const { result } = renderHook(
      () => useCardActivation({ step: CardActivationStep.TopUp }),
      { wrapper: Wrapper },
    )
    await waitFor(() => expect(result.current.isPending).toBe(true))

    await act(async () => {
      await result.current.complete()
    })
    expect(result.current.isComplete).toBe(true)

    await waitPast(STEP_UPDATE_DELAY_MS * 2)

    expect(result.current.isComplete).toBe(true)
    expect(result.current.isPending).toBe(false)
    expect(result.current.place).toBe("DONE")
  })

  it("stays complete when an older read of the activation answers after the completion", async () => {
    const { result, rerender } = renderHook(
      ({ isOtherScreenOpen }: { isOtherScreenOpen: boolean }) => ({
        topUp: useCardActivation(),
        other: useCardActivation({ skip: !isOtherScreenOpen }),
      }),
      {
        wrapper: wrapperWith([activationQuery, lateActivationQuery, completion]),
        initialProps: { isOtherScreenOpen: false },
      },
    )
    await waitFor(() => expect(result.current.topUp.isPending).toBe(true))

    rerender({ isOtherScreenOpen: true })
    await act(async () => {
      await result.current.topUp.complete()
    })
    expect(result.current.topUp.isComplete).toBe(true)

    await waitPast(READ_DELAY_MS * 2)

    expect(result.current.other.isComplete).toBe(true)
    expect(result.current.topUp.isComplete).toBe(true)
    expect(result.current.topUp.isPending).toBe(false)
    expect(result.current.topUp.place).toBe("DONE")
  })
})
