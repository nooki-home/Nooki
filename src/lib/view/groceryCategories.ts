// Grocery categories offered when the dataset carries none. The data contract keeps categories as reference
// data in code and src/core/reference has none yet; the ids match the sample dataset.

export const GROCERY_CATEGORIES: ReadonlyArray<{ id: string; name: string; domain: "grocery" | "household_supply" }> = [
  { id: "cat-dairy", name: "Dairy & eggs", domain: "grocery" },
  { id: "cat-produce", name: "Fruit & vegetables", domain: "grocery" },
  { id: "cat-meat", name: "Meat & seafood", domain: "grocery" },
  { id: "cat-bakery", name: "Bakery", domain: "grocery" },
  { id: "cat-pantry", name: "Pantry", domain: "grocery" },
  { id: "cat-beverages", name: "Beverages", domain: "grocery" },
  { id: "cat-household", name: "Household", domain: "household_supply" },
  { id: "cat-personal-care", name: "Personal care", domain: "household_supply" },
  { id: "cat-baby", name: "Baby", domain: "household_supply" },
];
