import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];
export const LITE_SUPPORTED_LOCALES: ReadonlyArray<string> = ["en", "ko"];

export function getActiveSupportedLocales(liteBuild: boolean): ReadonlyArray<string> {
  return liteBuild ? LITE_SUPPORTED_LOCALES : SUPPORTED_LOCALES;
}
