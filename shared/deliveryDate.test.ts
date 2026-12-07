import { alignDeliveryDate, withCurrentDeliveryDates } from "./deliveryDate.ts";

const monday = new Date(2026, 11, 7, 16, 0, 0);
if (monday.getDay() !== 1) throw new Error("expected Monday fixture");

if (alignDeliveryDate("2026-09-17", monday) !== "2026-12-10") {
  throw new Error(`Thursday stayed ${alignDeliveryDate("2026-09-17", monday)}`);
}
if (alignDeliveryDate("2026-09-15", monday) !== "2026-12-08") {
  throw new Error(`Tuesday stayed ${alignDeliveryDate("2026-09-15", monday)}`);
}
if (alignDeliveryDate("2026-12-10", monday) !== "2026-12-10") {
  throw new Error("an already upcoming date should stay put");
}

const thursday = new Date(2026, 11, 10, 9, 0, 0);
if (alignDeliveryDate("2026-09-17", thursday) !== "2026-12-10") {
  throw new Error("delivery day itself should stay today, not roll a week");
}

const plan = withCurrentDeliveryDates(
  {
    deliveryDate: "2026-09-16",
    batchId: "batch-pittsburgh-2026-09-16",
    segments: [
      { deliveryDate: "2026-09-16", id: "wed" },
      { deliveryDate: "2026-09-17", id: "thu" },
      { deliveryDate: "2026-09-18", id: "fri" },
    ],
  },
  monday
);
if (plan.deliveryDate !== "2026-12-09") throw new Error(plan.deliveryDate);
if (plan.batchId !== "batch-pittsburgh-2026-12-09") throw new Error(plan.batchId);
const dates = plan.segments.map((segment) => segment.deliveryDate).join(",");
if (dates !== "2026-12-09,2026-12-10,2026-12-11") throw new Error(dates);
if (plan.segments[0]?.id !== "wed") throw new Error("segment identity should stay");
if (withCurrentDeliveryDates(plan, monday) !== plan) {
  throw new Error("aligning an up-to-date plan should keep the same object");
}

console.log("Delivery date test passed.");
