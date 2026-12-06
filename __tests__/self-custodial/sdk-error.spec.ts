/* eslint-disable camelcase */
import {
  classifySdkError,
  getSdkErrorReason,
  BalanceMovedError,
  QuoteMovedError,
  SelfCustodialErrorCode,
} from "@app/self-custodial/sdk-error"

jest.mock("@breeztech/breez-sdk-spark-react-native", () => {
  const tags = {
    SparkError: "SparkError",
    InsufficientFunds: "InsufficientFunds",
    InvalidUuid: "InvalidUuid",
    InvalidInput: "InvalidInput",
    NetworkError: "NetworkError",
    StorageError: "StorageError",
    ChainServiceError: "ChainServiceError",
    MaxDepositClaimFeeExceeded: "MaxDepositClaimFeeExceeded",
    MissingUtxo: "MissingUtxo",
    LnurlError: "LnurlError",
    Signer: "Signer",
    OptimizationAlreadyRunning: "OptimizationAlreadyRunning",
    OptimizationCancelled: "OptimizationCancelled",
    InsufficientCpfpFunds: "InsufficientCpfpFunds",
    DepositClaimInProgress: "DepositClaimInProgress",
    RefundReplacementFeeTooLow: "RefundReplacementFeeTooLow",
    CrossChainAmountOutOfRange: "CrossChainAmountOutOfRange",
    CrossChainRouteUnavailable: "CrossChainRouteUnavailable",
    CrossChainDisabled: "CrossChainDisabled",
    DepositTooSmall: "DepositTooSmall",
    TokenAllowance: "TokenAllowance",
    Generic: "Generic",
  }
  return {
    SdkError: {
      instanceOf: (obj: unknown) =>
        typeof obj === "object" && obj !== null && "tag" in obj,
    },
    SdkError_Tags: tags,
  }
})

const sdkError = (tag: string, inner?: readonly [string]) => ({ tag, inner })

describe("classifySdkError", () => {
  it("classifies a send-all stopped for a moved quote as QuoteMoved", () => {
    expect(classifySdkError(new QuoteMovedError())).toBe(
      SelfCustodialErrorCode.QuoteMoved,
    )
  })

  /** blink-mobile#4476 review: a balance that moved is not a price that moved. */
  it("classifies a dollar send-all stopped for a moved balance as BalanceMoved", () => {
    const err = new BalanceMovedError()

    expect(classifySdkError(err)).toBe(SelfCustodialErrorCode.BalanceMoved)
    expect(err).toBeInstanceOf(QuoteMovedError)
    expect(err.name).toBe("BalanceMovedError")
  })

  it("classifies non-SdkError exceptions as Generic", () => {
    expect(classifySdkError(new Error("plain js error"))).toBe(
      SelfCustodialErrorCode.Generic,
    )
    expect(classifySdkError("string thrown")).toBe(SelfCustodialErrorCode.Generic)
    expect(classifySdkError(undefined)).toBe(SelfCustodialErrorCode.Generic)
  })

  it("maps InsufficientFunds tag directly", () => {
    expect(classifySdkError(sdkError("InsufficientFunds"))).toBe(
      SelfCustodialErrorCode.InsufficientFunds,
    )
  })

  it("maps MaxDepositClaimFeeExceeded as InsufficientFunds (not enough left for fees)", () => {
    expect(classifySdkError(sdkError("MaxDepositClaimFeeExceeded"))).toBe(
      SelfCustodialErrorCode.InsufficientFunds,
    )
  })

  /** A CPFP fee-reserve shortfall on a unilateral exit is not the user's balance being too
   *  low, so it must not render the insufficient-funds copy. */
  it("maps InsufficientCpfpFunds (0.22) as Generic, not InsufficientFunds", () => {
    expect(classifySdkError(sdkError("InsufficientCpfpFunds"))).toBe(
      SelfCustodialErrorCode.Generic,
    )
  })

  it("maps the 0.22 optimization state conflicts to Generic", () => {
    for (const tag of ["OptimizationAlreadyRunning", "OptimizationCancelled"]) {
      expect(classifySdkError(sdkError(tag))).toBe(SelfCustodialErrorCode.Generic)
    }
  })

  it("maps a deposit claim already in progress (0.26) to Generic", () => {
    expect(classifySdkError(sdkError("DepositClaimInProgress"))).toBe(
      SelfCustodialErrorCode.Generic,
    )
  })

  it("maps a refund fee too low to replace the pending one (0.26) to InvalidInput", () => {
    expect(classifySdkError(sdkError("RefundReplacementFeeTooLow"))).toBe(
      SelfCustodialErrorCode.InvalidInput,
    )
  })

  it("maps the cross-chain and token allowance refusals to Generic", () => {
    for (const tag of [
      "CrossChainAmountOutOfRange",
      "CrossChainRouteUnavailable",
      "CrossChainDisabled",
      "TokenAllowance",
    ]) {
      expect(classifySdkError(sdkError(tag))).toBe(SelfCustodialErrorCode.Generic)
    }
  })

  it("maps a deposit too small to claim (0.27) to BelowMinimum", () => {
    expect(classifySdkError(sdkError("DepositTooSmall"))).toBe(
      SelfCustodialErrorCode.BelowMinimum,
    )
  })

  it("maps NetworkError and ChainServiceError to NetworkError", () => {
    expect(classifySdkError(sdkError("NetworkError"))).toBe(
      SelfCustodialErrorCode.NetworkError,
    )
    expect(classifySdkError(sdkError("ChainServiceError"))).toBe(
      SelfCustodialErrorCode.NetworkError,
    )
  })

  it("maps invalid-input shaped tags to InvalidInput", () => {
    for (const tag of ["InvalidInput", "InvalidUuid", "LnurlError", "MissingUtxo"]) {
      expect(classifySdkError(sdkError(tag))).toBe(SelfCustodialErrorCode.InvalidInput)
    }
  })

  it("maps purely technical tags to Generic", () => {
    for (const tag of ["StorageError", "Signer"]) {
      expect(classifySdkError(sdkError(tag))).toBe(SelfCustodialErrorCode.Generic)
    }
  })

  it("refines SparkError using its inner string", () => {
    expect(
      classifySdkError(
        sdkError("SparkError", ["Tree service error: insufficient funds"]),
      ),
    ).toBe(SelfCustodialErrorCode.InsufficientFunds)
    expect(classifySdkError(sdkError("SparkError", ["amount below minimum"]))).toBe(
      SelfCustodialErrorCode.BelowMinimum,
    )
    expect(classifySdkError(sdkError("SparkError", ["network unreachable"]))).toBe(
      SelfCustodialErrorCode.NetworkError,
    )
    expect(classifySdkError(sdkError("SparkError", ["request timeout"]))).toBe(
      SelfCustodialErrorCode.NetworkError,
    )
  })

  it("refines Generic using its inner string (real-world conversion failure)", () => {
    expect(
      classifySdkError(
        sdkError("Generic", [
          "Wallet: Service error: token output service error: insufficient funds",
        ]),
      ),
    ).toBe(SelfCustodialErrorCode.InsufficientFunds)
  })

  it("falls back to the tag mapping when no inner hint matches", () => {
    expect(classifySdkError(sdkError("SparkError", ["some other failure"]))).toBe(
      SelfCustodialErrorCode.Generic,
    )
    expect(classifySdkError(sdkError("Generic", ["unrecognized cause"]))).toBe(
      SelfCustodialErrorCode.Generic,
    )
  })

  it("handles wrapper tags missing or malformed inner without throwing", () => {
    expect(classifySdkError(sdkError("Generic"))).toBe(SelfCustodialErrorCode.Generic)
    expect(classifySdkError({ tag: "SparkError", inner: [] })).toBe(
      SelfCustodialErrorCode.Generic,
    )
  })

  it("refines InvalidInput using its inner string", () => {
    expect(classifySdkError(sdkError("InvalidInput", ["amount below minimum"]))).toBe(
      SelfCustodialErrorCode.BelowMinimum,
    )
  })

  it("refines InsufficientFunds using its inner string", () => {
    expect(
      classifySdkError(sdkError("InsufficientFunds", ["amount below minimum"])),
    ).toBe(SelfCustodialErrorCode.BelowMinimum)
  })

  it("falls back to the tag mapping for InvalidInput when no inner hint matches", () => {
    expect(classifySdkError(sdkError("InvalidInput", ["some other failure"]))).toBe(
      SelfCustodialErrorCode.InvalidInput,
    )
  })

  it("locks INNER_HINTS precedence: 'minimum' wins over 'insufficient' when both match", () => {
    // The order in INNER_HINTS is load-bearing: "minimum" precedes "insufficient",
    // so an SDK error like "amount below minimum due to insufficient funds" classifies
    // as BelowMinimum (record-deleting) rather than InsufficientFunds (record-retrying).
    expect(
      classifySdkError(
        sdkError("SparkError", ["amount below minimum due to insufficient funds"]),
      ),
    ).toBe(SelfCustodialErrorCode.BelowMinimum)
  })

  /** blink-wip#2126: the Spark operator's refusal of a repeat payment hash, as SDK 0.27.1
   *  wraps it (SparkWalletError → ServiceError → OperatorRpcError → tonic Status). */
  it("classifies the operator's duplicate preimage request as AlreadyAttempted", () => {
    const inner =
      'Service error: service connection error: Connection error: status: AlreadyExists, message: "preimage request already exists for paymentHash c38567f6 and transferId 0199a7c2", details: [], metadata: MetadataMap { headers: {} }'

    expect(classifySdkError(sdkError("SparkError", [inner]))).toBe(
      SelfCustodialErrorCode.AlreadyAttempted,
    )
  })

  it("lets the duplicate refusal win over a later hint in the same text", () => {
    expect(
      classifySdkError(
        sdkError("SparkError", [
          "network: preimage request already exists for paymentHash",
        ]),
      ),
    ).toBe(SelfCustodialErrorCode.AlreadyAttempted)
  })

  it("falls through to tag mapping when inner is an empty string", () => {
    // The `if (inner)` falsy-check in classifySdkError treats "" the same as
    // missing inner: tag-level mapping, no refinement.
    expect(classifySdkError(sdkError("SparkError", [""]))).toBe(
      SelfCustodialErrorCode.Generic,
    )
  })
})

describe("getSdkErrorReason", () => {
  it("returns the LNURL service reason from a LnurlError inner string", () => {
    expect(getSdkErrorReason(sdkError("LnurlError", ["Voucher already claimed"]))).toBe(
      "Voucher already claimed",
    )
  })

  it("returns undefined for non-LnurlError tags so raw SDK diagnostics never reach the user", () => {
    expect(
      getSdkErrorReason(sdkError("Generic", ["internal spark failure"])),
    ).toBeUndefined()
    expect(
      getSdkErrorReason(sdkError("NetworkError", ["request timeout"])),
    ).toBeUndefined()
  })

  it("returns undefined when a LnurlError carries no inner string", () => {
    expect(getSdkErrorReason(sdkError("LnurlError"))).toBeUndefined()
  })

  it("returns undefined for non-SdkError throwables", () => {
    expect(getSdkErrorReason(new Error("plain js error"))).toBeUndefined()
  })
})
