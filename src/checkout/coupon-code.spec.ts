import { isValidCouponCode } from './coupon-code';

describe('A03 — formato público del cupón', () => {
  it('acepta los códigos del contrato', () => {
    for (const code of ['ENTRENA5', 'save20', 'ADI-ENT22_AZU', 'ABC', 'A'.repeat(30)]) {
      expect(isValidCouponCode(code)).toBe(true);
    }
  });

  it('rechaza SQL, XSS, espacios y longitudes fuera de 3..30', () => {
    for (const code of [
      'ab',
      "' OR 1=1--",
      'DROP TABLE users',
      'ENTRENA 5',
      'ENTRENA5;DROP',
      '<script>alert(1)</script>',
      'A'.repeat(31),
      '🔥🔥🔥',
    ]) {
      expect(isValidCouponCode(code)).toBe(false);
    }
  });
});
