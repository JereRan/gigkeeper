export const bands = [
  { slug: "stormpyre", name: "Stormpyre" },
  { slug: "victimarum", name: "Victimarum" },
  { slug: "seidur", name: "Seidur" },
] as const;

export type BandSlug = typeof bands[number]["slug"];

export function isBandSlug(value: string): value is BandSlug {
  return bands.some(({ slug }) => slug === value);
}
export const statuses = ["unconfirmed", "confirmed", "cancelled", "completed"] as const;
export type GigStatus = typeof statuses[number];
export const statusLabels = {
  unconfirmed: "🟡 Unconfirmed",
  confirmed: "🟢 Confirmed",
  cancelled: "🔴 Cancelled",
  completed: "⚪ Completed",
} satisfies Record<GigStatus, string>;

export const optionalFields = {
  start_date: { label: "Gig start date", max: 10 },
  end_date: { label: "Gig end date", max: 10 },
  approximate_date: { label: "Approximate date", max: 100 },
  country: { label: "Country", max: 80 },
  city: { label: "City", max: 80 },
  venue: { label: "Venue", max: 100 },
  travel_start: { label: "Travel start date", max: 10 },
  travel_end: { label: "Travel end date", max: 10 },
  notes: { label: "Notes", max: 900 },
} as const;

export type OptionalField = keyof typeof optionalFields;
export const optionalKeys = Object.keys(optionalFields) as OptionalField[];
export const nameMax = 100;
export const dateKeys = ["start_date", "end_date", "approximate_date", "travel_start", "travel_end"] as const;
export const locationKeys = ["country", "city", "venue", "notes"] as const;

export function isExactDateField(key: OptionalField): boolean {
  return key === "start_date" || key === "end_date" || key === "travel_start" || key === "travel_end";
}

export interface GigDetails extends Record<OptionalField, string | null> {
  band_slug: BandSlug;
  name: string;
  status: GigStatus;
}

export interface Gig extends GigDetails {
  id: number;
  band_name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type GigChanges = Partial<GigDetails>;
export type NewGig = GigChanges & Pick<GigDetails, "band_slug" | "name">;

export class LedgerError extends Error {}

export function isExactDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function finnishDate(value: string): string {
  return value.split("-").reverse().join(".");
}

const ledgerCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki" });

export function ledgerToday(now = new Date()): string {
  return ledgerCalendar.format(now);
}

export function validateGig(changes: GigChanges, previous?: GigDetails): GigDetails {
  const bandSlug = changes.band_slug ?? previous?.band_slug;
  if (!bandSlug || !bands.some(({ slug }) => slug === bandSlug)) {
    throw new LedgerError("Choose one of the three ledger bands.");
  }
  const name = (changes.name ?? previous?.name ?? "").trim();
  if (!name || name.length > nameMax) {
    throw new LedgerError(`Enter an event name between 1 and ${nameMax} characters.`);
  }
  const status = changes.status ?? previous?.status ?? "unconfirmed";
  if (!statuses.includes(status)) throw new LedgerError("Choose a valid gig status.");

  const values = {} as Record<OptionalField, string | null>;
  for (const key of optionalKeys) {
    const changed = changes[key];
    const raw = changed === undefined ? previous?.[key] : changed;
    const { label, max } = optionalFields[key];
    if (isExactDateField(key)) {
      if (raw && !isExactDate(raw)) {
        throw new LedgerError(`${label} must be a real calendar date in YYYY-MM-DD format (for example, 2027-03-13).`);
      }
      values[key] = raw || null;
    } else {
      const value = raw?.trim() || null;
      if (value && value.length > max) {
        throw new LedgerError(`${label} must be at most ${max} characters.`);
      }
      values[key] = value;
    }
  }

  const enteringExact = Boolean(changes.start_date || changes.end_date);
  const enteringApproximate = Boolean(changes.approximate_date?.trim());
  if (enteringExact && enteringApproximate) {
    throw new LedgerError("Enter either exact gig dates or an approximate gig date.");
  }
  if (enteringExact) values.approximate_date = null;
  if (enteringApproximate) values.start_date = values.end_date = null;

  if (values.end_date && (!values.start_date || values.end_date < values.start_date)) {
    throw new LedgerError("The end date requires a start date and must be on or after it.");
  }
  if (values.travel_start && values.travel_end && values.travel_end < values.travel_start) {
    throw new LedgerError("Travel end must be on or after travel start.");
  }
  return { band_slug: bandSlug, name, status, ...values };
}
