import { parseQuery } from './query';

const parse = (value: string) => parseQuery(new URLSearchParams(value));

const expectRejected = (value: string, code: string, status = 400) => {
  try {
    parse(value);
  } catch (error) {
    expect(error).toMatchObject({ code, status });
    return;
  }
  throw new Error(`Se esperaba el rechazo de "${value}" con ${code}`);
};

describe('A03 — validación de entradas del catálogo', () => {
  it('rechaza SQL/XSS en categoría y marca antes de llamar a G6', () => {
    expectRejected("categoryIds=' OR 1=1--", 'INVALID_FILTER');
    expectRejected('brandIds=<img src=x onerror=alert(1)>', 'INVALID_FILTER');
    expectRejected('categoryIds=a,b', 'INVALID_FILTER');
    expectRejected(`brandIds=${'a'.repeat(121)}`, 'INVALID_FILTER');
  });

  it('rechaza inyección en sort, paginación y precios', () => {
    expectRejected("sort=PRICE_ASC' OR '1'='1", 'INVALID_SORT');
    expectRejected('page=1 OR 1=1', 'INVALID_PAGE');
    expectRejected('pageSize=24;DROP TABLE products', 'INVALID_PAGE');
    expectRejected('page=-1', 'INVALID_PAGE');
    expectRejected('minPrice=1 OR 1=1', 'INVALID_PRICE_RANGE');
    expectRejected('maxPrice=1;DROP', 'INVALID_PRICE_RANGE');
  });

  it('rechaza parámetros desconocidos o duplicados', () => {
    expectRejected('admin=true', 'INVALID_PARAMETERS');
    expectRejected('q=polo&q=running', 'INVALID_PARAMETERS');
    expectRejected('categoryIds=a&categoryIds=b', 'INVALID_PARAMETERS');
  });

  it('aplica los límites de longitud y normaliza espacios de q', () => {
    expectRejected('q=a', 'INVALID_SEARCH_QUERY');
    expectRejected(`q=${'a'.repeat(121)}`, 'INVALID_SEARCH_QUERY');
    expect(parse('q=%20%20polo%20%20%20running%20%20').q).toBe('polo running');
  });

  it('conserva SQL/XSS como texto literal y no lo interpreta', () => {
    const sql = "' OR 1=1--";
    const xss = '<img src=x onerror=alert(1)>';

    expect(parse(`q=${encodeURIComponent(sql)}`).q).toBe(sql);
    expect(parse(`q=${encodeURIComponent(xss)}`).q).toBe(xss);
    expect(parse('categoryIds=running').categoryId).toBe('running');
  });
});
