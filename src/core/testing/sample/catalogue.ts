/**
 * Grocery / household catalogue (~40 products) plus the simulation parameters that drive
 * receipts and market prices. Barcodes are synthetic but structurally valid EAN-13
 * (correct check digit); stored as normalised GTIN-14 per Barcode.barcode.
 */
import type {
  Barcode,
  Category,
  EquivalenceGroup,
  IdentificationSource,
  PackUnit,
  Product,
  ProductDomain,
} from '../../domain/types.ts';
import { fnv, makeEan13, toGtin14 } from '../../domain/helpers.ts';
import { makePackSize } from '../../domain/units.ts';

export type CatKey =
  | 'dairy'
  | 'produce'
  | 'meat'
  | 'bakery'
  | 'pantry'
  | 'beverages'
  | 'household'
  | 'personal-care'
  | 'baby';

export const catId = (k: string): string => `cat-${k}`;

const CAT_ROWS: Array<[CatKey, string, ProductDomain, boolean, 'g' | 'ml' | 'unit']> = [
  ['dairy', 'Dairy & eggs', 'grocery', true, 'ml'],
  ['produce', 'Fruit & vegetables', 'grocery', true, 'g'],
  ['meat', 'Meat & seafood', 'grocery', true, 'g'],
  ['bakery', 'Bakery', 'grocery', true, 'g'],
  ['pantry', 'Pantry', 'grocery', false, 'g'],
  ['beverages', 'Beverages', 'grocery', false, 'ml'],
  ['household', 'Household', 'household_supply', false, 'unit'],
  ['personal-care', 'Personal care', 'household_supply', false, 'ml'],
  ['baby', 'Baby', 'household_supply', false, 'unit'],
];

export const groceryCategories: Category[] = CAT_ROWS.map(([slug, name, domain, perishable, defaultBaseUnit]) => ({
  id: catId(slug),
  slug,
  name,
  domain,
  perishable,
  defaultBaseUnit,
}));

export const applianceCategories: Category[] = [
  ['refrigerators', 'Refrigerators'],
  ['washers', 'Washing machines'],
  ['air-conditioners', 'Air conditioners'],
  ['vacuums', 'Vacuum cleaners'],
].map(([slug, name]) => ({
  id: catId(slug),
  slug,
  name,
  domain: 'appliance' as const,
  perishable: false,
  defaultBaseUnit: 'unit' as const,
}));

export const categories: Category[] = [...groceryCategories, ...applianceCategories];

export const EQ_MILK = 'eqg-fresh-milk-1l';
export const equivalenceGroups: EquivalenceGroup[] = [
  { id: EQ_MILK, name: 'Fresh milk, 1 L', categoryId: catId('dairy'), baseUnit: 'ml' },
];

/** Definition of a grocery product incl. household-behaviour parameters used by the simulation. */
export interface GroceryDef {
  key: string;
  brand?: string;
  name: string;
  variant?: string;
  cat: CatKey;
  pack: [number, PackUnit, number?];
  /** What the label calls a pack unit, e.g. "rolls" (default "pcs"). */
  labelUnit?: string;
  /** Shelf price (SGD per pack, or per kg for variable weight) at FairPrice on 2026-05-18. */
  price: number;
  /** Typical days between purchases. */
  intervalDays: number;
  /** Typical packs per purchase (kg for variable weight). */
  typicalQty: number;
  /** Fractional price drift over ~6 months (+0.1 = +10%). */
  drift: number;
  tracked?: boolean;
  variable?: boolean;
  /** Also bought online (RedMart). */
  bulky?: boolean;
  /** Retailers that do not list the product. */
  notAt?: string[];
  ident: [IdentificationSource, number];
  /** GS1 prefix (country) for the synthetic barcode. */
  gs1?: string;
  extraBarcode?: string;
  raw?: string;
  includeEquivalents?: boolean;
  eqGroup?: string;
}

const d = (x: GroceryDef): GroceryDef => x;
const OFF: [IdentificationSource, number] = ['barcode_off', 0.97];
const CACHE: [IdentificationSource, number] = ['barcode_cache', 0.95];
const MAN: [IdentificationSource, number] = ['manual', 1];

export const GROCERY_DEFS: GroceryDef[] = [
  // dairy & eggs
  d({ key: 'meiji-milk', brand: 'Meiji', name: 'Fresh Milk', cat: 'dairy', pack: [1, 'l'], price: 3.65, intervalDays: 7, typicalQty: 2, drift: 0.06, tracked: true, ident: OFF, gs1: '490', includeEquivalents: true, eqGroup: EQ_MILK, extraBarcode: 'Refreshed carton (2026)' }),
  d({ key: 'farmhouse-milk', brand: 'Farmhouse', name: 'Fresh Milk', cat: 'dairy', pack: [1, 'l'], price: 3.45, intervalDays: 30, typicalQty: 1, drift: 0.05, tracked: true, ident: OFF, eqGroup: EQ_MILK, notAt: ['redmart'] }),
  d({ key: 'pasture-butter', brand: 'Pasture', name: 'Unsalted Butter', cat: 'dairy', pack: [250, 'g'], price: 5.8, intervalDays: 42, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '888' }),
  d({ key: 'kraft-cheese', brand: 'Kraft', name: 'Singles Cheese Slices', cat: 'dairy', pack: [200, 'g'], price: 4.6, intervalDays: 28, typicalQty: 1, drift: 0.01, ident: CACHE }),
  d({ key: 'marigold-yoghurt', brand: 'Marigold', name: 'Plain Yoghurt', cat: 'dairy', pack: [100, 'g', 4], price: 3.2, intervalDays: 9, typicalQty: 1, drift: 0.02, tracked: true, ident: OFF, notAt: ['redmart'] }),
  d({ key: 'eggs', brand: 'Seng Choon', name: 'Fresh Eggs', cat: 'dairy', pack: [10, 'unit'], labelUnit: 'eggs', price: 3.05, intervalDays: 9, typicalQty: 1, drift: 0.14, tracked: true, ident: OFF }),
  // produce
  d({ key: 'banana', name: 'Cavendish Bananas', cat: 'produce', pack: [600, 'g'], price: 2.4, intervalDays: 6, typicalQty: 1, drift: 0, ident: MAN, notAt: ['redmart'] }),
  d({ key: 'broccoli', name: 'Broccoli', cat: 'produce', pack: [300, 'g'], price: 2.5, intervalDays: 10, typicalQty: 1, drift: 0.02, ident: MAN, notAt: ['redmart'] }),
  d({ key: 'cherry-tomato', name: 'Cherry Tomatoes', cat: 'produce', pack: [250, 'g'], price: 3.5, intervalDays: 11, typicalQty: 1, drift: 0, ident: CACHE }),
  d({ key: 'fuji-apples', name: 'Fuji Apples', cat: 'produce', pack: [4, 'unit'], labelUnit: 'apples', price: 4.5, intervalDays: 8, typicalQty: 1, drift: 0.02, tracked: true, ident: CACHE }),
  d({ key: 'baby-spinach', name: 'Baby Spinach', cat: 'produce', pack: [120, 'g'], price: 2.9, intervalDays: 12, typicalQty: 1, drift: 0.01, ident: CACHE }),
  d({ key: 'potatoes', name: 'Potatoes', cat: 'produce', pack: [1, 'kg'], price: 2.6, intervalDays: 17, typicalQty: 1, drift: 0.02, ident: CACHE }),
  // meat & seafood
  d({ key: 'chicken-breast', name: 'Chicken Breast Fillet', variant: 'per kg', cat: 'meat', pack: [1, 'kg'], price: 9.8, intervalDays: 11, typicalQty: 0.55, drift: 0.04, tracked: true, variable: true, ident: MAN, notAt: ['giant'], raw: 'CHICKEN BREAST FILLET' }),
  d({ key: 'pork-mince', name: 'Pork Mince', variant: 'per kg', cat: 'meat', pack: [1, 'kg'], price: 11.5, intervalDays: 23, typicalQty: 0.45, drift: 0.03, variable: true, ident: MAN, notAt: ['redmart'] }),
  d({ key: 'salmon', brand: 'Norwegian', name: 'Salmon Fillet', cat: 'meat', pack: [120, 'g', 2], price: 10.9, intervalDays: 15, typicalQty: 1, drift: 0.03, ident: CACHE }),
  // bakery
  d({ key: 'gardenia-original', brand: 'Gardenia', name: 'Original Classic White Bread', cat: 'bakery', pack: [400, 'g'], price: 2.85, intervalDays: 5, typicalQty: 1, drift: 0.03, tracked: true, ident: OFF, gs1: '888', notAt: ['redmart'] }),
  d({ key: 'gardenia-wholemeal', brand: 'Gardenia', name: 'Wholemeal Bread', cat: 'bakery', pack: [400, 'g'], price: 3.1, intervalDays: 14, typicalQty: 1, drift: 0.03, ident: OFF, gs1: '888', notAt: ['redmart'] }),
  // pantry
  d({ key: 'rice-umbrella', brand: 'Royal Umbrella', name: 'Thai Hom Mali Rice', cat: 'pantry', pack: [5, 'kg'], price: 14.9, intervalDays: 36, typicalQty: 1, drift: 0.03, tracked: true, bulky: true, ident: OFF, gs1: '885' }),
  d({ key: 'canola-oil', brand: 'Knife', name: 'Canola Oil', cat: 'pantry', pack: [2, 'l'], price: 8.9, intervalDays: 58, typicalQty: 1, drift: 0.02, tracked: true, bulky: true, ident: OFF, notAt: ['giant'] }),
  d({ key: 'indomie', brand: 'Indomie', name: 'Mi Goreng', cat: 'pantry', pack: [85, 'g', 5], price: 3.3, intervalDays: 21, typicalQty: 2, drift: 0.04, tracked: true, ident: OFF, gs1: '899' }),
  d({ key: 'spaghetti', brand: 'Barilla', name: 'Spaghetti No.5', cat: 'pantry', pack: [500, 'g'], price: 3.4, intervalDays: 33, typicalQty: 1, drift: 0.01, ident: OFF, gs1: '807' }),
  d({ key: 'baked-beans', brand: 'Heinz', name: 'Baked Beans', cat: 'pantry', pack: [415, 'g'], price: 2.2, intervalDays: 44, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '505' }),
  d({ key: 'oyster-sauce', brand: 'Lee Kum Kee', name: 'Premium Oyster Sauce', cat: 'pantry', pack: [510, 'g'], price: 4.5, intervalDays: 85, typicalQty: 1, drift: 0.01, ident: CACHE, gs1: '078' }),
  d({ key: 'soy-sauce', brand: 'Kikkoman', name: 'Soy Sauce', cat: 'pantry', pack: [1, 'l'], price: 5.9, intervalDays: 70, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '490' }),
  d({ key: 'oats', brand: 'Quaker', name: 'Instant Oats', cat: 'pantry', pack: [800, 'g'], price: 6.3, intervalDays: 34, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '888' }),
  // beverages
  d({ key: 'nescafe-gold', brand: 'Nescafe', name: 'Gold Instant Coffee', cat: 'beverages', pack: [100, 'g'], price: 12.95, intervalDays: 52, typicalQty: 1, drift: -0.03, tracked: true, ident: OFF, gs1: '888' }),
  d({ key: 'twinings', brand: 'Twinings', name: 'English Breakfast Tea', cat: 'beverages', pack: [50, 'unit'], labelUnit: 'tea bags', price: 7.5, intervalDays: 68, typicalQty: 1, drift: 0.01, ident: CACHE, gs1: '502' }),
  d({ key: 'cola', brand: 'Coca-Cola', name: 'Original Taste', cat: 'beverages', pack: [330, 'ml', 12], labelUnit: 'ml cans', price: 8.95, intervalDays: 23, typicalQty: 1, drift: 0.02, tracked: true, bulky: true, ident: OFF, gs1: '888' }),
  d({ key: 'pokka-tea', brand: 'Pokka', name: 'Jasmine Green Tea', cat: 'beverages', pack: [1.5, 'l'], price: 2.45, intervalDays: 13, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '888' }),
  d({ key: 'spritzer', brand: 'Spritzer', name: 'Mineral Water', cat: 'beverages', pack: [1.5, 'l', 6], price: 4.8, intervalDays: 13, typicalQty: 1, drift: 0.02, tracked: true, bulky: true, ident: OFF, gs1: '955' }),
  // household
  d({ key: 'breeze', brand: 'Breeze', name: 'Power Clean Liquid Detergent', cat: 'household', pack: [2.7, 'kg'], price: 17.9, intervalDays: 49, typicalQty: 1, drift: 0.01, tracked: true, bulky: true, ident: OFF, gs1: '888' }),
  d({ key: 'sunlight', brand: 'Sunlight', name: 'Dishwashing Liquid Lemon', cat: 'household', pack: [900, 'ml'], price: 3.9, intervalDays: 44, typicalQty: 1, drift: 0.01, ident: CACHE, gs1: '888' }),
  d({ key: 'kleenex', brand: 'Kleenex', name: 'Ultra Soft Facial Tissue', cat: 'household', pack: [5, 'unit'], labelUnit: 'boxes', price: 6.5, intervalDays: 27, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '888' }),
  d({ key: 'scott-rolls', brand: 'Scott', name: 'Toilet Tissue', cat: 'household', pack: [16, 'unit'], labelUnit: 'rolls', price: 11.9, intervalDays: 34, typicalQty: 1, drift: 0.02, tracked: true, bulky: true, ident: OFF, gs1: '888' }),
  // personal care
  d({ key: 'colgate', brand: 'Colgate', name: 'Total Toothpaste', cat: 'personal-care', pack: [150, 'g'], price: 4.8, intervalDays: 62, typicalQty: 1, drift: 0.01, ident: OFF, gs1: '888' }),
  d({ key: 'dove-wash', brand: 'Dove', name: 'Body Wash', cat: 'personal-care', pack: [1, 'l'], price: 11.9, intervalDays: 74, typicalQty: 1, drift: 0.01, ident: CACHE, gs1: '888' }),
  d({ key: 'pantene', brand: 'Pantene', name: 'Shampoo', cat: 'personal-care', pack: [680, 'ml'], price: 12.5, intervalDays: 88, typicalQty: 1, drift: 0.01, ident: OFF, gs1: '888' }),
  d({ key: 'dettol-hand', brand: 'Dettol', name: 'Hand Soap Refill', cat: 'personal-care', pack: [450, 'ml'], price: 4.2, intervalDays: 41, typicalQty: 1, drift: 0.01, ident: OFF, gs1: '888' }),
  // baby
  d({ key: 'pampers', brand: 'Pampers', name: 'Active Baby Pants L', cat: 'baby', pack: [44, 'unit'], labelUnit: 'pants', price: 29.9, intervalDays: 19, typicalQty: 1, drift: 0.03, tracked: true, bulky: true, ident: OFF, gs1: '888', notAt: ['sheng-siong'] }),
  d({ key: 'huggies-wipes', brand: 'Huggies', name: 'Baby Wipes', cat: 'baby', pack: [80, 'unit', 3], labelUnit: 'wipes', price: 7.5, intervalDays: 26, typicalQty: 1, drift: 0.02, ident: OFF, gs1: '888' }),
];

export const productId = (key: string): string => `prod-${key}`;
export const defByKey = (key: string): GroceryDef => {
  const found = GROCERY_DEFS.find((x) => x.key === key);
  if (!found) throw new Error(`unknown grocery key ${key}`);
  return found;
};
export const defByProductId = (id: string): GroceryDef => defByKey(id.replace(/^prod-/, ''));
export const displayName = (def: GroceryDef): string =>
  [def.brand, def.name, def.variant ? `(${def.variant})` : undefined].filter(Boolean).join(' ');

function buildBarcodes(def: GroceryDef, pid: string): Barcode[] {
  if (def.variable) return []; // loose / variable-weight items carry store PLUs, not EANs
  const body = `${def.gs1 ?? '888'}${String(fnv(`ean|${def.key}`) % 1_000_000_000).padStart(9, '0')}`.slice(0, 12);
  const mk = (b12: string, note: string | undefined, source: IdentificationSource, confidence: number): Barcode => ({
    barcode: toGtin14(makeEan13(b12)),
    productId: pid,
    symbology: 'ean13',
    packagingNote: note,
    source,
    confidence,
    verifiedAt: '2026-05-21T10:00:00+08:00',
  });
  const out = [mk(body, undefined, def.ident[0], def.ident[1])];
  if (def.extraBarcode) {
    const b2 = `${def.gs1 ?? '888'}${String((fnv(`ean2|${def.key}`) % 1_000_000_000) + 0).padStart(9, '0')}`.slice(0, 12);
    out.push(mk(b2, def.extraBarcode, 'barcode_cache', 0.9));
  }
  return out;
}

export function buildProduct(def: GroceryDef, index: number): Product {
  const pid = productId(def.key);
  const cat = groceryCategories.find((c) => c.slug === def.cat);
  if (!cat) throw new Error(def.cat);
  return {
    id: pid,
    domain: cat.domain,
    categoryId: cat.id,
    brand: def.brand,
    name: def.name,
    variantLabel: def.variant,
    packSize: makePackSize(def.pack[0], def.pack[1], def.pack[2] ?? 1, def.labelUnit),
    isVariableWeight: !!def.variable,
    equivalenceGroupId: def.eqGroup,
    barcodes: buildBarcodes(def, pid),
    identSource: def.ident[0],
    identConfidence: def.ident[1],
    createdAt: `2026-05-${String(20 + (index % 8)).padStart(2, '0')}T19:${String(10 + index).padStart(2, '0')}:00+08:00`,
  };
}

export const products: Product[] = GROCERY_DEFS.map(buildProduct);
