# Self-custodial sends, rail by rail

How the app builds a self-custodial send for the Breez Spark SDK on each rail, for both
wallets: what amount it passes and in which unit, whether it names a token or asks for a
conversion, the fee policy, what review shows as the fee, and how the send is checked
against review at the slide. The code lives in `app/self-custodial/payment-details/`.

Tickets: [blinkbitcoin/blink-wip#2426](https://github.com/blinkbitcoin/blink-wip/issues/2426)
(the Dollar wallet), [#2048](https://github.com/blinkbitcoin/blink-wip/issues/2048) (send-all),
[#2503](https://github.com/blinkbitcoin/blink-wip/issues/2503) (a Dollar send with the fee on
top).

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

Every Dollar send but a Spark transfer converts USDB to sats on the way out. Only a
send-all takes the fee out of the amount; every other send delivers the whole amount and
the fee comes on top, as from the Bitcoin wallet (ruled 2026-12-08, #2503).

- **A send-all** names the token and passes the USDB balance. The SDK takes only
  `FeesIncluded` on a conversion that names its token, so the wallet spends exactly the
  balance and the recipient gets it less the conversion's cost and the routing fee.
- **Any other send** names no token and passes sats with a `ToBitcoin` conversion. The SDK
  sizes the conversion to buy the amount and the fee (`FeesExcluded`, the default), so the
  recipient gets the whole amount and the wallet spends what that costs in USDB.

| Rail | Amount passed | Token / conversion | Fee policy | Send-all | Review's fee | Checked at the slide |
|---|---|---|---|---|---|---|
| Lightning address / LNURL | sats; USDB base units on a send-all | `ToBitcoin`; USDB named on a send-all | fee on top; `FeesIncluded` on a send-all | yes | the conversion's cost and the routing fee; on a send-all, everything that does not arrive | the USDB it spends moved ≤ 1¢; on a send-all, what arrives moved ≤ 1¢ |
| Lightning invoice, no amount | sats; USDB base units on a send-all | `ToBitcoin`; USDB named on a send-all | fee on top; `FeesIncluded` on a send-all | yes | as a Lightning address | as a Lightning address |
| Lightning invoice with an amount | none (the invoice's) | `ToBitcoin`, sized by the SDK | fee on top | no | the conversion's cost and the routing fee | the USDB it spends moved ≤ 1¢ |
| Spark address | USDB base units | USDB transfer, no conversion | none | yes | 0 | send-all: the USDB it spends differs; a typed amount: no |
| Bitcoin address (on-chain) | broken on main: cents passed as sats ([#1602](https://github.com/blinkbitcoin/blink-wip/issues/1602)) | | | no | | |

- **Send-all** sends the exact USDB balance, read from the SDK (`fetchUsdbBalance`) each
  time the send is prepared, for the quote and for the send. The balance on screen is
  rounded to the cent, so an amount taken from it would leave dust or ask for more than
  the wallet holds. Transfer caps a conversion with the same read.
- **The conversion's cost and the routing fee**, for a send with the fee on top: the USDB
  the conversion takes, in sats at the display price, less the sats it buys, and the
  Lightning fee. Sats the conversion buys over what the payment needs (raised to the
  conversion minimum, or to the whole balance so no dollar dust is left) stay in the
  Bitcoin wallet and are not fee.
- **Everything that does not arrive**, for a send-all, is the amount in sats at the
  display price less the sats that reach the recipient: the conversion's cost, the
  routing fee and any gap between the display price and the pool's. Never below 0. With the fee taken out,
  `PrepareLnurlPayResponse.amountSats` and `PrepareSendPaymentResponse.amount` are what
  the conversion buys, and the Lightning fee comes off them before the payment goes out
  (spark-sdk 0.27.1), so what arrives is that amount less the Lightning fee.
- **≤ 1¢ or 0.1%** (ruled 2026-12-02, 0.1% added 2026-12-03): each send is prepared again
  at the slide and held to the quote review stood on (`dollar-quote.ts`), as the SDK
  quoted it. A send with the fee on top delivers the sats it asks for, so a moved price
  shows in the USDB it spends: when that moved by more than a cent or 0.1%, whichever is
  more, nothing goes out (`assertDollarSpendHolds`, ruled 2026-12-08). A send-all spends
  the balance, so it is held by both: when the USDB differs (the balance moved, Spark
  included), nothing goes out and review quotes again with the "balance changed" toast;
  when what arrives moved by more than a cent or 0.1% (the SDK's own slippage guard),
  nothing goes out (`assertDollarQuoteHolds`). A moved price, on either, has review quote
  again and the "The price changed" sheet say so instead of the toast. The SDK's guard
  covers the moment between that check and the send.
- **No display price** (sats-only mode): a figure the quote stands on is not finite, so
  the quote fails, review has no fee to slide on, and a send fails closed.
- **The receipt** shows what the payment delivered and, as its fee, everything that was
  spent and did not arrive (`dollarSettledOf`), on a send-all. A send with the fee on top
  keeps review's figures, as a Bitcoin send that is not a send-all does.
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
