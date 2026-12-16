/**
 * Browser-side helpers for IANA timezone pickers. Advisory only: the SERVER's
 * ICU data decides what a zone means; these keep the UI honest at the moment
 * of typing and give a searchable list where the runtime can enumerate one.
 */

/** Whether this browser can resolve the IANA zone name. Blank is always fine (UTC). */
export function isKnownTimezone(value: string): boolean {
  const zone = value.trim();
  if (!zone) return true;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The IANA zones this browser can enumerate. Computed once: the list is static
 * for the life of the page. A runtime without `Intl.supportedValuesOf` yields
 * null, and callers fall back to a free-text input.
 */
let cachedTimezones: string[] | null | undefined;
export function browserTimezones(): string[] | null {
  if (cachedTimezones !== undefined) return cachedTimezones;
  try {
    const zones = Intl.supportedValuesOf("timeZone");
    cachedTimezones = zones.length > 0 ? zones : null;
  } catch {
    cachedTimezones = null;
  }
  return cachedTimezones;
}

/** The zone this browser runs in, or null when the runtime will not say. */
export function browserTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone && isKnownTimezone(zone) ? zone : null;
  } catch {
    return null;
  }
}

/**
 * The zones of the countries most people sign up from, by the names browsers
 * give them (some keep the old one, `America/Buenos_Aires`). A zone that is not
 * here has no country, and the caller falls back to what else it knows.
 */
export const ZONES_BY_COUNTRY: Record<string, readonly string[]> = {
  AR: [
    "America/Buenos_Aires",
    "America/Catamarca",
    "America/Cordoba",
    "America/Jujuy",
    "America/Mendoza",
    "America/Argentina/Buenos_Aires",
    "America/Argentina/Catamarca",
    "America/Argentina/Cordoba",
    "America/Argentina/Jujuy",
    "America/Argentina/La_Rioja",
    "America/Argentina/Mendoza",
    "America/Argentina/Rio_Gallegos",
    "America/Argentina/Salta",
    "America/Argentina/San_Juan",
    "America/Argentina/San_Luis",
    "America/Argentina/Tucuman",
    "America/Argentina/Ushuaia",
  ],
  BO: ["America/La_Paz"],
  CL: ["America/Santiago", "America/Punta_Arenas", "Pacific/Easter"],
  CO: ["America/Bogota"],
  CR: ["America/Costa_Rica"],
  DO: ["America/Santo_Domingo"],
  EC: ["America/Guayaquil", "Pacific/Galapagos"],
  ES: ["Europe/Madrid", "Africa/Ceuta", "Atlantic/Canary"],
  GT: ["America/Guatemala"],
  HN: ["America/Tegucigalpa"],
  MX: [
    "America/Mexico_City",
    "America/Bahia_Banderas",
    "America/Cancun",
    "America/Chihuahua",
    "America/Ciudad_Juarez",
    "America/Hermosillo",
    "America/Matamoros",
    "America/Mazatlan",
    "America/Merida",
    "America/Monterrey",
    "America/Ojinaga",
    "America/Tijuana",
  ],
  NI: ["America/Managua"],
  PA: ["America/Panama"],
  PE: ["America/Lima"],
  PY: ["America/Asuncion"],
  SV: ["America/El_Salvador"],
  US: [
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "America/Phoenix",
    "America/Anchorage",
    "America/Adak",
    "America/Boise",
    "America/Detroit",
    "America/Indianapolis",
    "America/Indiana/Indianapolis",
    "America/Indiana/Knox",
    "America/Indiana/Marengo",
    "America/Indiana/Petersburg",
    "America/Indiana/Tell_City",
    "America/Indiana/Vevay",
    "America/Indiana/Vincennes",
    "America/Indiana/Winamac",
    "America/Juneau",
    "America/Louisville",
    "America/Kentucky/Louisville",
    "America/Kentucky/Monticello",
    "America/Menominee",
    "America/Metlakatla",
    "America/Nome",
    "America/North_Dakota/Beulah",
    "America/North_Dakota/Center",
    "America/North_Dakota/New_Salem",
    "America/Sitka",
    "America/Yakutat",
    "Pacific/Honolulu",
  ],
  UY: ["America/Montevideo"],
  VE: ["America/Caracas"],
};

/** The country (ISO alpha-2) a zone is in, or null for one that is not listed. */
export function countryFromTimezone(zone: string | null): string | null {
  if (!zone) return null;
  return Object.keys(ZONES_BY_COUNTRY).find((code) => ZONES_BY_COUNTRY[code]?.includes(zone)) ?? null;
}
