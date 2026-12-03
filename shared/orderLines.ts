export function stopListTitle(stop: {
  customerName: string;
  additionalOrder?: boolean;
  orderSequence?: number;
}): string {
  if (stop.additionalOrder && stop.orderSequence && stop.orderSequence > 1) {
    return `${stop.customerName} ORDER ${stop.orderSequence}`;
  }
  return stop.customerName;
}

export function formatDeliveryDriver(driver?: { name?: string; phone?: string } | null): string | null {
  const name = driver?.name?.trim() ?? "";
  const phone = driver?.phone?.trim() ?? "";
  if (name && phone) return `Driver: ${name} · ${phone}`;
  if (name) return `Driver: ${name}`;
  if (phone) return `Driver: ${phone}`;
  return null;
}
