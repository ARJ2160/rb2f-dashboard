/** Stable IDs shared by upload validation, connectors and the dashboard. */
export const MARKETPLACE_LABELS = {
  amazon: 'Amazon',
  blinkit: 'Blinkit',
  swiggy_instamart: 'Swiggy Instamart',
  zepto: 'Zepto',
  flipkart: 'Flipkart',
  myntra: 'Myntra',
  nykaa: 'Nykaa',
  firstcry: 'FirstCry',
  meesho: 'Meesho',
} as const;

export type Marketplace = keyof typeof MARKETPLACE_LABELS;
export const MARKETPLACES = Object.keys(MARKETPLACE_LABELS) as Marketplace[];
