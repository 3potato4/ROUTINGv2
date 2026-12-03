import type {
  AddStopInput,
  AddStopResult,
  Customer,
  CustomerAccountUpdate,
  CustomerListItem,
  CustomerUploadSummary,
  ManualOrderInput,
  Order,
  OrderSelectionInput,
} from "../../shared/types.js";
import { parseContactEmailField, parseCustomersCsv } from "./csv-parser.js";
import {
  cycleNumberFromId,
  getCycleById,
  getTerritoryDisplayName,
  resolveCycleId,
  resolveTerritoryInput,
} from "./territories.js";
import { defaultApprovedAt } from "../routing/scheduling.js";
import { MIN_ORDER_CASES } from "../../shared/constants.js";
import { normalizeContactFields } from "../../shared/contactFormat.js";
import { applyTeamMembersPolicy, sanitizeTeamMembers } from "../../shared/teamMembers.js";
import { resolveCoordinates, normalizeAddressFields, consumeGeocoderAlerts, resetGeocoderAlerts } from "./geocoder.js";

let orderSeq = 0;

function nextOrderId(customerId: string): string {
  orderSeq += 1;
  return `order-${customerId}-${Date.now()}-${orderSeq}`;
}

let customers: Customer[] = [];
let orders: Order[] = [];
let uploadSummary: CustomerUploadSummary | null = null;
let suggestedCases: Record<string, number> = {};
let suggestedCycles: Record<string, number> = {};
let awaitingOrderSelection = false;
let fromCsvUpload = false;

export function isFromCsvUpload(): boolean {
  return fromCsvUpload;
}

export function getCustomers(): Customer[] {
  return customers;
}

export function getOrders(): Order[] {
  return orders;
}

export function getCustomerById(id: string): Customer | undefined {
  return customers.find((c) => c.id === id);
}

export function updateCustomerContact(
  customerId: string,
  contactName: string,
  contactPhone: string
): Customer | null {
  const customer = customers.find((c) => c.id === customerId);
  if (!customer) return null;
  const normalized = normalizeContactFields(contactName, contactPhone);
  customer.contactName = normalized.contactName;
  customer.contactPhone = normalized.contactPhone;
  return customer;
}

export function updateCustomerDeliveryInstructions(
  customerId: string,
  deliveryInstructions: string
): Customer | null {
  const customer = customers.find((c) => c.id === customerId);
  if (!customer) return null;
  customer.deliveryInstructions = deliveryInstructions.trim();
  return customer;
}

function ordersForCustomer(customerId: string): Order[] {
  return orders.filter((o) => o.customerId === customerId);
}

function toOrderLine(order: Order): CustomerListItem["orders"][number] {
  return {
    id: order.id,
    cases: order.cases,
    ...(order.label ? { label: order.label } : {}),
  };
}

function customerToListItem(c: Customer): CustomerListItem {
  applyTeamMembersPolicy(c);
  const customerOrders = ordersForCustomer(c.id);
  const existing = customerOrders[0];
  const suggested = suggestedCases[c.id];
  const caseTotal = customerOrders.reduce((sum, order) => sum + order.cases, 0);
  return {
    ...c,
    territoryName: getTerritoryDisplayName(c.territoryId),
    hasOrder: customerOrders.length > 0,
    cases: customerOrders.length > 0 ? caseTotal : (suggested ?? 0),
    orders: customerOrders.map(toOrderLine),
    cycle: existing ? cycleNumberFromId(existing.cycleId) : suggestedCycles[c.id],
    orderCycleId: existing?.cycleId,
  };
}

export function getCustomerListItemById(customerId: string): CustomerListItem | null {
  const customer = getCustomerById(customerId);
  if (!customer) return null;
  return customerToListItem(customer);
}

export async function updateCustomerAccount(
  customerId: string,
  input: CustomerAccountUpdate
): Promise<{ customer: CustomerListItem | null; warnings: string[] }> {
  const customer = getCustomerById(customerId);
  if (!customer) return { customer: null, warnings: [] };

  const warnings: string[] = [];
  const prevAddress = customer.address;
  const prevCity = customer.city;

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      return { customer: null, warnings: ["Restaurant name is required"] };
    }
    customer.name = name;
  }

  if (input.address !== undefined) customer.address = input.address.trim();
  if (input.city !== undefined) customer.city = input.city.trim();

  if (input.contactName !== undefined || input.contactPhone !== undefined) {
    updateCustomerContact(
      customerId,
      input.contactName ?? customer.contactName,
      input.contactPhone ?? customer.contactPhone
    );
  }

  if (input.contactEmail !== undefined) {
    customer.contactEmail = parseContactEmailField(input.contactEmail);
  }

  if (input.deliveryInstructions !== undefined) {
    customer.deliveryInstructions = input.deliveryInstructions.trim();
  }

  if (input.paymentMethod !== undefined) {
    customer.paymentMethod = input.paymentMethod.trim();
  }

  if (input.teamMembers !== undefined) {
    customer.teamMembers = sanitizeTeamMembers(input.teamMembers);
  }

  if (input.outfieldLid !== undefined) {
    customer.outfieldLid = input.outfieldLid.trim();
  }

  const addressChanged =
    customer.address !== prevAddress || customer.city !== prevCity;
  if (addressChanged && customer.address && customer.city) {
    const { street, city, zip } = normalizeAddressFields(customer.address, customer.city);
    customer.address = street;
    customer.city = city;
    const coords = await resolveCoordinates(
      street,
      city,
      customer.territoryId,
      customer.name,
      zip
    );
    customer.lat = coords.lat;
    customer.lng = coords.lng;
    customer.coordinateSource = coords.geocoded ? "geocoded" : "approximate";
    if (!coords.geocoded) {
      warnings.push("Address updated but location is approximate");
    }
  }

  return { customer: customerToListItem(customer), warnings };
}

export function getUploadSummary(): CustomerUploadSummary | null {
  return uploadSummary;
}

export function isAwaitingOrderSelection(): boolean {
  return awaitingOrderSelection;
}

export function getCustomerListItems(): CustomerListItem[] {
  if (customers.length === 0) return [];

  const orderByCustomer = new Map(orders.map((o) => [o.customerId, o]));

  return customers.map((c) => customerToListItem(c));
}

export async function importWeeklyCustomersCsv(
  csvText: string,
  referenceDate: Date,
  filename?: string
): Promise<CustomerUploadSummary> {
  const result = await parseCustomersCsv(csvText, referenceDate);

  if (result.customers.length === 0) {
    uploadSummary = {
      uploadedAt: new Date().toISOString(),
      customerCount: 0,
      orderCount: 0,
      filename,
      errors: result.errors.length
        ? result.errors
        : ["CSV did not contain any importable accounts."],
      warnings: result.warnings,
      awaitingOrderSelection: false,
    };
    return uploadSummary;
  }

  customers = result.customers;
  for (const c of customers) applyTeamMembersPolicy(c);
  orders = [];
  suggestedCases = result.suggestedCases;
  suggestedCycles = result.suggestedCycles;
  awaitingOrderSelection = customers.length > 0;
  fromCsvUpload = true;

  const geocode = await geocodeLoadedCustomers();

  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: 0,
    filename,
    errors: result.errors,
    warnings: [...result.warnings, ...geocode.warnings],
    awaitingOrderSelection: true,
    fromCsvUpload: true,
  };

  return uploadSummary;
}

function slugifyCustomerId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return base || "customer";
}

function uniqueCustomerId(name: string): string {
  let id = slugifyCustomerId(name);
  let n = 1;
  while (customers.some((c) => c.id === id)) {
    id = `${slugifyCustomerId(name)}-${n++}`;
  }
  return id;
}

export function getAvailableCustomersForCycle(cycleId: string): CustomerListItem[] {
  const cycle = getCycleById(cycleId);
  if (!cycle) return [];

  const onThisRoute = new Set(
    orders.filter((o) => o.cycleId === cycleId).map((o) => o.customerId)
  );

  return getCustomerListItems().filter((c) => !onThisRoute.has(c.id));
}

function findOrderForCustomer(customerId: string): Order | undefined {
  return orders.find((o) => o.customerId === customerId);
}

function pushOrderForCustomer(
  customer: Customer,
  cycleId: string,
  referenceDate: Date,
  cases: number = MIN_ORDER_CASES
): void {
  if (findOrderForCustomer(customer.id)) {
    throw new Error(`${customer.name} already has an order this week`);
  }
  orders.push({
    id: nextOrderId(customer.id),
    customerId: customer.id,
    territoryId: customer.territoryId,
    cycleId,
    cases,
    approvedAt: defaultApprovedAt(cycleId, referenceDate),
    status: "approved",
  });
}

/** Assign the account to a route, or move every order for that account onto the route. */
function assignCustomerToRoute(
  customer: Customer,
  cycleId: string,
  referenceDate: Date,
  cases: number,
  explicitRoute: boolean
): "created" | "moved" | "unchanged" {
  const existing = ordersForCustomer(customer.id);
  if (existing.length === 0) {
    orders.push({
      id: nextOrderId(customer.id),
      customerId: customer.id,
      territoryId: customer.territoryId,
      cycleId,
      cases,
      approvedAt: defaultApprovedAt(cycleId, referenceDate),
      status: "approved",
    });
    return "created";
  }
  if (existing.every((order) => order.cycleId === cycleId)) return "unchanged";
  if (!explicitRoute) {
    throw new Error(`${customer.name} is already on orders this week`);
  }
  for (const order of existing) {
    order.cycleId = cycleId;
    order.territoryId = customer.territoryId;
    order.approvedAt = defaultApprovedAt(cycleId, referenceDate);
  }
  return "moved";
}

function buildSummaryFromErrors(
  errors: string[],
  warnings: string[]
): CustomerUploadSummary {
  return {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors,
    warnings,
    awaitingOrderSelection: awaitingOrderSelection,
    fromCsvUpload: fromCsvUpload || customers.length > 0,
  };
}

function finalizeOrderSummary(warnings: string[]): CustomerUploadSummary {
  fromCsvUpload = true;
  awaitingOrderSelection = false;
  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors: [],
    warnings,
    awaitingOrderSelection: false,
    fromCsvUpload: true,
  };
  return uploadSummary;
}

async function createManualCustomer(
  input: ManualOrderInput,
  referenceDate: Date,
  forceCycleId?: string
): Promise<{ customer?: Customer; cycleId?: string; warnings: string[]; errors: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const restaurantName = input.restaurantName?.trim() ?? "";
  const address = input.address?.trim() ?? "";
  const city = input.city?.trim() ?? "";
  const deliveryInstructions = input.deliveryInstructions?.trim() ?? "";

  if (!restaurantName) errors.push("Restaurant name is required");
  if (!address) errors.push("Street address is required");
  if (!city) errors.push("City is required");

  const territoryId = resolveTerritoryInput(input.territoryId ?? "");
  if (!territoryId) {
    errors.push(`Unknown territory: ${input.territoryId || "(empty)"}`);
  }

  const { contactName, contactPhone } = normalizeContactFields(
    input.contactName?.trim() ?? "",
    input.contactPhone?.trim() ?? ""
  );
  if (!contactName) warnings.push("Contact name is missing");
  if (!contactPhone) warnings.push("Phone number is missing or could not be parsed");

  if (errors.length > 0) return { warnings, errors };

  let cycleId: string;
  try {
    cycleId =
      forceCycleId ??
      resolveCycleId(
        territoryId!,
        input.cycle !== undefined ? input.cycle : undefined,
        referenceDate
      );
  } catch {
    return {
      warnings,
      errors: [`Could not assign delivery cycle for ${restaurantName}`],
    };
  }

  const { street, city: normCity } = normalizeAddressFields(address, city);
  const coords = await resolveCoordinates(street, normCity, territoryId!, restaurantName);
  if (!coords.geocoded) {
    warnings.push(
      `${restaurantName}: address not found — using approximate territory location`
    );
  }

  const customer: Customer = {
    id: uniqueCustomerId(restaurantName),
    name: restaurantName,
    address: street,
    city: normCity,
    territoryId: territoryId!,
    lat: coords.lat,
    lng: coords.lng,
    contactName,
    contactPhone,
    deliveryInstructions,
  };

  customers.push(customer);
  return { customer, cycleId, warnings, errors };
}

export async function addManualOrder(
  input: ManualOrderInput,
  referenceDate: Date
): Promise<CustomerUploadSummary> {
  const created = await createManualCustomer(input, referenceDate);
  if (created.errors.length > 0) {
    return buildSummaryFromErrors(created.errors, created.warnings);
  }

  pushOrderForCustomer(created.customer!, created.cycleId!, referenceDate);
  return finalizeOrderSummary(created.warnings);
}

export async function addStopToRoute(
  cycleId: string,
  input: AddStopInput,
  referenceDate: Date
): Promise<AddStopResult> {
  const cycle = getCycleById(cycleId);
  if (!cycle) {
    const errors = ["Unknown route"];
    return { summary: buildSummaryFromErrors(errors, []), errors, warnings: [] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  if ("customerId" in input && input.customerId) {
    const customer = getCustomerById(input.customerId);
    if (!customer) {
      errors.push("Customer not found");
    } else {
      const existing = ordersForCustomer(customer.id);
      if (existing.some((order) => order.cycleId === cycleId)) {
        errors.push(`${customer.name} is already on this route`);
      } else if (existing.length > 0) {
        assignCustomerToRoute(customer, cycleId, referenceDate, MIN_ORDER_CASES, true);
      } else {
        pushOrderForCustomer(customer, cycleId, referenceDate);
      }
    }
  } else {
    const manual = input as ManualOrderInput;
    const territoryId = resolveTerritoryInput(manual.territoryId ?? "");
    if (!territoryId) {
      errors.push(`Unknown territory: ${manual.territoryId || "(empty)"}`);
    } else {
      const created = await createManualCustomer(manual, referenceDate, cycleId);
      warnings.push(...created.warnings);
      errors.push(...created.errors);
      if (created.errors.length === 0 && created.customer) {
        pushOrderForCustomer(created.customer, cycleId, referenceDate);
      }
    }
  }

  if (errors.length > 0) {
    return { summary: buildSummaryFromErrors(errors, warnings), errors, warnings };
  }

  return {
    summary: finalizeOrderSummary(warnings),
    errors: [],
    warnings,
  };
}

function resolveOrderCycleId(
  customer: Customer,
  sel: OrderSelectionInput,
  referenceDate: Date,
  batchCycleId?: string
): string {
  const explicitRouteId = batchCycleId?.trim() || sel.cycleId?.trim();
  if (explicitRouteId) {
    const cycle = getCycleById(explicitRouteId);
    if (!cycle) {
      throw new Error(`Unknown route: ${explicitRouteId}`);
    }
    return cycle.id;
  }
  return resolveCycleId(
    customer.territoryId,
    sel.cycle !== undefined ? sel.cycle : undefined,
    referenceDate
  );
}

export function applyOrderSelection(
  selections: OrderSelectionInput[],
  referenceDate: Date
): CustomerUploadSummary {
  const errors: string[] = [];
  orders = [];

  selections.forEach((sel, idx) => {
    const customer = getCustomerById(sel.customerId);
    if (!customer) {
      errors.push(`Unknown customer: ${sel.customerId}`);
      return;
    }
    try {
      const cycleId = resolveOrderCycleId(customer, sel, referenceDate);
      const label = sel.label?.trim();
      orders.push({
        id: `order-${customer.id}-${idx}`,
        customerId: customer.id,
        territoryId: customer.territoryId,
        cycleId,
        cases: sel.cases ?? 1,
        ...(label ? { label } : {}),
        approvedAt: defaultApprovedAt(cycleId, referenceDate),
        status: "approved",
      });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : `Could not assign route for ${customer.name}`);
    }
  });

  suggestedCases = {};
  suggestedCycles = {};
  awaitingOrderSelection = false;

  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors,
    warnings: [],
    awaitingOrderSelection: false,
    fromCsvUpload: true,
  };

  return uploadSummary;
}

/** Append selected accounts to this week's orders without removing existing orders. */
export function addOrderSelections(
  selections: OrderSelectionInput[],
  referenceDate: Date,
  batchCycleId?: string
): CustomerUploadSummary {
  const errors: string[] = [];
  const warnings: string[] = [];
  const batchRoute = batchCycleId?.trim() || undefined;

  for (const sel of selections) {
    const customer = getCustomerById(sel.customerId);
    if (!customer) {
      errors.push(`Unknown customer: ${sel.customerId}`);
      continue;
    }
    const explicitRoute = Boolean(batchRoute || sel.cycleId?.trim());
    try {
      const cycleId = resolveOrderCycleId(customer, sel, referenceDate, batchRoute);
      const cases = sel.cases ?? MIN_ORDER_CASES;
      const outcome = assignCustomerToRoute(
        customer,
        cycleId,
        referenceDate,
        cases,
        explicitRoute
      );
      if (outcome === "unchanged") {
        warnings.push(`${customer.name} is already on ${getCycleById(cycleId)?.name ?? cycleId}`);
      }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : `Could not assign route for ${customer.name}`);
    }
  }

  awaitingOrderSelection = false;

  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors,
    warnings,
    awaitingOrderSelection: false,
    fromCsvUpload: uploadSummary?.fromCsvUpload ?? fromCsvUpload,
  };

  return uploadSummary;
}

function ordersToSelections(): OrderSelectionInput[] {
  return orders.map((o) => ({
    customerId: o.customerId,
    cases: o.cases,
    cycleId: o.cycleId,
    cycle: cycleNumberFromId(o.cycleId),
    ...(o.label ? { label: o.label } : {}),
  }));
}

export function addAccountOrder(
  customerId: string,
  referenceDate: Date
): { customer: CustomerListItem | null; error?: string; cycleId?: string; orderId?: string } {
  const customer = getCustomerById(customerId);
  if (!customer) return { customer: null, error: "Account not found" };
  const existing = ordersForCustomer(customerId);
  if (existing.length === 0) {
    return { customer: null, error: `${customer.name} is not on a route yet` };
  }
  const cycleId = existing[0]!.cycleId;
  const orderId = nextOrderId(customerId);
  orders.push({
    id: orderId,
    customerId,
    territoryId: customer.territoryId,
    cycleId,
    cases: 0,
    label: "Additional order",
    approvedAt: defaultApprovedAt(cycleId, referenceDate),
    status: "approved",
  });
  awaitingOrderSelection = false;
  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors: [],
    warnings: [],
    awaitingOrderSelection: false,
    fromCsvUpload: uploadSummary?.fromCsvUpload ?? fromCsvUpload,
  };
  return { customer: customerToListItem(customer), cycleId, orderId };
}

export function removeAccountOrder(
  orderId: string,
  referenceDate: Date
): { customer: CustomerListItem | null; error?: string; cycleId?: string; removedAccount?: boolean } {
  const order = orders.find((o) => o.id === orderId);
  if (!order) return { customer: null, error: "Order not found" };
  const customer = getCustomerById(order.customerId);
  const siblings = ordersForCustomer(order.customerId);
  const cycleId = order.cycleId;
  if (siblings.length <= 1) {
    removeOrderForCustomer(order.customerId, referenceDate);
    return {
      customer: customer ? customerToListItem(customer) : null,
      cycleId,
      removedAccount: true,
    };
  }
  orders = orders.filter((o) => o.id !== orderId);
  uploadSummary = {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors: [],
    warnings: [],
    awaitingOrderSelection: false,
    fromCsvUpload: uploadSummary?.fromCsvUpload ?? fromCsvUpload,
  };
  return {
    customer: customer ? customerToListItem(customer) : null,
    cycleId,
    removedAccount: false,
  };
}

export function removeOrderForCustomer(
  customerId: string,
  referenceDate: Date
): CustomerUploadSummary {
  const remaining = ordersToSelections().filter((s) => s.customerId !== customerId);
  return applyOrderSelection(remaining, referenceDate);
}

export function clearOrdersForCycle(cycleId: string, referenceDate: Date): CustomerUploadSummary {
  const remaining = ordersToSelections().filter((s) => s.cycleId !== cycleId);
  return applyOrderSelection(remaining, referenceDate);
}

export function clearCustomerData(): CustomerUploadSummary {
  customers = [];
  orders = [];
  suggestedCases = {};
  suggestedCycles = {};
  awaitingOrderSelection = false;
  fromCsvUpload = false;
  uploadSummary = null;
  return {
    uploadedAt: new Date().toISOString(),
    customerCount: 0,
    orderCount: 0,
    errors: [],
    warnings: [],
    awaitingOrderSelection: false,
    fromCsvUpload: false,
  };
}

async function geocodeLoadedCustomers(options?: {
  forceAddressGeocode?: boolean;
}): Promise<{
  outfieldCsv: number;
  geocoded: number;
  approximate: number;
  warnings: string[];
}> {
  const warnings: string[] = [];
  let outfieldCsv = 0;
  let geocoded = 0;
  let approximate = 0;
  const forceAddressGeocode = options?.forceAddressGeocode === true;

  resetGeocoderAlerts();

  for (const customer of customers) {
    const { street, city, zip } = normalizeAddressFields(customer.address, customer.city);
    customer.address = street;
    customer.city = city;

    const keepOutfieldCsv =
      !forceAddressGeocode && customer.coordinateSource === "outfield_csv";

    if (keepOutfieldCsv) {
      outfieldCsv++;
      continue;
    }

    const coords = await resolveCoordinates(
      street,
      city,
      customer.territoryId,
      customer.name,
      zip
    );
    customer.lat = coords.lat;
    customer.lng = coords.lng;

    if (coords.geocoded) {
      geocoded++;
      customer.coordinateSource = "geocoded";
    } else {
      approximate++;
      customer.coordinateSource = "approximate";
      warnings.push(
        `${customer.name}: address not found — using approximate territory location`
      );
    }

    if (!process.env.GOOGLE_MAPS_API_KEY?.trim()) {
      await new Promise((r) => setTimeout(r, 250));
    } else {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  for (const alert of consumeGeocoderAlerts()) {
    if (!warnings.includes(alert)) warnings.unshift(alert);
  }

  if (customers.length > 0) {
    if (outfieldCsv > 0 && !forceAddressGeocode) {
      warnings.unshift(
        `Used Outfield Latitude/Longitude for ${outfieldCsv} of ${customers.length} accounts` +
          (geocoded > 0 || approximate > 0
            ? `; geocoded ${geocoded} from address` +
              (approximate > 0 ? ` (${approximate} approximate)` : "")
            : "")
      );
    } else {
      warnings.unshift(
        `Geocoded ${geocoded} of ${customers.length} addresses for map and route optimization` +
          (approximate > 0 ? ` (${approximate} approximate)` : "")
      );
    }
  }

  return { outfieldCsv, geocoded, approximate, warnings };
}

export async function regeocodeAllCustomers(): Promise<CustomerUploadSummary> {
  const { warnings } = await geocodeLoadedCustomers({ forceAddressGeocode: true });

  return {
    uploadedAt: new Date().toISOString(),
    customerCount: customers.length,
    orderCount: orders.length,
    filename: uploadSummary?.filename,
    errors: [],
    warnings,
    awaitingOrderSelection,
    fromCsvUpload,
  };
}

/** Seeds the in-memory store for unit tests only. */
export function seedCustomerStoreForTests(testCustomers: Customer[], testOrders: Order[]): void {
  customers = [...testCustomers];
  orders = [...testOrders];
  suggestedCases = {};
  suggestedCycles = {};
  awaitingOrderSelection = false;
  fromCsvUpload = false;
  uploadSummary = null;
}
