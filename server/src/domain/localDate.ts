// Calendar dates where a match is played. DUPR wants the day of the match, and an evening game in
// Texas is already "tomorrow" in UTC.

const ZONES: Record<string, string> = {
  "America/New_York": "CT DC DE FL GA IN KY MA MD ME MI NC NH NJ NY OH PA RI SC VA VT WV",
  "America/Chicago": "AL AR IA IL KS LA MN MO MS ND NE OK SD TN TX WI",
  "America/Denver": "CO ID MT NM UT WY",
  "America/Phoenix": "AZ",
  "America/Los_Angeles": "CA NV OR WA",
  "America/Anchorage": "AK",
  "Pacific/Honolulu": "HI",
};

/** A US state's main time zone. Anything else gets Central, PickleHeat's home. */
export function zoneFor(state: string): string {
  const s = state.trim().toUpperCase();
  return Object.keys(ZONES).find((z) => ZONES[z]!.split(" ").includes(s)) ?? "America/Chicago";
}

/** YYYY-MM-DD in that zone. */
export function localDate(at: Date, zone: string): string {
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}
