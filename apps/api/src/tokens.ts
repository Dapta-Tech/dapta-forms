/** DI tokens. Explicit tokens keep injection working without decorator metadata. */
export const ENV = Symbol('ENV');
export const DB = Symbol('DB');
export const EMAIL = Symbol('EMAIL');
export const NOTIFIER = Symbol('NOTIFIER');
export const AUTH_PROVIDER = Symbol('AUTH_PROVIDER');
export const RATE_LIMITER = Symbol('RATE_LIMITER');
/** The per-API-key limiter (120 calls a minute), apart from the public per-IP one. */
export const API_KEY_RATE_LIMITER = Symbol('API_KEY_RATE_LIMITER');
export const ENTITLEMENTS = Symbol('ENTITLEMENTS');
export const PREMIUM_MODE = Symbol('PREMIUM_MODE');
/** `attributionPremiumMode(env)`: whether hiding the attribution needs the paid verdict. */
export const ATTRIBUTION_MODE = Symbol('ATTRIBUTION_MODE');
/** The attribution's referral unlock source (`ReferralUnlocks`). Unbound: always false. */
export const REFERRAL_UNLOCKS = Symbol('REFERRAL_UNLOCKS');
export const ONBOARDING_ENABLED = Symbol('ONBOARDING_ENABLED');
/** `referralOptions(env)`: the referral program's switch and link base, resolved once. */
export const REFERRAL_OPTIONS = Symbol('REFERRAL_OPTIONS');
export const WORKSPACE_PROJECTION = Symbol('WORKSPACE_PROJECTION');
export const STORAGE = Symbol('STORAGE');
export const CAPTCHA = Symbol('CAPTCHA');
/** The MCP OAuth adapter (`McpOAuth`), or null with MCP_OAUTH_PROVIDER unset. */
export const MCP_OAUTH = Symbol('MCP_OAUTH');
/** The internal tool routes' gateway (`DaptiToolGateway`): disabled unless DAPTI_SERVICE_KEY is set. */
export const DAPTI_TOOL_GATEWAY = Symbol('DAPTI_TOOL_GATEWAY');
