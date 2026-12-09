import React from "react"

import { render } from "@testing-library/react-native"

import { WalletCurrency } from "@app/graphql/generated"
import { TransactionDetailScreen } from "@app/screens/transaction-detail-screen/transaction-detail-screen"
import { toTransactionFragment } from "@app/self-custodial/mappers/to-transaction-fragment"
import {
  PaymentType,
  TransactionDirection,
  TransactionStatus,
  type NormalizedTransaction,
} from "@app/types/transaction"
import { AccountType } from "@app/types/wallet"

jest.mock("@rn-vui/themed", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockThemedText(),
)
jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockSafeAreaInsets(),
)
jest.mock("@app/components/screen", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockScreen(),
)
jest.mock("@app/components/atomic/galoy-icon-button", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockGaloyIconButton(),
)
jest.mock("@app/components/atomic/galoy-primary-button", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockGaloyPrimaryButton(),
)
// The enums are real so the self-custodial cases can go through the real mapper.
jest.mock("@app/graphql/generated", () => {
  const { TxDirection, TxStatus } = jest.requireActual("@app/graphql/generated")
  return {
    ...jest.requireActual("../helpers/transaction-detail-mocks").mockGeneratedGraphql(),
    TxDirection,
    TxStatus,
  }
})
jest.mock("@app/hooks/use-transaction-label", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockTransactionLabel(),
)
jest.mock("@app/hooks/use-display-currency", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockDisplayCurrency(),
)
jest.mock("@react-navigation/native", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockNavigation(),
)
jest.mock("@app/hooks", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockAppHooks(),
)
jest.mock("@app/i18n/i18n-react", () =>
  jest.requireActual("../helpers/transaction-detail-mocks").mockI18n({}),
)

jest.mock("@app/components/icon-transactions", () => ({ IconTransaction: () => null }))
jest.mock("@app/components/wallet-summary", () => ({ WalletSummary: () => null }))
jest.mock("@app/components/transaction-date", () => ({
  TransactionDate: () => null,
  formatDateForTransaction: () => "24 Jul 2024, 06:26",
}))
jest.mock("@app/components/atomic/galoy-info", () => ({ GaloyInfo: () => null }))
jest.mock("@app/components/transaction-item", () => ({
  useDescriptionDisplay: () => "some description",
}))
jest.mock("@app/hooks/use-resolve-transaction-account", () => ({
  useResolveTransactionAccount: () => ({ status: "resolved", retry: jest.fn() }),
}))

const mockUseFragment = jest.fn()
jest.mock("@apollo/client", () => ({
  ...jest.requireActual("@apollo/client"),
  useFragment: () => mockUseFragment(),
}))

let mockIsSelfCustodial = false
jest.mock("@app/hooks/use-active-wallet", () => ({
  useActiveWallet: () => ({ isSelfCustodial: mockIsSelfCustodial, wallets: [] }),
}))

const mockNoFragments: unknown[] = []
jest.mock("@app/self-custodial/hooks/use-self-custodial-transaction-fragments", () => ({
  useSelfCustodialTransactionFragments: () => mockNoFragments,
}))

let mockSelfCustodialTransactions: unknown[] = []
jest.mock("@app/self-custodial/providers/wallet", () => ({
  useSelfCustodialWallet: () => ({ allTransactions: mockSelfCustodialTransactions }),
}))

// The receipt is mounted only while Share captures it: hold the capture open and keep
// what the screen hands the receipt.
jest.mock("@app/hooks/use-screenshot", () => ({
  useScreenshot: () => ({ isTakingScreenshot: true, captureAndShare: jest.fn() }),
}))
const mockReceiptProps = jest.fn()
jest.mock("@app/screens/transaction-detail-screen/transaction-receipt", () => {
  const { forwardRef } = jest.requireActual("react")
  const TransactionReceipt = forwardRef(
    (props: Record<string, unknown>, _ref: unknown) => {
      mockReceiptProps(props)
      return null
    },
  )
  return { TransactionReceipt }
})

const TX_ID = "0196fe12-7fca-7d55-8d9d-1af6f9f0e7b9"
const INVOICE =
  "lnbcrt10u1p5example0invoice0long0enough0to0be0cut0in0the0middle0by0the0receipt0x9k2"
const INVOICE_CUT = "lnbcrt10u1p5e...ipt0x9k2"
const ADDRESS = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"

const route = {
  key: "transactionDetail",
  name: "transactionDetail",
  params: { txid: TX_ID },
} as never

const receiptCounterParty = (fragment: unknown): unknown => {
  mockUseFragment.mockReturnValue({ data: fragment })
  render(<TransactionDetailScreen route={route} />)
  return mockReceiptProps.mock.lastCall?.[0].counterParty
}

const selfCustodialLightning = (
  overrides: Partial<NormalizedTransaction>,
): NormalizedTransaction => ({
  id: TX_ID,
  amount: {
    amount: 1000,
    currency: WalletCurrency.Btc,
    currencyCode: WalletCurrency.Btc,
  },
  direction: TransactionDirection.Send,
  status: TransactionStatus.Completed,
  timestamp: 1721800000,
  paymentType: PaymentType.Lightning,
  sourceAccountType: AccountType.SelfCustodial,
  paymentHash: "c6d7dc21",
  invoice: INVOICE,
  ...overrides,
})

const custodial = (
  direction: "SEND" | "RECEIVE",
  settlementVia: unknown,
  initiationVia: unknown,
) => ({
  __typename: "Transaction",
  id: "tx-1",
  status: "SUCCESS",
  direction,
  createdAt: 1721800000,
  settlementCurrency: "BTC",
  settlementAmount: direction === "SEND" ? -1000 : 1000,
  settlementFee: 0,
  settlementDisplayFee: "0.00",
  settlementDisplayAmount: "1.00",
  settlementDisplayCurrency: "USD",
  settlementVia,
  initiationVia,
})

const custodialLightning = (direction: "SEND" | "RECEIVE") =>
  custodial(
    direction,
    { __typename: "SettlementViaLn", preImage: null },
    { __typename: "InitiationViaLn", paymentHash: "c6d7dc21", paymentRequest: INVOICE },
  )

const custodialOnChain = (direction: "SEND" | "RECEIVE") =>
  custodial(
    direction,
    {
      __typename: "SettlementViaOnChain",
      transactionHash: "4a5e1e4b",
      arrivalInMempoolEstimatedAt: null,
    },
    { __typename: "InitiationViaOnChain", address: ADDRESS },
  )

// Share captures the send receipt: a send names its Recipient, a receive its Sender. An
// address or invoice only ever names the other side of a send; on a receive it is the
// user's own.
describe("TransactionDetailScreen share receipt counterparty", () => {
  beforeEach(() => {
    mockReceiptProps.mockClear()
    mockIsSelfCustodial = false
    mockSelfCustodialTransactions = []
  })

  describe("self-custodial", () => {
    beforeEach(() => {
      mockIsSelfCustodial = true
      mockSelfCustodialTransactions = [{ id: TX_ID, paymentType: "lightning" }]
    })

    it("names a Lightning send's Recipient by its invoice, cut in the middle", () => {
      const fragment = toTransactionFragment(selfCustodialLightning({}))

      expect(receiptCounterParty(fragment)).toBe(INVOICE_CUT)
    })

    it("never names the user's own receive invoice as the Sender", () => {
      const fragment = toTransactionFragment(
        selfCustodialLightning({ direction: TransactionDirection.Receive }),
      )

      expect(receiptCounterParty(fragment)).toBe("")
    })
  })

  describe("custodial", () => {
    it("names a Lightning send's Recipient by its invoice", () => {
      expect(receiptCounterParty(custodialLightning("SEND"))).toBe(INVOICE_CUT)
    })

    it("never names the user's own receive invoice as the Sender", () => {
      expect(receiptCounterParty(custodialLightning("RECEIVE"))).toBe("")
    })

    it("names an on-chain send's Recipient by its address", () => {
      expect(receiptCounterParty(custodialOnChain("SEND"))).toBe(ADDRESS)
    })

    it("never names the user's own receive address as the Sender", () => {
      expect(receiptCounterParty(custodialOnChain("RECEIVE"))).toBe("")
    })

    it("names an intraledger receive's Sender by username", () => {
      const fragment = custodial(
        "RECEIVE",
        {
          __typename: "SettlementViaIntraLedger",
          counterPartyUsername: "alice",
          counterPartyWalletId: "wallet-alice",
          preImage: null,
        },
        {
          __typename: "InitiationViaIntraLedger",
          counterPartyUsername: "alice",
          counterPartyWalletId: "wallet-alice",
        },
      )

      expect(receiptCounterParty(fragment)).toBe("alice")
    })
  })
})
