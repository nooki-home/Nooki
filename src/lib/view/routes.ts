// Detail pages are static and read the id from the query string (the export cannot list the household's ids).
const q = (id: string) => `?id=${encodeURIComponent(id)}`;

export const productHref = (id: string) => `/groceries/product/${q(id)}`;
export const receiptHref = (id: string) => `/capture/review/${q(id)}`;
export const applianceHref = (id: string) => `/appliances/item/${q(id)}`;
export const assetHref = (id: string) => `/appliances/assets/item/${q(id)}`;
