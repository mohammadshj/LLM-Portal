const calendar = new Intl.DateTimeFormat("en-US-u-ca-persian", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function local(instant: Date) {
  const values = Object.fromEntries(
    calendar.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  return [
    values.year + "/" + values.month + "/" + values.day,
    values.hour + ":" + values.minute,
  ];
}
function latin(s: string) {
  return s.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16));
}
export function isoDay(raw: string) {
  const parts = latin(raw.trim()).match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!parts) return "";
  const [, y, m, d] = parts.map(Number);
  if (y < 1300 || y > 1600 || m < 1 || m > 12 || d < 1 || d > 31) return "";
  const target = [
    y,
    String(m).padStart(2, "0"),
    String(d).padStart(2, "0"),
  ].join("/");
  // Find the matching civil day with the browser's Persian calendar.
  let lo = 0,
    hi = 367;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = new Date(Date.UTC(y + 621, 2, 19 + mid, 8));
    const [day] = local(candidate);
    if (day === target) return candidate.toISOString().slice(0, 10);
    if (day < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return "";
}
export function instant(raw: string, clock: string) {
  const day = isoDay(raw);
  if (!day || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return "";
  const utc = Date.parse(day + "T" + clock + ":00Z");
  const noon = Date.parse(day + "T12:00:00Z");
  const result = new Date(
    utc - (Date.parse(day + "T" + local(new Date(noon))[1] + ":00Z") - noon),
  );
  const [date, time] = local(result);
  return time === clock && isoDay(date) === day ? result.toISOString() : "";
}
