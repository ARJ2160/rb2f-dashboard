export const GCS_PROFILE_PREFIX = 'gcs_';
export const profileIdForBrand = (brand: string) => `${GCS_PROFILE_PREFIX}${brand}`;

export const isGcsProfile = (profileId: string) => profileId.startsWith(GCS_PROFILE_PREFIX);
