export interface AccountRepContact {
  name: string;
  territory: string;
  phone: string;
}

/** Sales reps who can appear on a delivery manifest, in roster order. */
export const ACCOUNT_REPS: AccountRepContact[] = [
  { name: "Suzanne Roth", territory: "NEPA", phone: "(570) 592-6142" },
  { name: "Emily Carlton", territory: "Pittsburgh", phone: "(412) 652-2406" },
  { name: "Angela Riccetti", territory: "SSV", phone: "(610) 724-3747" },
  { name: "Jordan Fuller", territory: "PE/NS", phone: "(215) 833-3624" },
];

export function accountRepLabel(rep: AccountRepContact): string {
  return rep.name.split(/\s+/)[0] ?? rep.name;
}

/** First names only, for the manifest. Drops last names and territory labels. */
export function manifestRepLabel(raw?: string): string {
  const text = (raw ?? "").trim();
  if (!text || text === "—") return "—";
  const lower = text.toLowerCase();
  const matched = ACCOUNT_REPS.filter((rep) => lower.includes(rep.name.toLowerCase()));
  if (matched.length > 0) return matched.map(accountRepLabel).join(" and ");
  const firstNames = text
    .split(/\s+and\s+|\s*&\s*|,\s*|;\s*/i)
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter(Boolean);
  return firstNames.length > 0 ? firstNames.join(" and ") : "—";
}

/** Reps who have at least one account on this manifest, in roster order. */
export function repsOnStops(stops: { teamMembers?: string }[]): AccountRepContact[] {
  const present = new Set<string>();
  for (const stop of stops) {
    const raw = (stop.teamMembers ?? "").trim();
    if (!raw || raw === "—") continue;
    const lower = raw.toLowerCase();
    for (const rep of ACCOUNT_REPS) {
      if (lower.includes(rep.name.toLowerCase())) present.add(rep.name);
    }
  }
  return ACCOUNT_REPS.filter((rep) => present.has(rep.name));
}
