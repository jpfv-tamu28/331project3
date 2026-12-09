// Order-line helpers for the cashier and kiosk screens.
// All money is in cents; the server re-prices every order from the database, using the same math.
import { HOT, TAX_RATE, sizedPriceCents } from '../../../shared/orderRules.js';

/** Price of one drink with its add-ons, before quantity. */
export function unitCents(line) {
  return sizedPriceCents(line.item.priceCents, line.size)
    + line.toppings.reduce((sum, t) => sum + t.item.priceCents * t.count, 0);
}

export const lineCents = (line) => unitCents(line) * line.quantity;

export function addPlainItem(lines, item) {
  const i = lines.findIndex((l) => l.item.id === item.id);
  if (i >= 0) return lines.map((l, j) => (j === i ? { ...l, quantity: l.quantity + 1 } : l));
  return [...lines, { item, size: null, ice: null, sugar: null, quantity: 1, toppings: [] }];
}

/** "Ice: 50%, Sug: 100% + Tapioca Pearls (Boba) ×2, Lychee Jelly"; hot drinks say "Hot", slushes skip it. */
export function customizationSummary(line) {
  const toppings = line.toppings
    .map((t) => (t.count > 1 ? `${t.item.name} ×${t.count}` : t.item.name))
    .join(', ');
  const ice = line.ice === null ? '' : line.ice === HOT ? 'Hot, ' : `Ice: ${line.ice}, `;
  return `${ice}Sug: ${line.sugar}${toppings ? ` + ${toppings}` : ''}`;
}

export function orderTotals(lines, discountRate = 0) {
  const subtotal = lines.reduce((sum, line) => sum + lineCents(line), 0);
  const tax = Math.round(subtotal * TAX_RATE);
  const discount = Math.round(subtotal * discountRate);
  return { subtotal, tax, discount, total: Math.max(0, subtotal + tax - discount) };
}

/** Shape the server expects for POST /api/orders. */
export function toOrderRequest(lines) {
  return lines.map((line) => ({
    menuItemId: line.item.id,
    size: line.size,
    ice: line.ice,
    sugar: line.sugar,
    quantity: line.quantity,
    toppings: line.toppings.map((t) => ({ menuItemId: t.item.id, count: t.count })),
  }));
}
