import type { Operation } from "@apollo/client"
import type { NetworkError } from "@apollo/client/errors"
import { RetryLink } from "@apollo/client/link/retry"

import { isUnauthorizedError } from "./transport-error"

/**
 * GraphQL operations the global RetryLink must never auto-resend. These are
 * non-idempotent: money-moving payments and the state-committing migration mutations. A
 * lost response is not proof the request never landed, so a blind resend can duplicate
 * the operation (a resent migrationCommit mints a second invoice the backend refuses as a
 * state conflict, which would route a succeeding migration to support). Recovery for
 * these is owned by the callers, which surface a user-driven retry rather than retrying
 * silently at the transport layer.
 */
const noRetryOperations = [
  "intraLedgerPaymentSend",
  "intraLedgerUsdPaymentSend",

  "lnInvoiceFeeProbe",
  "lnInvoicePaymentSend",
  "lnNoAmountInvoiceFeeProbe",
  "lnNoAmountInvoicePaymentSend",
  "lnNoAmountUsdInvoiceFeeProbe",
  "lnUsdInvoiceFeeProbe",
  "lnNoAmountUsdInvoicePaymentSend",
  "lnInvoiceSendAllFeeProbe",
  "lnInvoicePaymentSendAll",

  "onChainPaymentSend",
  "onChainPaymentSendAll",
  "onChainUsdPaymentSend",
  "onChainUsdPaymentSendAsBtcDenominated",
  "onChainTxFee",
  "onChainUsdTxFee",
  "onChainUsdTxFeeAsBtcDenominated",
  "onChainTxFeeBySpeed",
  "onChainUsdTxFeeBySpeed",
  "onChainUsdTxFeeAsBtcDenominatedBySpeed",

  // Each landing mints an address and spends one of the hourly creates; the user taps
  // New again instead.
  "onChainAddressCreate",

  // no need to retry to upload the token
  // specially as it's running on app start
  // and can create some unwanted loop when token is not valid
  "deviceNotificationTokenCreate",

  // Self-custodial payments go through Breez SDK directly, not Apollo; these
  // custodial-to-self-custodial migration mutations do go through Apollo and are
  // non-idempotent, so a lost response must not trigger a blind resend.
  "migrationStart",
  "migrationCommit",
  "migrationLnAddressTransfer",

  // Irreversible, and it kills the token that authenticated it: a resend can neither undo
  // the first attempt nor authenticate itself.
  "accountDelete",

  // Spends its registration: a resend after a lost answer is refused even when the first
  // attempt turned the authenticator on. The code screen reads the account back instead.
  "userTotpRegistrationValidate",

  // Each code check spends one of the hourly attempts the server allows, and a removal
  // that landed leaves nothing for a resend to remove.
  "userTotpDelete",

  // The login method additions the authenticator guards: each spends one of those
  // attempts, the phone's also its SMS code, and one that landed refuses a resend.
  "userEmailRegistrationInitiate",
  "userPhoneRegistrationValidate",

  // A card limit removal that landed leaves nothing for a resend to remove. The limits
  // screen reports a failed one and reads the card's controls again, so it shows what
  // the server holds.
  "cardSpendingLimitRemove",

  // One application per account: a resend after a lost answer is refused even when the
  // first attempt went through.
  "cardConsumerApplicationCreate",

  // A card order that landed is refused as already in progress for a few minutes, and
  // after that a resend orders a second card.
  "cardCreate",

  // One open replacement per card: a resend after a lost answer is refused when its
  // address differs from the first attempt's, and it carries no idempotency key.
  "cardReplace",

  // Closing a card follows a Card Balance read of zero, so a resend would cancel it on that
  // old read. Freezing and locking, as cardUpdate, keep their retries: setting the same
  // status again is harmless.
  "cardClose",

  // Each deposit into the Card Balance spends the account's cooldown between creates and
  // one of its few pending deposits, so a resend is refused for a while. The caller
  // reads blink-card's answer and waits before asking again.
  "cardCollateralDepositIntentCreate",

  // Moves sats off the Card Balance. The caller retries with the same key, which returns
  // the same withdrawal; a silent resend is left to it.
  "cardCollateralWithdraw",
]

const IDEMPOTENCY_KEY_HEADER = "x-idempotency-key"

/**
 * Whether the operation's context carries an X-Idempotency-Key header. Such an operation
 * must never be transport-retried: the server may have already processed the first
 * attempt, and a replay with the same key is rejected with 409 Conflict, masking a
 * successful payment as a failure. The header lookup is case-insensitive so a future
 * casing change cannot silently disable this gate.
 */
export const hasIdempotencyKey = (operation: Operation): boolean => {
  const headers = operation.getContext().headers as Record<string, unknown> | undefined
  if (!headers) {
    return false
  }
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === IDEMPOTENCY_KEY_HEADER && Boolean(headers[key]),
  )
}

/**
 * Whether the RetryLink should resend a failed operation. It resends only when there is a
 * genuine error, the operation is not on the no-retry list, and the failure is not a 401
 * (auth is handled by a dedicated retry link with its own backoff).
 */
export const shouldRetryOperation = (
  error: NetworkError,
  operationName: string,
): boolean => {
  const hasError = Boolean(error)
  const isRetryableOperation = !noRetryOperations.includes(operationName)
  const isUnauthorized = isUnauthorizedError(error)
  return hasError && isRetryableOperation && !isUnauthorized
}

/**
 * Whether the dedicated 401 link should resend. It replays the identical request with the
 * identical token, since nothing between the two links refreshes it, so the operations
 * above gain nothing from it and risk a second, irreversible landing.
 */
export const shouldRetryUnauthorized = (
  error: NetworkError,
  operationName: string,
): boolean => isUnauthorizedError(error) && !noRetryOperations.includes(operationName)

const UNAUTHORIZED_RETRY_INITIAL_DELAY_MS = 5000

/** Built here rather than inline in the client so the composition that actually protects
 *  the irreversible operations is reachable from a test. */
export const createUnauthorizedRetryLink = (): RetryLink =>
  new RetryLink({
    attempts: {
      max: 2,
      retryIf: (error, operation) =>
        !hasIdempotencyKey(operation) &&
        shouldRetryUnauthorized(error, operation.operationName),
    },
    delay: {
      initial: UNAUTHORIZED_RETRY_INITIAL_DELAY_MS,
      max: Infinity,
      jitter: false,
    },
  })
