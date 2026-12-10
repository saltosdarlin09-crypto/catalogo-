/* Producto nuevo: visible durante 30 días desde su ingreso real al catálogo o reabastecimiento.
 * Formatos admitidos: ISO, Date, Firestore Timestamp serializado/objeto.
 * No inventar fecha para productos antiguos que no tengan registro. */
(function (root) {
  'use strict';
  const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;
  function parseProductDate(value) {
    if (!value) return 0;
    let timestamp = NaN;
    if (typeof value === 'number') timestamp = value > 1e11 ? value : value * 1000;
    else if (value instanceof Date) timestamp = value.getTime();
    else if (typeof value === 'string') timestamp = Date.parse(value);
    else if (typeof value.toDate === 'function') timestamp = value.toDate().getTime();
    else if (typeof value.seconds === 'number') timestamp = value.seconds * 1000;
    else if (typeof value._seconds === 'number') timestamp = value._seconds * 1000;
    return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  }
  function productNewnessDate(product) {
    const dates = [product?.createdAt, product?.newAt, product?.lastRestockedAt].map(parseProductDate);
    return Math.max(0, ...dates);
  }
  function isProductNew(product, now = Date.now()) {
    const date = productNewnessDate(product);
    return date > 0 && date <= now && now - date < DAYS_30_MS;
  }
  root.productNewnessDate = productNewnessDate;
  root.isProductNew = isProductNew;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseProductDate, productNewnessDate, isProductNew, DAYS_30_MS };
  }
})(typeof window !== 'undefined' ? window : globalThis);
