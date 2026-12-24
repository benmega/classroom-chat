// The browser's zone, as the admin charts and ledgers take it. The server dates each entry by the
// zone name, which follows daylight saving; the current offset is only its fallback.
export const timeZoneParams = () => ({
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tz_offset: new Date().getTimezoneOffset()
});
