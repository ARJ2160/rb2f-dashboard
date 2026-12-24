import { MARKETPLACES as ids, MARKETPLACE_LABELS } from '@dash/shared';

export const BRAND_KEY = 'dash.gcsBrand';
export const MARKETPLACE_KEY = 'dash.gcsMarketplace';
export const MARKETPLACES = ids.map((id) => ({ id, label: MARKETPLACE_LABELS[id] }));
