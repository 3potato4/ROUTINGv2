import { useEffect, useState } from "react";
import { sanitizeTeamMembers } from "@shared/teamMembers";
import { fetchCustomerList } from "./api";

/** Account id → sales rep, from the current customer records. */
export function useAccountReps(): { reps: Map<string, string>; ready: boolean } {
  const [reps, setReps] = useState<Map<string, string>>(() => new Map());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCustomerList()
      .then((customers) => {
        if (cancelled) return;
        const map = new Map<string, string>();
        for (const customer of customers) {
          const rep = sanitizeTeamMembers(customer.teamMembers ?? "");
          if (rep) map.set(customer.id, rep);
        }
        setReps(map);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { reps, ready };
}

export function repForStop(
  stop: { customerId: string; teamMembers?: string },
  reps: Map<string, string>
): string {
  return sanitizeTeamMembers(reps.get(stop.customerId) || stop.teamMembers || "") || "—";
}
