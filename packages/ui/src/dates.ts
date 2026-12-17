/** yyyymmdd to the yyyy-mm-dd a date input takes, and back. */
export const toInput = (ymd: number | undefined) =>
  ymd ? `${Math.floor(ymd / 10_000)}-${String(Math.floor(ymd / 100) % 100).padStart(2, '0')}-${String(ymd % 100).padStart(2, '0')}` : '';
export const fromInput = (text: string) => (text ? Number(text.replaceAll('-', '')) : undefined);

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
