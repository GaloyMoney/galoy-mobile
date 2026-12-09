import { type Payment } from "@breeztech/breez-sdk-spark-react-native"

import {
  bitcoinTxIdOf,
  lightningInvoiceOf,
  paymentHashOf,
  preimageOf,
  tokenTxHashOf,
} from "@app/self-custodial/mappers/payment-ids"

const details = (tag: string, inner: Record<string, unknown>) =>
  ({ tag, inner }) as never as Payment["details"]

const lightning = details("Lightning", {
  invoice: "lnbcrt10u1invoice",
  htlcDetails: { paymentHash: "lnhash", preimage: "lnpreimage" },
})

describe("payment ids", () => {
  it("reads a Lightning payment's hash, preimage and invoice", () => {
    expect(paymentHashOf(lightning)).toBe("lnhash")
    expect(preimageOf(lightning)).toBe("lnpreimage")
    expect(lightningInvoiceOf(lightning)).toBe("lnbcrt10u1invoice")
    expect(bitcoinTxIdOf(lightning)).toBeUndefined()
  })

  it("treats a preimage the receiver hasn't released as absent", () => {
    const pending = details("Lightning", {
      invoice: "lnbcrt10u1invoice",
      htlcDetails: { paymentHash: "lnhash", preimage: "" },
    })

    expect(preimageOf(pending)).toBeUndefined()
    expect(paymentHashOf(pending)).toBe("lnhash")
  })

  it("reads a Spark transfer's HTLC only when it paid an invoice", () => {
    const viaInvoice = details("Spark", {
      htlcDetails: { paymentHash: "sparkhash", preimage: "sparkpreimage" },
    })
    const plain = details("Spark", { htlcDetails: undefined })

    expect(paymentHashOf(viaInvoice)).toBe("sparkhash")
    expect(preimageOf(viaInvoice)).toBe("sparkpreimage")
    expect(paymentHashOf(plain)).toBeUndefined()
    expect(preimageOf(plain)).toBeUndefined()
    expect(lightningInvoiceOf(viaInvoice)).toBeUndefined()
  })

  it("reads the Bitcoin txid of deposits and withdrawals only", () => {
    expect(bitcoinTxIdOf(details("Deposit", { txId: "deposittx" }))).toBe("deposittx")
    expect(bitcoinTxIdOf(details("Withdraw", { txId: "withdrawtx" }))).toBe("withdrawtx")
    expect(bitcoinTxIdOf(details("Withdraw", { txId: "" }))).toBeUndefined()
    expect(bitcoinTxIdOf(details("Token", { txHash: "tokentx" }))).toBeUndefined()
  })

  it("reads a token payment's Spark transaction hash", () => {
    expect(tokenTxHashOf(details("Token", { txHash: "tokentx" }))).toBe("tokentx")
    expect(tokenTxHashOf(details("Deposit", { txId: "deposittx" }))).toBeUndefined()
  })

  it("returns nothing when the SDK has no details", () => {
    expect(paymentHashOf(undefined)).toBeUndefined()
    expect(preimageOf(undefined)).toBeUndefined()
    expect(lightningInvoiceOf(undefined)).toBeUndefined()
    expect(bitcoinTxIdOf(undefined)).toBeUndefined()
    expect(tokenTxHashOf(undefined)).toBeUndefined()
  })
})
