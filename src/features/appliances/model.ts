// Pure builders for the records the appliance and asset screens write. Time is always an argument.
import type { Asset, AssetDocumentRole, Appliance, DocumentKind, PriceObservation, Reminder, Shortlist, ShortlistUrgency } from "../../core/domain/types.ts";
import { ID_REGEX, newId } from "../../core/ids.ts";
import { toSgtIso, todaySgt } from "../../core/dates.ts";
import { addMonths } from "../../core/domain/helpers.ts";
import { unitPriceFor } from "../../core/domain/units.ts";

export const HOUSEHOLD = "hh_me";

/** Category ids match the sample data's (`cat-…`). */
export const APPLIANCE_CATEGORIES = [
  { id: "cat-refrigerators", slug: "refrigerator", label: "Refrigerator" },
  { id: "cat-washers", slug: "washer", label: "Washing machine" },
  { id: "cat-dryers", slug: "dryer", label: "Dryer" },
  { id: "cat-air-conditioners", slug: "air_conditioner", label: "Air conditioner" },
  { id: "cat-vacuums", slug: "vacuum", label: "Vacuum cleaner" },
  { id: "cat-other-appliance", slug: "other", label: "Other appliance" },
] as const;

const category = (id: string) => APPLIANCE_CATEGORIES.find((c) => c.id === id) ?? APPLIANCE_CATEGORIES[APPLIANCE_CATEGORIES.length - 1]!;

/** Who added it: the first member with a real record id, else a fixed "me" id (v1 is one person). */
export function memberId(members: ReadonlyArray<{ userId: string }>): string {
  return members.find((m) => ID_REGEX.test(m.userId))?.userId ?? `mb_${"0".repeat(26)}`;
}

/** Drop undefined and empty-string fields: stored records omit what was not given. */
export function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

/** "" -> undefined; otherwise dollars to the cent. Throws on a negative or non-number. */
export function parseMoney(raw: string, what: string): number | undefined {
  const t = raw.trim();
  if (t === "") return undefined;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 100_000) throw new Error(`${what} must be between 0 and 100000.`);
  return Math.round(n * 100) / 100;
}

export function newAppliance(
  i: { brand: string; name: string; model: string; categoryId: string; warrantyMonths?: number; annualKwh?: number },
  nowMs: number,
): Appliance {
  const id = newId("ap", nowMs);
  if (!i.brand.trim() || !i.name.trim() || !i.model.trim()) throw new Error("Enter the brand, name and model number.");
  return {
    id,
    domain: "appliance",
    categoryId: i.categoryId,
    applianceCategory: category(i.categoryId).slug,
    brand: i.brand.trim(),
    name: i.name.trim(),
    modelNumber: i.model.trim(),
    packSize: { packQuantity: 1, packUnit: "unit", packCount: 1, baseUnit: "unit", baseQuantity: 1, label: "1 unit" },
    isVariableWeight: false,
    barcodes: [],
    identSource: "manual",
    identConfidence: 1,
    createdAt: toSgtIso(nowMs),
    spec: compact({ standardWarrantyMonths: i.warrantyMonths, annualKwh: i.annualKwh }),
  };
}

export function newShortlist(
  i: { name: string; categoryId: string; urgency: ShortlistUrgency; budgetMax?: number },
  by: string,
  nowMs: number,
): Shortlist {
  if (!i.name.trim()) throw new Error("Give the shortlist a name.");
  return compact({
    id: newId("sh", nowMs),
    householdId: HOUSEHOLD,
    name: i.name.trim(),
    categoryId: i.categoryId,
    urgency: i.urgency,
    budgetMax: i.budgetMax,
    status: "open" as const,
    items: [],
    createdByMemberId: by,
    createdAt: toSgtIso(nowMs),
  });
}

export function withItem(s: Shortlist, productId: string, by: string, nowMs: number): Shortlist {
  if (s.items.some((i) => i.productId === productId)) return s;
  const rank = Math.max(0, ...s.items.map((i) => i.rank)) + 1;
  return { ...s, items: [...s.items, { shortlistId: s.id, productId, rank, addedByMemberId: by, addedAt: toSgtIso(nowMs) }] };
}

export const withoutItem = (s: Shortlist, productId: string): Shortlist => ({ ...s, items: s.items.filter((i) => i.productId !== productId) });

export interface QuoteInput {
  retailerId: string;
  productId: string;
  price: number;
  delivery?: number;
  installation?: number;
  warrantyMonths?: number;
  bundled?: string;
  validUntil?: string;
  /** The saved price-tag photo, if there is one. */
  documentId?: string;
}

export function newQuote(i: QuoteInput, nowMs: number) {
  if (!(i.price > 0)) throw new Error("Enter the quoted price in S$, more than zero.");
  const id = newId("qt", nowMs);
  const at = toSgtIso(nowMs);
  const landed = Math.round((i.price + (i.delivery ?? 0) + (i.installation ?? 0)) * 100) / 100;
  const obs: PriceObservation & { source: "manual_in_store" } = compact({
    id,
    retailerId: i.retailerId,
    productId: i.productId,
    householdId: HOUSEHOLD,
    source: "manual_in_store" as const,
    // The link every observation needs: the photo's record, or the quote itself when there is no photo.
    sourceUrl: `nooki://documents/${i.documentId ?? id}`,
    sourceDocumentId: i.documentId,
    observedAt: at,
    validTo: i.validUntil ? `${i.validUntil}T23:59:59+08:00` : undefined,
    channel: "in_store" as const,
    currency: "SGD" as const,
    shelfPrice: i.price,
    effectivePrice: i.price,
    membershipRequired: false,
    availability: "unknown" as const,
    packSize: { packQuantity: 1, packUnit: "unit" as const, packCount: 1, baseUnit: "unit" as const, baseQuantity: 1, label: "1 unit" },
    unitPrice: unitPriceFor(i.price, 1, "unit"),
    matchType: "exact" as const,
    validationStatus: "valid" as const,
    validationFlags: [],
    priceKind: "market" as const,
  });
  const extras = compact({
    deliveryFee: i.delivery,
    installationFee: i.installation,
    warrantyMonthsOffered: i.warrantyMonths,
    bundledItems: (i.bundled ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20),
    landedPrice: landed,
  });
  return { ...obs, extras };
}

/** Contract 4.9: every change to a quote is audited. */
export function quoteAudit(recordId: string, action: "insert" | "delete", by: string, nowMs: number, value: Record<string, number | string>) {
  return {
    id: newId("au", nowMs),
    householdId: HOUSEHOLD,
    actorMemberId: by,
    actorKind: "member" as const,
    tableName: "quote",
    recordId,
    action,
    ...(action === "insert" ? { after: value } : { before: value }),
    changedFields: Object.keys(value),
    createdAt: toSgtIso(nowMs),
  };
}

export const documentKind = (role: AssetDocumentRole): DocumentKind => (role === "installation" ? "photo" : role);

export function newDocument(
  i: { id: string; storagePath: string; kind: DocumentKind; mimeType: "image/jpeg" | "application/pdf"; byteSize: number; sha256: string; by: string },
  nowMs: number,
) {
  return {
    id: i.id,
    householdId: HOUSEHOLD,
    kind: i.kind,
    storagePath: i.storagePath,
    mimeType: i.mimeType,
    byteSize: i.byteSize,
    sha256: i.sha256,
    captureChannel: i.mimeType === "application/pdf" ? ("app_upload_pdf" as const) : ("app_upload_image" as const),
    uploadedByMemberId: i.by,
    createdAt: toSgtIso(nowMs),
  };
}

export interface AssetInput {
  nickname: string;
  brand: string;
  modelNumber: string;
  categoryId: string;
  room: string;
  serialNumber: string;
  /** A store id, or OTHER_STORE with the shop typed into retailerName. */
  retailerId: string;
  retailerName?: string;
  purchasedOn: string;
  installedOn: string;
  purchasePrice?: number;
  freebies?: string;
  freebiesReceived?: boolean;
  status: Asset["status"];
  notes: string;
}

/** The "Other" choice under Bought at: the shop name is typed in instead. */
export const OTHER_STORE = "other";

/** Where an asset was bought, in words, or undefined when not recorded. */
export function boughtAt(a: Pick<Asset, "retailerId" | "retailerName">, nameOf: (id: string) => string): string | undefined {
  return a.retailerId ? nameOf(a.retailerId) : a.retailerName;
}

/** Stored shape of an asset: the loader attaches each document record; the file holds only the reference. */
export const storedAsset = (a: Asset) => ({ ...a, documents: a.documents.map(({ assetId, documentId, role }) => ({ assetId, documentId, role })) });

/** A new asset, or `prev` with the form's fields replaced (warranties, documents and history are kept). */
/** The form field a problem belongs to, named as the form names its inputs. */
export type AssetField = "brand" | "model" | "retailerName" | "purchasedOn" | "installedOn";
export type FieldProblem = { field: AssetField; message: string };

/**
 * Everything wrong with the typed-in appliance, one entry per field, in form order, so the form can mark each
 * field and move focus to the first. Dates are `YYYY-MM-DD`, so they compare as text.
 */
export function assetInputProblems(i: AssetInput, nowMs: number): FieldProblem[] {
  const out: FieldProblem[] = [];
  const today = todaySgt(nowMs);
  if (!i.brand.trim()) out.push({ field: "brand", message: "Enter the brand." });
  if (!i.modelNumber.trim()) out.push({ field: "model", message: "Enter the model number." });
  if (i.retailerId === OTHER_STORE && !(i.retailerName ?? "").trim()) {
    out.push({ field: "retailerName", message: "Type where you bought it, or choose a store." });
  }
  if (i.purchasedOn && i.purchasedOn > today) out.push({ field: "purchasedOn", message: "The date bought cannot be in the future." });
  if (i.installedOn && i.installedOn > today) {
    out.push({ field: "installedOn", message: "The date installed cannot be in the future." });
  } else if (i.installedOn && i.purchasedOn && i.installedOn < i.purchasedOn) {
    out.push({ field: "installedOn", message: "The date installed cannot be before the date bought." });
  }
  return out;
}

export function assetFromInput(i: AssetInput, nowMs: number, prev?: Asset): Asset {
  if (!i.brand.trim() || !i.modelNumber.trim()) throw new Error("Enter the brand and model number.");
  const problem = assetInputProblems(i, nowMs)[0];
  if (problem) throw new Error(problem.message);
  const other = i.retailerId === OTHER_STORE;
  const shop = other ? (i.retailerName ?? "").trim() : "";
  const freebies = (i.freebies ?? "").trim() || undefined;
  const base: Asset = prev ?? {
    id: newId("as", nowMs), householdId: HOUSEHOLD, categoryId: i.categoryId, brand: "", modelNumber: "", status: "active",
    warranties: [], documents: [], serviceRecords: [], reminders: [], createdAt: toSgtIso(nowMs),
  };
  const disposedOn = i.status === "active" ? undefined : (base.disposedOn ?? todaySgt(nowMs));
  return compact({
    ...base,
    nickname: i.nickname.trim() || undefined,
    brand: i.brand.trim(),
    modelNumber: i.modelNumber.trim(),
    categoryId: i.categoryId,
    room: i.room.trim() || undefined,
    serialNumber: i.serialNumber.trim() || undefined,
    retailerId: (!other && i.retailerId) || undefined,
    retailerName: shop || undefined,
    purchasedOn: i.purchasedOn || undefined,
    installedOn: i.installedOn || undefined,
    purchasePrice: i.purchasePrice,
    freebies,
    freebiesReceived: freebies ? Boolean(i.freebiesReceived) : undefined,
    status: i.status,
    disposedOn,
    notes: i.notes.trim() || undefined,
  });
}

export function withWarranty(
  a: Asset,
  w: { kind: "manufacturer" | "extended" | "retailer"; provider: string; startsOn: string; endsOn: string; coverage?: string; claimContact?: string },
  nowMs: number,
): Asset {
  if (!w.provider.trim() || !w.startsOn || !w.endsOn) throw new Error("Enter the warranty provider, start and end date.");
  if (w.endsOn < w.startsOn) throw new Error("The warranty cannot end before it starts.");
  return { ...a, warranties: [...a.warranties, compact({ ...w, provider: w.provider.trim(), id: newId("wa", nowMs), assetId: a.id })] };
}

export function withServiceRecord(
  a: Asset,
  r: { serviceType: Asset["serviceRecords"][number]["serviceType"]; performedOn: string; provider?: string; cost?: number; description: string },
  by: string,
  nowMs: number,
): Asset {
  if (!r.performedOn || !r.description.trim()) throw new Error("Add a date and a short description of the work.");
  return { ...a, serviceRecords: [...a.serviceRecords, compact({ ...r, description: r.description.trim(), id: newId("sv", nowMs), assetId: a.id, createdByMemberId: by })] };
}

export function withReminder(a: Asset, r: { title: string; dueOn: string; intervalMonths?: number; leadDays: number }, nowMs: number): Asset {
  if (!r.title.trim() || !r.dueOn) throw new Error("Give the reminder a title and a due date.");
  const reminder: Reminder = compact({ ...r, title: r.title.trim(), id: newId("rm", nowMs), householdId: HOUSEHOLD, assetId: a.id, kind: "maintenance" as const, active: true });
  return { ...a, reminders: [...a.reminders, reminder] };
}

/** Done today: a repeating reminder moves on by its interval, a one-off is switched off. */
export function completeReminder(a: Asset, id: string, today: string): Asset {
  return {
    ...a,
    reminders: a.reminders.map((r) =>
      r.id !== id ? r : r.intervalMonths ? { ...r, dueOn: addMonths(today, r.intervalMonths), lastCompletedOn: today } : { ...r, lastCompletedOn: today, active: false },
    ),
  };
}
