import { ApolloLink, DefaultContext } from "@apollo/client"

/**
 * The context key a request's own abort signal travels under, apart from `fetchOptions`:
 * the persisted-query link replaces the whole of `fetchOptions` when it sends the full
 * query again, which would drop a signal kept there.
 */
const REQUEST_SIGNAL_KEY = "requestSignal"

/** The context that gives a request up once `signal` aborts. */
export const requestSignalContext = (signal: AbortSignal): DefaultContext => ({
  [REQUEST_SIGNAL_KEY]: signal,
})

/**
 * Puts a request's own signal into what the HTTP link fetches with, on every send of it.
 * It sits after the persisted-query link, whose resend of the full query passes through
 * it again.
 */
export const requestSignalLink = new ApolloLink((operation, forward) => {
  const context = operation.getContext()
  const signal: AbortSignal | undefined = context[REQUEST_SIGNAL_KEY]
  if (signal) operation.setContext({ fetchOptions: { ...context.fetchOptions, signal } })
  return forward(operation)
})
