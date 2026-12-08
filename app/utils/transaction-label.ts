import { TRANSACTION_LABEL_MAX_LENGTH } from "@app/types/transaction-label"

/** Control characters, line breaks included, become spaces so a pasted label stays one line. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g

/** Zero-width and bidirectional marks: invisible, and able to make a label read reversed. */
const INVISIBLE_CHARACTERS =
  /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

/**
 * The label as it is stored: normalised, one line, without invisible characters,
 * trimmed and at most 140 characters. It is what the user typed, cleaned, never escaped:
 * escaping belongs to whatever writes it out (the CSV export).
 */
export const sanitizeTransactionLabel = (raw: string): string =>
  Array.from(
    raw
      .normalize("NFC")
      .replace(INVISIBLE_CHARACTERS, "")
      .replace(CONTROL_CHARACTERS, " ")
      .replace(/ {2,}/g, " ")
      .trim(),
  )
    .slice(0, TRANSACTION_LABEL_MAX_LENGTH)
    .join("")
    .trim()
