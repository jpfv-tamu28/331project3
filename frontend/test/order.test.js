import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { customizationSummary, lineCents, orderTotals, toOrderRequest, unitCents } from '../src/cashier/order.js';

const pearls = { id: 20, name: 'Tapioca Pearls', priceCents: 50 };
const jelly = { id: 21, name: 'Lychee Jelly', priceCents: 75 };
const line = (overrides = {}) => ({
  item: { id: 1, name: 'Classic Milk Tea', priceCents: 500 },
  size: 'M', ice: '50%', sugar: '100%', quantity: 1, toppings: [], ...overrides,
});

describe('unitCents / lineCents', () => {
  it('prices sizes off the medium price', () => {
    assert.equal(unitCents(line({ size: 'S' })), 450);
    assert.equal(unitCents(line({ size: 'M' })), 500);
    assert.equal(unitCents(line({ size: 'L' })), 575);
  });

  it('adds each topping times its count, then multiplies by quantity', () => {
    const l = line({ size: 'L', quantity: 3, toppings: [{ item: pearls, count: 2 }, { item: jelly, count: 1 }] });
    assert.equal(unitCents(l), 575 + 100 + 75);
    assert.equal(lineCents(l), 750 * 3);
  });
});

describe('orderTotals', () => {
  it('is all zeros for an empty order', () => {
    assert.deepEqual(orderTotals([]), { subtotal: 0, tax: 0, discount: 0, total: 0 });
  });

  it('adds 8.25% tax rounded to the cent', () => {
    // 1150 * 0.0825 = 94.875 -> 95
    assert.deepEqual(orderTotals([line(), line({ size: 'L', toppings: [{ item: jelly, count: 1 }] })]),
      { subtotal: 1150, tax: 95, discount: 0, total: 1245 });
  });

  it('charges tax on the full subtotal, like the server, then subtracts the discount', () => {
    assert.deepEqual(orderTotals([line({ quantity: 2 })], 0.1), { subtotal: 1000, tax: 83, discount: 100, total: 983 });
  });

  it('never goes below zero', () => {
    assert.equal(orderTotals([line()], 2).total, 0);
  });
});

describe('customizationSummary', () => {
  it('lists ice and sugar, then toppings with counts over one', () => {
    assert.equal(customizationSummary(line()), 'Ice: 50%, Sug: 100%');
    assert.equal(
      customizationSummary(line({ toppings: [{ item: pearls, count: 2 }, { item: jelly, count: 1 }] })),
      'Ice: 50%, Sug: 100% + Tapioca Pearls ×2, Lychee Jelly',
    );
  });

  it('leaves out ice for slushes', () => {
    assert.equal(customizationSummary(line({ ice: null })), 'Sug: 100%');
  });

  it('says Hot instead of an ice level for hot drinks', () => {
    assert.equal(customizationSummary(line({ ice: 'Hot' })), 'Hot, Sug: 100%');
  });
});

describe('toOrderRequest', () => {
  it('sends ids instead of whole menu items', () => {
    assert.deepEqual(toOrderRequest([line({ quantity: 2, toppings: [{ item: pearls, count: 1 }] })]), [
      { menuItemId: 1, size: 'M', ice: '50%', sugar: '100%', quantity: 2, toppings: [{ menuItemId: 20, count: 1 }] },
    ]);
  });
});
