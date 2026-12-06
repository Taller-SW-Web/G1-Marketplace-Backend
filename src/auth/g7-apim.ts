export const G7_APIM_SUBSCRIPTION_KEY_HEADER = 'Ocp-Apim-Subscription-Key';

const G7_API_BASE_PATHS = new Set(['/api/v1', '/seguridad/v1']);
const G7_TOKEN_PATHS = new Set(['/api/v1/auth/token', '/seguridad/v1/auth/token']);

export function isValidG7ApimSubscriptionKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value);
}

export function g7ApimSubscriptionHeaders(value: unknown): Record<string, string> {
  if (!isValidG7ApimSubscriptionKey(value)) throw new Error('G7_APIM_SUBSCRIPTION_KEY is required');
  return { [G7_APIM_SUBSCRIPTION_KEY_HEADER]: value };
}

export function isG7ApiBasePath(pathname: string): boolean {
  return G7_API_BASE_PATHS.has(pathname.replace(/\/$/u, ''));
}

export function isG7TokenPath(pathname: string): boolean {
  return G7_TOKEN_PATHS.has(pathname);
}
