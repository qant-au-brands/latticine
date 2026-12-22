/** The first year a date field hands on. A year below it is one still being typed: a field reports 0002, 0020 and 0202 on the way to 2026. */
export const FIRST_YEAR = 1900;

/** yyyymmdd to the yyyy-mm-dd a date input takes: the year in four digits, the only form it takes. */
export const toInput = (ymd: number | undefined) =>
  ymd ? `${String(Math.floor(ymd / 10_000)).padStart(4, '0')}-${String(Math.floor(ymd / 100) % 100).padStart(2, '0')}-${String(ymd % 100).padStart(2, '0')}` : '';

/** The text of a date input to yyyymmdd. No date for an empty field, for text that is not a whole date, or for a year before FIRST_YEAR. */
export const fromInput = (text: string): number | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m || Number(m[1]) < FIRST_YEAR) return undefined;
  return Number(m[1]) * 10_000 + Number(m[2]) * 100 + Number(m[3]);
};

/** Whether a value is a day as yyyymmdd: a whole number with a year from FIRST_YEAR to 9999, a month and a day of the month. */
export const isDay = (v: unknown): v is number => {
  if (typeof v !== 'number' || !Number.isInteger(v)) return false;
  const year = Math.floor(v / 10_000);
  const month = Math.floor(v / 100) % 100;
  const day = v % 100;
  return year >= FIRST_YEAR && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
};

/** UTC seconds to the UTC date, yyyymmdd. */
export const ymdOfSeconds = (seconds: number) => {
  const d = new Date(seconds * 1000);
  return d.getUTCFullYear() * 10_000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};

/** A span of UTC dates (yyyymmdd, both days included) as UTC seconds, for a large file's range. */
export function daySpan(from: number | undefined, to: number | undefined): {from?: number; to?: number} {
  const start = (ymd: number) => Date.UTC(Math.floor(ymd / 10_000), (Math.floor(ymd / 100) % 100) - 1, ymd % 100) / 1000;
  return {from: from ? start(from) : undefined, to: to ? start(to) + 86_399 : undefined};
}
