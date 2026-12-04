import { WalletCurrency } from "@app/graphql/generated"
import { PaymentDetail } from "@app/screens/send-bitcoin-screen/payment-details/index.types"
import { sendAttemptDraftOf } from "@app/screens/send-bitcoin-screen/send-attempt"
import { SendAttemptTarget } from "@app/types/send-attempt"

const TARGET: SendAttemptTarget = { kind: "address", address: "bc1qaddress" }

const detailWith = (overrides: Partial<PaymentDetail<WalletCurrency>>) =>
  ({
    destination: "bc1qaddress",
    sendingWalletDescriptor: { id: "wallet-btc", currency: WalletCurrency.Btc },
    unitOfAccountAmount: {
      amount: 1250,
      currency: "DisplayCurrency",
      currencyCode: "USD",
    },
    // Sats typed on the keypad are coded SAT; the request is told by the wallet's currency.
    settlementAmount: { amount: 2000, currency: WalletCurrency.Btc, currencyCode: "SAT" },
    ...overrides,
  }) as unknown as PaymentDetail<WalletCurrency>

describe("sendAttemptDraftOf", () => {
  it("reads the send on review as the guard remembers it", () => {
    const draft = sendAttemptDraftOf(detailWith({ sendAttemptTarget: () => TARGET }))

    expect(draft?.()).toEqual({
      destination: "bc1qaddress",
      target: TARGET,
      sendingWalletId: "wallet-btc",
      request: { entered: "USD:1250", settlement: "BTC:2000" },
    })
  })

  it("reads what finds the send as it goes out, not before", () => {
    const sendAttemptTarget = jest.fn(() => TARGET)

    const draft = sendAttemptDraftOf(detailWith({ sendAttemptTarget }))
    expect(sendAttemptTarget).not.toHaveBeenCalled()
    draft?.()

    expect(sendAttemptTarget).toHaveBeenCalledTimes(1)
  })

  it("reads nothing for a send that can't say what finds it this time", () => {
    const draft = sendAttemptDraftOf(detailWith({ sendAttemptTarget: () => undefined }))

    expect(draft?.()).toBeUndefined()
  })

  it("has nothing to read for a send that guards itself", () => {
    expect(sendAttemptDraftOf(detailWith({}))).toBeUndefined()
  })
})
