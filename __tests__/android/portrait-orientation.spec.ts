import { it } from "@jest/globals"
import { readFileSync } from "fs"
import { join } from "path"

const REPO_ROOT = join(__dirname, "..", "..")
const read = (path: string) => readFileSync(join(REPO_ROOT, path), "utf8")

/** The XML with its comments cut out, so a commented-out tag never matches. */
const withoutComments = (xml: string) => {
  let kept = ""
  let from = 0
  for (let start = xml.indexOf("<!--"); start !== -1; start = xml.indexOf("<!--", from)) {
    kept += xml.slice(from, start)
    const end = xml.indexOf("-->", start + 4)
    if (end === -1) return kept
    from = end + 3
  }
  return kept + xml.slice(from)
}

/** The opening tag of the activity with the given name, attributes and all. */
const activityTag = (manifest: string, name: string) =>
  withoutComments(manifest)
    .match(/<activity\b[^>]*>/g)
    ?.find((tag) => tag.includes(`android:name="${name}"`))

/** The strings in the plist array under the given key. */
const plistStrings = (plist: string, key: string) => {
  const array = plist.match(new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`))
  return [...(array?.[1].matchAll(/<string>(.*?)<\/string>/g) ?? [])].map(
    ([, value]) => value,
  )
}

/** Blink's screens are designed upright only (blink-wip#2363). */
describe("portrait-only Blink", () => {
  it("keeps the Android activity upright whatever the phone's rotation setting", () => {
    const tag = activityTag(read("android/app/src/main/AndroidManifest.xml"), ".MainActivity")

    expect(tag).toContain('android:screenOrientation="portrait"')
  })

  it("supports only portrait on iPhone", () => {
    const plist = read("ios/GaloyApp/Info.plist")

    expect(plistStrings(plist, "UISupportedInterfaceOrientations")).toEqual([
      "UIInterfaceOrientationPortrait",
    ])
  })
})
