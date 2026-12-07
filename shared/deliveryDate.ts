/** Local calendar date, YYYY-MM-DD. */
export function formatCalendarDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseCalendarDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function addCalendarDays(iso: string, days: number): string {
  const date = parseCalendarDate(iso);
  if (!date || days === 0) return iso;
  date.setDate(date.getDate() + days);
  return formatCalendarDate(date);
}

function calendarDaysBetween(fromIso: string, toIso: string): number {
  const from = parseCalendarDate(fromIso);
  const to = parseCalendarDate(toIso);
  if (!from || !to) return 0;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/** Next date with the same weekday as `storedDate`, including today. */
export function alignDeliveryDate(storedDate: string, referenceDate = new Date()): string {
  const stored = parseCalendarDate(storedDate);
  if (!stored) return storedDate;
  const ref = new Date(referenceDate);
  ref.setHours(12, 0, 0, 0);
  let delta = stored.getDay() - ref.getDay();
  if (delta < 0) delta += 7;
  ref.setDate(ref.getDate() + delta);
  return formatCalendarDate(ref);
}

type DatedPlan<TSegment> = {
  deliveryDate: string;
  batchId: string;
  segments: TSegment[];
};

/** Move a built route's delivery dates onto the upcoming week without changing stop order. */
export function withCurrentDeliveryDates<TSegment extends { deliveryDate: string }, TPlan extends DatedPlan<TSegment>>(
  plan: TPlan,
  referenceDate = new Date()
): TPlan {
  const aligned = alignDeliveryDate(plan.deliveryDate, referenceDate);
  const shift = calendarDaysBetween(plan.deliveryDate, aligned);
  if (shift === 0) return plan;
  const deliveryDate = addCalendarDays(plan.deliveryDate, shift);
  return {
    ...plan,
    deliveryDate,
    batchId: plan.batchId.split(plan.deliveryDate).join(deliveryDate),
    segments: plan.segments.map((segment) => ({
      ...segment,
      deliveryDate: addCalendarDays(segment.deliveryDate, shift),
    })),
  };
}
