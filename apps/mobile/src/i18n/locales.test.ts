import { resolveLocale } from "@t3tools/client-runtime/locales";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES, getActiveSupportedLocales } from "./locales";

describe("mobile active supported locales", () => {
  it("restricts Lite builds to English and Korean while keeping full locales on full builds", () => {
    expect(getActiveSupportedLocales(true)).toEqual(["en", "ko"]);
    expect(getActiveSupportedLocales(false)).toEqual(SUPPORTED_LOCALES);
  });

  it("resolves preferred system locales against active Lite locales instead of trimmed catalogs", () => {
    const liteLocales = getActiveSupportedLocales(true);
    expect(resolveLocale("system", ["ja-JP", "ko-KR"], liteLocales, DEFAULT_LOCALE)).toBe("ko");
    expect(resolveLocale("system", ["ja-JP", "fr-FR"], liteLocales, DEFAULT_LOCALE)).toBe("en");
    expect(resolveLocale("ja", ["ko-KR"], liteLocales, DEFAULT_LOCALE)).toBe("ko");
  });
});
