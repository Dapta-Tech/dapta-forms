import { describe, expect, it } from "vitest";
import { COUNTRIES } from "@quill/shared";
import { countryFromTimezone, ZONES_BY_COUNTRY } from "./timezones";

describe("the country a time zone is in", () => {
  it.each([
    ["America/Bogota", "CO"],
    ["America/Guayaquil", "EC"],
    ["Pacific/Galapagos", "EC"],
    ["America/Mexico_City", "MX"],
    ["America/Tijuana", "MX"],
    ["Europe/Madrid", "ES"],
    ["Atlantic/Canary", "ES"],
    ["America/New_York", "US"],
    ["America/Indiana/Indianapolis", "US"],
    ["Pacific/Honolulu", "US"],
    // One zone, the two names browsers give it.
    ["America/Argentina/Buenos_Aires", "AR"],
    ["America/Buenos_Aires", "AR"],
  ])("%s is in %s", (zone, country) => {
    expect(countryFromTimezone(zone)).toBe(country);
  });

  it.each([["UTC"], ["Etc/GMT+5"], ["Asia/Tokyo"], ["America/Nowhere"], [""], [null]])(
    "says nothing of the ones it does not list (%s)",
    (zone) => {
      expect(countryFromTimezone(zone)).toBeNull();
    },
  );

  it("lists only real zones, each once, of countries the phone picker knows", () => {
    const zones = Object.values(ZONES_BY_COUNTRY).flat();
    expect(new Set(zones).size).toBe(zones.length);
    for (const timeZone of zones) expect(() => new Intl.DateTimeFormat("en", { timeZone }), timeZone).not.toThrow();
    for (const code of Object.keys(ZONES_BY_COUNTRY)) expect(COUNTRIES.some((c) => c.code === code), code).toBe(true);
  });
});
