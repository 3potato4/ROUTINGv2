import { useState } from "react";
import { addAccountOrder } from "../lib/api";
import type { CustomerListItem, RoutePlan } from "@shared/types";

interface AccountOrderEditorProps {
  customerId: string;
  disabled?: boolean;
  onUpdated: (result: { customer: CustomerListItem; plan: RoutePlan | null }) => void;
}

export default function AccountOrderEditor({
  customerId,
  disabled = false,
  onUpdated,
}: AccountOrderEditorProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd() {
    setBusy(true);
    setError(null);
    try {
      const result = await addAccountOrder(customerId);
      onUpdated(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add order");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="account-orders">
      <button
        type="button"
        className="btn btn--secondary btn--compact"
        disabled={disabled || busy}
        onClick={() => void handleAdd()}
      >
        {busy ? "Adding…" : "Add Additional Order"}
      </button>
      {error && <p className="account-orders__error">{error}</p>}
    </div>
  );
}
