import fs from "fs"
import path from "path"

import type { Locales } from "@app/i18n/i18n-types"
import { i18nObject } from "@app/i18n/i18n-util"
import { loadLocale } from "@app/i18n/i18n-util.sync"

const TRANSLATIONS_DIR = path.resolve(
  __dirname,
  "..",
  "..",
  "app",
  "i18n",
  "raw-i18n",
  "translations",
)

type RequoteCopy = { balanceUpdated: string; feeUpdated: string }

/**
 * The custodial send-all requote toasts (blink-wip#2048 SA8), per locale. Design shortened
 * and reworded them for clarity and dropped "Check them before you send.", so a locale
 * still carrying the old two-sentence wording fails here. Pinned through `i18nObject`, the
 * same merge over `en` the app renders from.
 */
const REQUOTE_COPY: Record<Locales, RequoteCopy> = {
  af: {
    balanceUpdated: "Die bedrag het verander nadat die fooi herbereken is.",
    feeUpdated: "Die fooi het verander, so die bedrae is opgedateer.",
  },
  ar: {
    balanceUpdated: "تغيّر المبلغ بعد إعادة حساب العمولة.",
    feeUpdated: "تغيّرت العمولة، لذلك تم تحديث المبالغ.",
  },
  ca: {
    balanceUpdated: "L'import ha canviat després de recalcular la comissió.",
    feeUpdated: "La comissió ha canviat, així que els imports s'han actualitzat.",
  },
  cs: {
    balanceUpdated: "Částka se po přepočtu poplatku změnila.",
    feeUpdated: "Poplatek se změnil, proto byly částky aktualizovány.",
  },
  da: {
    balanceUpdated: "Beløbet er ændret, efter gebyret blev genberegnet.",
    feeUpdated: "Gebyret ændrede sig, så beløbene er opdateret.",
  },
  de: {
    balanceUpdated: "Der Betrag hat sich nach der Neuberechnung der Gebühr geändert.",
    feeUpdated: "Die Gebühr hat sich geändert, deshalb wurden die Beträge aktualisiert.",
  },
  el: {
    balanceUpdated: "Το ποσό άλλαξε μετά τον επανυπολογισμό του τέλους.",
    feeUpdated: "Το τέλος άλλαξε, οπότε τα ποσά ενημερώθηκαν.",
  },
  en: {
    balanceUpdated: "Amount has changed after fee was recalculated.",
    feeUpdated: "The fee changed, so the amounts were updated.",
  },
  es: {
    balanceUpdated: "El monto cambió después de recalcular la tarifa.",
    feeUpdated: "La tarifa cambió, así que los montos se actualizaron.",
  },
  fr: {
    balanceUpdated: "Le montant a changé après le recalcul des frais.",
    feeUpdated: "Les frais ont changé, les montants ont donc été mis à jour.",
  },
  hr: {
    balanceUpdated: "Iznos se promijenio nakon ponovnog izračuna naknade.",
    feeUpdated: "Naknada se promijenila pa su iznosi ažurirani.",
  },
  hu: {
    balanceUpdated: "Az összeg megváltozott, miután a díjat újraszámoltuk.",
    feeUpdated: "A díj megváltozott, ezért az összegek frissültek.",
  },
  hy: {
    balanceUpdated: "Գումարը փոխվել է վճարի վերահաշվարկից հետո։",
    feeUpdated: "Վճարը փոխվել է, ուստի գումարները թարմացվել են։",
  },
  it: {
    balanceUpdated: "L'importo è cambiato dopo il ricalcolo della commissione.",
    feeUpdated: "La commissione è cambiata, quindi gli importi sono stati aggiornati.",
  },
  ja: {
    balanceUpdated: "手数料の再計算により金額が変わりました。",
    feeUpdated: "手数料が変動したため、金額を更新しました。",
  },
  ko: {
    balanceUpdated: "수수료가 다시 계산되어 금액이 변경되었습니다.",
    feeUpdated: "수수료가 변경되어 금액이 업데이트되었습니다.",
  },
  lg: {
    balanceUpdated: "Omuwendo gukyuse oluvannyuma lw'ebisale okubalibwa obuggya.",
    feeUpdated: "Ebisale bikyuse, n'olwekyo omuwendo gukyusiddwa.",
  },
  ms: {
    balanceUpdated: "Jumlah telah berubah selepas cas dikira semula.",
    feeUpdated: "Cas berubah, jadi jumlah telah dikemas kini.",
  },
  nl: {
    balanceUpdated: "Het bedrag is gewijzigd nadat de kosten opnieuw zijn berekend.",
    feeUpdated: "De kosten zijn veranderd, dus de bedragen zijn bijgewerkt.",
  },
  pt: {
    balanceUpdated: "O valor mudou depois que a taxa foi recalculada.",
    feeUpdated: "A taxa mudou, então os valores foram atualizados.",
  },
  qu: {
    balanceUpdated: "Yupayqa tikrakurqan pagu wakmanta yupasqa kaptin.",
    feeUpdated: "Pagu tikrakurqan, chaymi yupaykuna musuqchasqa.",
  },
  ro: {
    balanceUpdated: "Suma s-a modificat după recalcularea taxei.",
    feeUpdated: "Taxa s-a modificat, așa că sumele au fost actualizate.",
  },
  sk: {
    balanceUpdated: "Suma sa po prepočítaní poplatku zmenila.",
    feeUpdated: "Poplatok sa zmenil, preto boli sumy aktualizované.",
  },
  sr: {
    balanceUpdated: "Износ се променио након поновног обрачуна накнаде.",
    feeUpdated: "Накнада се променила, па су износи ажурирани.",
  },
  sw: {
    balanceUpdated: "Kiasi kimebadilika baada ya ada kukokotolewa upya.",
    feeUpdated: "Ada imebadilika, kwa hivyo kiasi kimesasishwa.",
  },
  th: {
    balanceUpdated: "จำนวนเงินเปลี่ยนไปหลังจากคำนวณค่าธรรมเนียมใหม่",
    feeUpdated: "ค่าธรรมเนียมเปลี่ยนไป จึงอัปเดตจำนวนเงินแล้ว",
  },
  tr: {
    balanceUpdated: "Ücret yeniden hesaplandıktan sonra tutar değişti.",
    feeUpdated: "Ücret değişti, bu yüzden tutarlar güncellendi.",
  },
  vi: {
    balanceUpdated: "Số tiền đã thay đổi sau khi tính lại phí.",
    feeUpdated: "Phí đã thay đổi nên số tiền đã được cập nhật.",
  },
}

describe("SendBitcoinConfirmationScreen send-all requote toasts", () => {
  ;(Object.entries(REQUOTE_COPY) as Array<[Locales, RequoteCopy]>).forEach(
    ([locale, expected]) => {
      it(`reads the shortened copy in ${locale}`, () => {
        loadLocale(locale)
        const copy = i18nObject(locale).SendBitcoinConfirmationScreen
        expect(copy.balanceUpdated()).toBe(expected.balanceUpdated)
        expect(copy.feeUpdated()).toBe(expected.feeUpdated)
      })
    },
  )
})

// Translated but not generated into `Locales`, so `i18nObject` cannot load them. Pinned
// on the raw file so they are not left behind.
const UNSHIPPED_REQUOTE_COPY: Record<string, RequoteCopy> = {
  id: {
    balanceUpdated: "Jumlah berubah setelah biaya dihitung ulang.",
    feeUpdated: "Biaya berubah, jadi jumlahnya diperbarui.",
  },
  xh: {
    balanceUpdated: "Isixa sitshintshile emva kokuba intlawulo ibalwe kwakhona.",
    feeUpdated: "Intlawulo itshintshile, ngoko izixa zihlaziyiwe.",
  },
}

const unshippedLocales = fs
  .readdirSync(TRANSLATIONS_DIR)
  .filter((name) => name.endsWith(".json"))
  .map((name) => path.basename(name, ".json"))
  .filter((locale) => !(locale in REQUOTE_COPY))
  .sort()

describe("send-all requote toasts in unshipped translations", () => {
  it("pins every translation file that is not a shipped locale", () => {
    expect(unshippedLocales).toEqual(Object.keys(UNSHIPPED_REQUOTE_COPY).sort())
  })

  unshippedLocales.forEach((locale) => {
    it(`reads the shortened copy in ${locale}`, () => {
      const raw = JSON.parse(
        fs.readFileSync(path.join(TRANSLATIONS_DIR, `${locale}.json`), "utf8"),
      )
      const { balanceUpdated, feeUpdated } = raw.SendBitcoinConfirmationScreen
      expect({ balanceUpdated, feeUpdated }).toEqual(UNSHIPPED_REQUOTE_COPY[locale])
    })
  })
})
