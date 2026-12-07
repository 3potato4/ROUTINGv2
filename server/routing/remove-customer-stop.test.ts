import {
  addOrderSelections,
  clearCustomerData,
  getCustomerListItems,
  getOrders,
  importWeeklyCustomersCsv,
} from "../data/customer-store.js";
import {
  appendTruckSegment,
  buildRoutePlan,
  moveStopBetweenSegments,
  removeCustomerFromPlan,
  reorderStopInSegment,
} from "./planner.js";

const REF = new Date("2026-09-10T12:00:00");
const csv = `name,street 1 (Address - Street 1),City(Address - City),phone numbers,Delivery instructions,Territory
Alba,7 W King St,Malvern,Frank 610-350-7502,Front door,Southern Susquehanna Valley
Bolete,1740 Seidersville Rd,Bethlehem,Eli 610-297-0847,Back door,Northeast PA
`;

clearCustomerData();
const imported = await importWeeklyCustomersCsv(csv, REF, "remove-stop.csv");
if (imported.customerCount !== 2) throw new Error("import failed");
const [alba, bolete] = getCustomerListItems();
const added = addOrderSelections(
  [
    { customerId: alba!.id, cases: 4, cycleId: "western-susquehanna-wed" },
    { customerId: bolete!.id, cases: 2, cycleId: "western-susquehanna-wed" },
  ],
  REF
);
if (added.errors.length > 0) throw new Error(added.errors.join("; "));

const { plan, matrix } = await buildRoutePlan("western-susquehanna-wed", getOrders(), REF);
const truckCount = plan.segments.length;
if (!plan.allStops.some((stop) => stop.customerId === alba!.id)) {
  throw new Error("Alba should be on the built route");
}

const withTruck = await appendTruckSegment(plan, matrix);
const albaStopId = `stop-${alba!.id}`;
const boleteStopId = `stop-${bolete!.id}`;
const albaSegment = withTruck.segments.find((segment) =>
  segment.stops.some((assignment) => assignment.stopId === albaStopId)
);
if (!albaSegment) throw new Error("Alba has no truck");
const otherTruck = withTruck.segments.find((segment) => segment.id !== albaSegment.id);
if (!otherTruck) throw new Error("expected a second truck");
const moved = await moveStopBetweenSegments(
  withTruck,
  boleteStopId,
  withTruck.segments.find((segment) =>
    segment.stops.some((assignment) => assignment.stopId === boleteStopId)
  )!.id,
  otherTruck.id,
  otherTruck.stops.length,
  matrix
);
const boleteSegment = moved.segments.find((segment) =>
  segment.stops.some((assignment) => assignment.stopId === boleteStopId)
);
if (!boleteSegment || boleteSegment.stops.length < 2) {
  // Order check still applies on Alba's truck if Bolete did not land with another stop.
}
const ordered =
  albaSegment.stops.length >= 2
    ? await reorderStopInSegment(moved, albaSegment.id, albaStopId, 0, matrix)
    : moved;

function placement(route: typeof ordered) {
  return route.segments.map((segment) => ({
    id: segment.id,
    stops: segment.stops.map((assignment) => assignment.stopId),
  }));
}

const before = placement(ordered);
const next = await removeCustomerFromPlan(ordered, alba!.id, matrix);
const after = placement(next);

if (next.segments.length !== ordered.segments.length) {
  throw new Error(`removing one stop changed the route from ${ordered.segments.length} trucks to ${next.segments.length}`);
}
if (after.length !== before.length) throw new Error("a truck was added or removed");
for (let i = 0; i < before.length; i++) {
  const kept = before[i]!.stops.filter((stopId) => stopId !== albaStopId);
  if (after[i]!.id !== before[i]!.id) throw new Error("truck identity changed");
  if (after[i]!.stops.join() !== kept.join()) {
    throw new Error(
      `truck ${before[i]!.id} changed from ${kept.join(" > ")} to ${after[i]!.stops.join(" > ")}`
    );
  }
}
if (next.allStops.some((stop) => stop.customerId === alba!.id)) {
  throw new Error("removed account is still on the route");
}
if (!next.allStops.some((stop) => stop.customerId === bolete!.id)) {
  throw new Error("the other account was cleared with the removed stop");
}
if (truckCount < 1) throw new Error("route was not built");

console.log("Remove-customer-stop test passed.");
