/**
 * Formato público del cupón aceptado por el BFF. Se valida aquí, antes de
 * llamar a G6, para rechazar SQL/XSS o longitudes fuera del contrato.
 */
export const COUPON_CODE_PATTERN = /^[A-Za-z0-9_-]{3,30}$/;

export function isValidCouponCode(value: string): boolean {
  return COUPON_CODE_PATTERN.test(value);
}
