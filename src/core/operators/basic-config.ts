/** Are the legacy shared console credentials configured? (Edge-safe: environment only.) */
export const basicConfigured = (): boolean => Boolean(process.env.OPS_BASIC_AUTH_USER && process.env.OPS_BASIC_AUTH_PASSWORD);
