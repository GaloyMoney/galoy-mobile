# Self-custodial sends, rail by rail

How the app builds a self-custodial send for the Breez Spark SDK on each rail, for both
wallets: what amount it passes and in which unit, whether it names a token or asks for a
conversion, the fee policy, what review shows as the fee, and how the send is checked
against review at the slide. The code lives in `app/self-custodial/payment-details/`.

Tickets: [blinkbitcoin/blink-wip#2426](https://github.com/blinkbitcoin/blink-wip/issues/2426)
(the Dollar wallet), [#2048](https://github.com/blinkbitcoin/blink-wip/issues/2048) (send-all).

---

## 1. The Bitcoin wallet

| Rail | Amount passed | Token / conversion | Fee policy | Send-all | Review's fee | Checked at the slide |
|---|---|---|---|---|---|---|
| Lightning address / LNURL | sats | none | fee on top; `FeesIncluded` on a send-all | yes | the SDK's LNURL fee | send-all: what arrives moved < 100 sats |
| Lightning invoice, no amount | sats | none | fee on top; `FeesIncluded` on a send-all | yes | the Lightning fee | send-all: < 100 sats |
| Lightning invoice with an amount | none (the invoice's) | none | fee on top | no | the Lightning fee | no |
| Spark address | sats | none | fee on top; `FeesIncluded` on a send-all | yes | the Spark fee (0 today) | send-all: < 100 sats |
| Bitcoin address (on-chain) | sats | none | fee on top; `FeesIncluded` on a send-all | yes | the chosen speed's fee | send-all: < 100 sats, and a quote the SDK won't replace |

A send-all hands back what went out (`settledOf`), so Sent and the receipt show the SDK's
figures, not review's quote.

## 2. The Dollar wallet

Every Dollar send but a Spark transfer converts USDB to sats on the way out. A conversion
with a token only takes `FeesIncluded`, so the wallet spends exactly the amount and the
recipient gets that amount less the conversion's cost and the routing fee.

| Rail | Amount passed | Token / conversion | Fee policy | Send-all | Review's fee | Checked at the slide |
|---|---|---|---|---|---|---|
| Lightning address / LNURL | USDB base units | USDB, `ToBitcoin` | `FeesIncluded` | yes | everything that does not arrive | every send: what arrives moved ≤ 1¢ |
| Lightning invoice, no amount | USDB base units | USDB, `ToBitcoin` | `FeesIncluded` | yes | everything that does not arrive | every send: ≤ 1¢ |
| Lightning invoice with an amount | none (the invoice's) | `ToBitcoin`, sized by the SDK | fee on top | no | everything the conversion takes that does not arrive | no |
| Spark address | USDB base units | USDB transfer, no conversion | none | yes | 0 | send-all: the USDB it spends differs; a typed amount: no |
| Bitcoin address (on-chain) | broken on main: cents passed as sats ([#1602](https://github.com/blinkbitcoin/blink-wip/issues/1602)) | | | no | | |

- **Send-all** sends the exact USDB balance, read from the SDK (`fetchUsdbBalance`) each
  time the send is prepared, for the quote and for the send. The balance on screen is
  rounded to the cent, so an amount taken from it would leave dust or ask for more than
  the wallet holds. Transfer caps a conversion with the same read.
- **Everything that does not arrive** is the amount in sats at the display price less the
  sats that reach the recipient: the conversion's cost, the routing fee and any gap
  between the display price and the pool's. Never below 0. With the fee taken out,
  `PrepareLnurlPayResponse.amountSats` and `PrepareSendPaymentResponse.amount` are what
  the conversion buys, and the Lightning fee comes off them before the payment goes out
  (spark-sdk 0.27.1), so what arrives is that amount less the Lightning fee.
- **≤ 1¢ or 0.1%** (ruled 2026-12-02, 0.1% added 2026-12-03): each send is prepared again
  at the slide and held to the quote review stood on (`dollar-quote.ts`): the USDB it
  spends and the sats that reach the recipient, as the SDK quoted them. When the USDB
  differs (the balance moved under a send-all, Spark included), nothing goes out and
  review quotes again with the "balance changed" toast. When what arrives moved by more
  than a cent or 0.1% (the SDK's own slippage guard), whichever is more, nothing goes
  out, review quotes again, and the "The price changed" sheet says so instead of the
  toast. The SDK's guard covers the moment between that check and the send.
- **No display price** (sats-only mode): a figure the quote stands on is not finite, so
  the quote fails, review has no fee to slide on, and a send fails closed.
- **The receipt** shows what the payment delivered and, as its fee, everything that was
  spent and did not arrive (`dollarSettledOf`), on the rails that take the fee out.
- **Converted, then not paid.** The SDK converts first and pays second. When the payment
  fails after the conversion, it keeps no failed Lightning payment: what it leaves is the
  conversion, a USDB send and the sats it bought, both naming the payment request
  (`conversionInfo.purpose = OngoingPayment`). A dollar send that failed for good, or that
  the wallet answered with a payment it already held (an invoice paid before), checks
  whether the newest of what the wallet holds for that request is those sats
  (`hasConversionLeftUnpaid`). If so, review says the payment didn't go through: with
  stable balance on, the SDK turns the sats back into dollars; off, they stay in the
  Bitcoin wallet and the sheet offers Transfer. A send whose outcome is unknown is left to
  say so, and so is one while the wallet holds a send it has not described yet: it may be
  this one, still spending the sats.
