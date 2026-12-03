import { clearCustomerData, getCustomerListItems, getOrders, importWeeklyCustomersCsv, addOrderSelections, addAccountOrder, removeAccountOrder } from "./customer-store.js";
import { buildRoutePlan, ordersToStops } from "../routing/planner.js";

const REF = new Date("2026-09-10T12:00:00");
const csv = `name,street 1 (Address - Street 1),City(Address - City),phone numbers,Delivery instructions,Territory
Alba,7 W King St,Malvern,Frank 610-350-7502,Front door,Southern Susquehanna Valley
`;

clearCustomerData();
const imported = await importWeeklyCustomersCsv(csv, REF, "multi.csv");
if (imported.customerCount !== 1) throw new Error("import failed");
const account = getCustomerListItems()[0]!;
const added = addOrderSelections(
  [{ customerId: account.id, cases: 6, cycleId: "western-susquehanna-wed" }],
  REF
);
if (added.errors.length > 0) throw new Error(added.errors.join("; "));

const extra = addAccountOrder(account.id, REF);
if (!extra.customer || extra.customer.orders.length !== 2) {
  throw new Error(`expected 2 orders, got ${extra.customer?.orders.length}`);
}
if (extra.customer.cases !== 6) throw new Error(`expected 6 cases, got ${extra.customer.cases}`);

const stops = ordersToStops(getOrders().filter((order) => order.cycleId === extra.cycleId));
if (stops.length !== 2) throw new Error(`expected 2 stops, got ${stops.length}`);
if (stops[0]!.additionalOrder) throw new Error("first stop should be the account visit");
if (stops[0]!.cases !== 6) throw new Error("primary stop should keep the original cases");
if (!stops[1]!.additionalOrder) throw new Error("second stop should be an additional order");
if (stops[1]!.orderSequence !== 2) throw new Error("first additional stop should be ORDER 2");
if (stops[1]!.cases !== 0) throw new Error("additional stop should not add cases");

const third = addAccountOrder(account.id, REF);
const three = ordersToStops(getOrders().filter((order) => order.cycleId === extra.cycleId));
if (three[2]?.orderSequence !== 3) throw new Error("second additional stop should be ORDER 3");
if (!third.orderId) throw new Error("third order was not created");
if (stops[1]!.id !== `stop-${extra.orderId}`) throw new Error("additional stop id should follow the order");

const { plan } = await buildRoutePlan(extra.cycleId!, getOrders(), REF);
const segment = plan.segments.find((item) => item.stops.some((assignment) => assignment.stopId === stops[1]!.id));
if (!segment) throw new Error("additional stop was not placed on the route");
const ids = segment.stops.map((assignment) => assignment.stopId);
if (ids.indexOf(stops[1]!.id) !== ids.indexOf(stops[0]!.id) + 1) {
  throw new Error("additional stop should sit directly under the account");
}
if (segment.validation.stopDriveMinutes?.[stops[1]!.id] !== 0) {
  throw new Error("additional stop drive time should be 0");
}
if (segment.validation.stopEtas[stops[1]!.id] !== segment.validation.stopEtas[stops[0]!.id]) {
  throw new Error("additional stop should arrive with the account, not later");
}
const minutesWithExtra = segment.validation.totalRouteMinutes;

const removed = removeAccountOrder(extra.orderId!, REF);
if (removed.removedAccount) throw new Error("removing one additional order should keep the account");
const renumbered = ordersToStops(getOrders().filter((order) => order.cycleId === extra.cycleId));
if (renumbered[1]?.orderSequence !== 2) {
  throw new Error("the remaining additional order should become ORDER 2");
}
const cleared = removeAccountOrder(third.orderId!, REF);
if (cleared.customer?.orders.length !== 1) throw new Error("expected one order left");

const { plan: solo } = await buildRoutePlan(extra.cycleId!, getOrders(), REF);
const soloMinutes = solo.segments.reduce((sum, item) => sum + (item.validation.totalRouteMinutes ?? 0), 0);
if (soloMinutes !== minutesWithExtra) {
  throw new Error(`additional order changed route time from ${soloMinutes} to ${minutesWithExtra}`);
}

console.log("Multi-order test passed.");
