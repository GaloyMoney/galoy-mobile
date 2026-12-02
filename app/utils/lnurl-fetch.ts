import axios from "axios"
import { FetcGetArgs } from "lnurl-pay"

/** Same budget as the app's other external HTTP (BTCMAP_REQUEST_TIMEOUT_MS). */
export const LNURL_REQUEST_TIMEOUT_MS = 15_000

const LNURL_ERROR_STATUS = "ERROR"

type LnurlServiceFailure = Error & { readonly isLnurlServiceFailure: true }

const lnurlServiceFailure = (reason: string): LnurlServiceFailure =>
  Object.assign(new Error(reason), { isLnurlServiceFailure: true as const })

/**
 * The fetcher for every LNURL request made through lnurl-pay. Its default fetch has no
 * timeout, so a callback that never answers would leave the screen waiting forever.
 *
 * LUD-06 lets a service report its own failure with HTTP 200 and a body of
 * {status: "ERROR"}, which is how blink's own swap provider announces an outage.
 * lnurl-pay turns that into a plain Error carrying the service's reason text,
 * indistinguishable from its own input validation by the time it reaches a caller,
 * so the distinction is drawn here while the response is still whole. The URL
 * arrives already vetted: lnurl-pay checks it is a URL and refuses onion hosts
 * before calling a fetcher, and the app vets the lnurl this was derived from.
 */
export const fetchLnurlPayJson = async ({
  url,
  params,
}: FetcGetArgs): Promise<Record<string, unknown>> => {
  const { data } = await axios.get(url, { params, timeout: LNURL_REQUEST_TIMEOUT_MS })
  if (data?.status === LNURL_ERROR_STATUS) {
    throw lnurlServiceFailure(String(data.reason ?? ""))
  }
  return data
}
