import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { HttpError } from '../src/http.js';
import {
  createOrderRoutes,
  deductOrderInventory,
  discountAmount,
  discountLabel,
  lookupDiscount,
  parseLines,
  parseOrderInput,
  priceOrder,
  redeemDiscount,
} from '../src/routes/orders.js';
import { MAX_QUANTITY, MAX_TOPPING_COUNT, sizedPriceCents } from '../../shared/orderRules.js';

const SAMPLE_MENU = [
  { id: 1, name: 'Classic Milk Tea', itemType: 'drink', priceCents: 525 },
  { id: 2, name: 'Taro Milk Tea', itemType: 'drink', priceCents: 575 },
  { id: 10, name: 'Tapioca Pearls (Boba)', itemType: 'topping', priceCents: 75 },
  { id: 11, name: 'Lychee Jelly', itemType: 'topping', priceCents: 80 },
];

const VET_DISCOUNT = {
  id: 7,
  code: 'ILOVEMYVETS',
  description: 'Veteran discount: 10% off this order.',
  type: 'PERCENT',
  value: 10,
  minOrderCents: 0,
};

const validLine = (overrides = {}) => ({
  menuItemId: 1,
  size: 'M',
  ice: '50%',
  sugar: '100%',
  quantity: 1,
  toppings: [],
  ...overrides,
});

function expectHttpError(fn, status, messagePattern) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof HttpError, `Expected HttpError, got ${err}`);
    assert.equal(err.status, status);
    if (messagePattern) assert.match(err.message, messagePattern);
    return true;
  });
}

async function expectAsyncHttpError(fn, status, messagePattern) {
  await assert.rejects(fn, (err) => {
    assert.ok(err instanceof HttpError, `Expected HttpError, got ${err}`);
    assert.equal(err.status, status);
    if (messagePattern) assert.match(err.message, messagePattern);
    return true;
  });
}

describe('discounts helpers', () => {
  it('lookupDiscount normalizes code before querying and skips blank input', async () => {
    const seenParams = [];
    const fakeDb = {
      async query(_sql, params) {
        seenParams.push(params);
        return { rows: params[0] === 'ILOVEMYVETS' ? [VET_DISCOUNT] : [] };
      },
    };

    assert.equal(await lookupDiscount(fakeDb, undefined), null);
    assert.equal(await lookupDiscount(fakeDb, ''), null);
    assert.equal(await lookupDiscount(fakeDb, '   '), null);
    assert.equal(await lookupDiscount(fakeDb, 123), null);
    assert.equal(seenParams.length, 0);

    const found = await lookupDiscount(fakeDb, '  ilovemyvets ');
    assert.deepEqual(found, VET_DISCOUNT);
    assert.deepEqual(seenParams, [['ILOVEMYVETS']]);
    assert.equal(await lookupDiscount(fakeDb, 'BOGUS50'), null);
  });

  it('discountAmount handles PERCENT and FIXED discounts and caps at subtotal', () => {
    assert.equal(discountAmount(null, 1000), 0);
    assert.equal(discountAmount({ type: 'PERCENT', value: 10 }, 2135), 214);
    assert.equal(discountAmount({ type: 'FIXED', value: 300 }, 1000), 300);
    assert.equal(discountAmount({ type: 'FIXED', value: 2500 }, 1000), 1000);
  });

  it('discountLabel prefers explicit description and falls back to type summary', () => {
    assert.equal(discountLabel(VET_DISCOUNT), 'Veteran discount: 10% off this order.');
    assert.equal(discountLabel({ description: null, type: 'PERCENT', value: 15 }), '15% off this order.');
    assert.equal(discountLabel({ description: null, type: 'FIXED', value: 250 }), '$2.50 off this order.');
  });

  it('redeemDiscount enforces validity, minimum order, and usage limits', async () => {
    let updateRowCount = 1;
    const fakeClient = {
      async query(sql, params) {
        if (sql.includes('FROM discount_codes')) {
          return {
            rows: params[0] === 'MIN10'
              ? [{ ...VET_DISCOUNT, code: 'MIN10', minOrderCents: 1000 }]
              : [],
          };
        }
        if (sql.startsWith('UPDATE discount_codes')) {
          return { rowCount: updateRowCount };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    await expectAsyncHttpError(() => redeemDiscount(fakeClient, 'NOPE', 1500), 400, /not a valid discount code/);
    await expectAsyncHttpError(() => redeemDiscount(fakeClient, 'MIN10', 800), 400, /at least \$10\.00/);

    const redeemed = await redeemDiscount(fakeClient, 'min10', 1200);
    assert.equal(redeemed.code, 'MIN10');

    updateRowCount = 0;
    await expectAsyncHttpError(() => redeemDiscount(fakeClient, 'MIN10', 1200), 409, /reached its usage limit/);
  });
});

describe('parseLines', () => {
  it('accepts valid drink customizations and add-ons up to limits', () => {
    const parsed = parseLines([
      validLine({
        menuItemId: '2',
        size: 'L',
        ice: '0%',
        sugar: '150%',
        quantity: MAX_QUANTITY,
        toppings: [{ menuItemId: '10', count: MAX_TOPPING_COUNT }],
      }),
    ]);

    assert.deepEqual(parsed, [
      {
        menuItemId: 2,
        size: 'L',
        ice: '0%',
        sugar: '150%',
        quantity: MAX_QUANTITY,
        toppings: [{ menuItemId: 10, count: MAX_TOPPING_COUNT }],
      },
    ]);
  });

  it('defaults omitted toppings to an empty list', () => {
    const { toppings, ...withoutToppings } = validLine();
    assert.equal(toppings.length, 0);
    const [parsed] = parseLines([withoutToppings]);
    assert.deepEqual(parsed.toppings, []);
  });

  it('rejects empty or non-array items', () => {
    expectHttpError(() => parseLines(undefined), 400, /at least one drink/i);
    expectHttpError(() => parseLines([]), 400, /at least one drink/i);
    expectHttpError(() => parseLines('not-an-array'), 400, /at least one drink/i);
  });

  it('rejects invalid menuItemId values', () => {
    expectHttpError(() => parseLines([validLine({ menuItemId: 0 })]), 400, /Menu item must be a positive integer/);
    expectHttpError(() => parseLines([validLine({ menuItemId: -3 })]), 400, /Menu item must be a positive integer/);
    expectHttpError(() => parseLines([validLine({ menuItemId: 1.5 })]), 400, /Menu item must be a positive integer/);
    expectHttpError(() => parseLines([validLine({ menuItemId: 'abc' })]), 400, /Menu item must be a positive integer/);
  });

  it('enforces quantity bounds and integer check', () => {
    expectHttpError(() => parseLines([validLine({ quantity: 0 })]), 400, /Quantity must be between 1 and 99/);
    expectHttpError(() => parseLines([validLine({ quantity: -1 })]), 400, /Quantity must be between 1 and 99/);
    expectHttpError(
      () => parseLines([validLine({ quantity: MAX_QUANTITY + 1 })]),
      400,
      /Quantity must be between 1 and 99/,
    );
    expectHttpError(() => parseLines([validLine({ quantity: 2.5 })]), 400, /Quantity must be between 1 and 99/);
  });

  it('validates size, ice, and sugar options', () => {
    expectHttpError(() => parseLines([validLine({ size: 'XL' })]), 400, /Size must be S, M or L/);
    expectHttpError(() => parseLines([validLine({ size: 'm' })]), 400, /Size must be S, M or L/);
    // Levels go in 25% steps; 125% and 150% are only offered for sugar, not ice.
    expectHttpError(() => parseLines([validLine({ ice: '125%' })]), 400, /Invalid ice level/);
    expectHttpError(() => parseLines([validLine({ ice: '150%' })]), 400, /Invalid ice level/);
    expectHttpError(() => parseLines([validLine({ ice: undefined })]), 400, /Invalid ice level/);
    assert.equal(parseLines([validLine({ ice: null })])[0].ice, null); // slushes have no ice choice
    assert.equal(parseLines([validLine({ ice: 'Hot' })])[0].ice, 'Hot');
    expectHttpError(() => parseLines([validLine({ ice: '30%' })]), 400, /Invalid ice level/);
    expectHttpError(() => parseLines([validLine({ sugar: '175%' })]), 400, /Invalid sugar level/);
    expectHttpError(() => parseLines([validLine({ sugar: '200%' })]), 400, /Invalid sugar level/);
    expectHttpError(() => parseLines([validLine({ sugar: '60%' })]), 400, /Invalid sugar level/);
  });

  it('accepts every 25% step for ice (0–100%) and sugar (0–150%)', () => {
    for (const ice of ['0%', '25%', '50%', '75%', '100%']) {
      assert.equal(parseLines([validLine({ ice })])[0].ice, ice);
    }
    for (const sugar of ['0%', '25%', '50%', '75%', '100%', '125%', '150%']) {
      assert.equal(parseLines([validLine({ sugar })])[0].sugar, sugar);
    }
  });

  it('validates add-on IDs and counts', () => {
    expectHttpError(
      () => parseLines([validLine({ toppings: [{ menuItemId: 0, count: 1 }] })]),
      400,
      /Add-on must be a positive integer/,
    );
    expectHttpError(
      () => parseLines([validLine({ toppings: [{ menuItemId: 10, count: 0 }] })]),
      400,
      /1 to 5 times/,
    );
    expectHttpError(
      () => parseLines([validLine({ toppings: [{ menuItemId: 10, count: MAX_TOPPING_COUNT + 1 }] })]),
      400,
      /1 to 5 times/,
    );
    expectHttpError(
      () => parseLines([validLine({ toppings: [{ menuItemId: 10, count: 1.2 }] })]),
      400,
      /1 to 5 times/,
    );
  });
});

describe('parseOrderInput', () => {
  it('allows unassigned employeeId and defaults paymentMethod to card', () => {
    const parsed = parseOrderInput({ items: [validLine()] });
    assert.equal(parsed.employeeId, null);
    assert.equal(parsed.paymentKey, 'card');
    assert.equal(parsed.paymentMethod, 'Card');
    assert.equal(parsed.discountCode, null);
  });

  it('normalizes payment methods and validates employeeId', () => {
    const parsed = parseOrderInput({
      employeeId: '3',
      paymentMethod: 'GIFTCARD',
      discountCode: 'ilovemyvets',
      items: [validLine()],
    });
    assert.equal(parsed.employeeId, 3);
    assert.equal(parsed.paymentKey, 'giftcard');
    assert.equal(parsed.paymentMethod, 'Gift Card');
    assert.equal(parsed.discountCode, 'ilovemyvets');

    expectHttpError(
      () => parseOrderInput({ employeeId: 0, items: [validLine()] }),
      400,
      /Employee must be a positive integer/,
    );
    expectHttpError(
      () => parseOrderInput({ paymentMethod: 'venmo', items: [validLine()] }),
      400,
      /Payment method must be one of/,
    );
  });
});

describe('priceOrder', () => {
  it('rejects a hot slush but allows a hot milk tea', () => {
    const menu = [...SAMPLE_MENU, { id: 3, name: 'Strawberry Slush', category: 'Slush', itemType: 'drink', priceCents: 600 }];
    expectHttpError(() => priceOrder(parseLines([validLine({ menuItemId: 3, ice: 'Hot' })]), menu), 400, /can't be served hot/);
    assert.equal(priceOrder(parseLines([validLine({ menuItemId: 1, ice: 'Hot' })]), menu).subtotalCents, 525);
  });

  it('prices a single drink with 8.25% rounded tax and no discount', () => {
    const lines = parseLines([validLine({ menuItemId: 1, quantity: 1 })]);
    const result = priceOrder(lines, SAMPLE_MENU);

    // 525 * 0.0825 = 43.3125 -> 43 cents
    assert.equal(result.subtotalCents, 525);
    assert.equal(result.taxCents, 43);
    assert.equal(result.discountCents, 0);
    assert.equal(result.totalCents, 568);
  });

  it('prices multiple drinks, add-on multiples, quantities, and percentage discount', () => {
    const lines = parseLines([
      // (575 + 75*2 + 80*1) * 2 = 805 * 2 = 1610
      validLine({
        menuItemId: 2,
        quantity: 2,
        toppings: [
          { menuItemId: 10, count: 2 },
          { menuItemId: 11, count: 1 },
        ],
      }),
      // 525 * 1 = 525
      validLine({ menuItemId: 1, quantity: 1 }),
    ]);

    const result = priceOrder(lines, SAMPLE_MENU, VET_DISCOUNT);

    // subtotal = 2135; tax = round(2135 * 0.0825 = 176.1375) = 176; discount = round(213.5) = 214
    assert.equal(result.subtotalCents, 2135);
    assert.equal(result.taxCents, 176);
    assert.equal(result.discountCents, 214);
    assert.equal(result.totalCents, 2097);
  });

  it('ignores client-supplied prices in favor of database prices', () => {
    const tampered = parseLines([validLine({ menuItemId: 2, priceCents: 1, totalCents: 1 })]);
    const result = priceOrder(tampered, SAMPLE_MENU);
    assert.equal(result.subtotalCents, 575);
  });

  it('caps fixed discounts at subtotal so tax still applies cleanly', () => {
    const lines = parseLines([validLine({ menuItemId: 1 })]);
    const result = priceOrder(lines, SAMPLE_MENU, { type: 'FIXED', value: 9999 });
    assert.equal(result.discountCents, 525);
    assert.equal(result.totalCents, 43);
  });

  it('throws 409 when a drink or add-on is missing or unavailable', () => {
    const missingDrink = parseLines([validLine({ menuItemId: 999 })]);
    expectHttpError(() => priceOrder(missingDrink, SAMPLE_MENU), 409, /Menu item #999 is no longer available/);

    const missingTopping = parseLines([validLine({ toppings: [{ menuItemId: 888, count: 1 }] })]);
    expectHttpError(() => priceOrder(missingTopping, SAMPLE_MENU), 409, /Menu item #888 is no longer available/);
  });

  it('rejects ordering a topping on its own or a drink as an add-on', () => {
    const toppingAsDrink = parseLines([validLine({ menuItemId: 10 })]);
    expectHttpError(
      () => priceOrder(toppingAsDrink, SAMPLE_MENU),
      400,
      /Tapioca Pearls \(Boba\) can't be ordered on its own/,
    );

    const drinkAsTopping = parseLines([validLine({ menuItemId: 1, toppings: [{ menuItemId: 2, count: 1 }] })]);
    expectHttpError(
      () => priceOrder(drinkAsTopping, SAMPLE_MENU),
      400,
      /Taro Milk Tea can't be ordered as an add-on/,
    );
  });
});

describe('deductOrderInventory', () => {
  it('updates inventory quantities by joining order_items with recipes for the order', async () => {
    const calls = [];
    const fakeClient = {
      async query(sql, params) {
        calls.push({ sql, params });
        return { rows: [{ name: 'Black Tea', onHand: '3.00' }] };
      },
    };

    await deductOrderInventory(fakeClient, 42);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, [42, []]);
    assert.match(calls[0].sql, /UPDATE inventory/i);
    assert.match(calls[0].sql, /JOIN recipes/i);
    assert.match(calls[0].sql, /FROM order_items/i);
  });

  it('rejects with 409 naming each ingredient that would go negative', async () => {
    const fakeClient = {
      async query() {
        return { rows: [{ name: 'Black Tea', onHand: '-1.50' }, { name: 'Milk', onHand: '2' }, { name: 'Boba', onHand: '-4' }] };
      },
    };
    await expectAsyncHttpError(() => deductOrderInventory(fakeClient, 42), 409, /Black Tea, Boba\./);
  });
});

describe('orders HTTP routes', () => {
  let server;
  let baseUrl;
  let recordedInserts;
  let availableMenu;
  let rewardPoints;

  before(async () => {
    availableMenu = SAMPLE_MENU;
    recordedInserts = [];

    const fakeDb = {
      async query(sql, params = []) {
        if (sql.includes('FROM menu_items')) {
          const ids = params[0];
          return { rows: availableMenu.filter((m) => ids.includes(m.id)) };
        }
        if (sql.includes('FROM discount_codes')) {
          return { rows: params[0] === 'ILOVEMYVETS' ? [VET_DISCOUNT] : [] };
        }
        if (sql.startsWith('UPDATE discount_codes')) {
          return { rowCount: 1 };
        }
        if (sql.startsWith('INSERT INTO reward_accounts')) return { rows: [] };
        if (sql.includes('FROM reward_accounts')) return { rows: [{ id: 5, points: rewardPoints }] };
        if (sql.startsWith('UPDATE reward_accounts')) {
          recordedInserts.push({ table: 'reward_accounts', params });
          return { rows: [{ points: rewardPoints - params[1] + params[2] }] };
        }
        if (sql.includes('FROM order_items WHERE order_id')) return { rows: [] };
        if (sql.startsWith('LOCK TABLE')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO orders')) {
          recordedInserts.push({ table: 'orders', params });
          return { rows: [{ id: 42 }] };
        }
        if (sql.includes('INSERT INTO order_items')) {
          const id = 100 + recordedInserts.length;
          recordedInserts.push({ table: 'order_items', params });
          return { rows: [{ id }] };
        }
        if (sql.startsWith('UPDATE inventory')) {
          recordedInserts.push({ table: 'inventory', params });
          return { rows: [] };
        }
        if (sql.includes('pg_notify')) return { rows: [] };
        throw new Error(`Unexpected SQL in test: ${sql}`);
      },
    };

    const app = express();
    app.use(express.json());
    app.use('/api/orders', createOrderRoutes({
      db: fakeDb,
      runTransaction: (fn) => fn(fakeDb),
    }));
    // Match server.js error handling for HttpError responses.
    // eslint-disable-next-line no-unused-vars
    app.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message });
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('validates discount codes via GET /api/orders/discounts/:code', async () => {
    const ok = await fetch(`${baseUrl}/api/orders/discounts/ilovemyvets`);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), {
      code: 'ILOVEMYVETS',
      type: 'PERCENT',
      value: 10,
      rate: 0.1,
      minOrderCents: 0,
      label: 'Veteran discount: 10% off this order.',
    });

    const missing = await fetch(`${baseUrl}/api/orders/discounts/INVALID`);
    assert.equal(missing.status, 404);
  });

  it('creates a priced order via POST /api/orders and folds add-on quantities', async () => {
    recordedInserts = [];
    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: 1,
        paymentMethod: 'cash',
        discountCode: 'ILOVEMYVETS',
        items: [
          {
            menuItemId: 2,
            size: 'L',
            ice: '50%',
            sugar: '150%',
            quantity: 3,
            toppings: [{ menuItemId: 10, count: 2 }],
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    // Large: 575 + 75 = 650; (650 + 75*2) * 3 = 2400; tax = round(198) = 198; discount = 10% = 240; total = 2358
    assert.deepEqual(body, {
      id: 42,
      subtotalCents: 2400,
      taxCents: 198,
      discountCents: 240,
      rewardCents: 0,
      totalCents: 2358,
      paymentMethod: 'cash',
      pointsEarned: 0,
      pointsRedeemed: 0,
      pointsBalance: null,
      receiptSent: false,
    });

    assert.deepEqual(recordedInserts, [
      { table: 'orders', params: [1, 2358, 'Cash', 7, 240, null, 0, 0, 0] },
      {
        table: 'order_items',
        params: [42, 2, null, 'Taro Milk Tea (L, 50% ice, 150% sugar)', 3, 650],
      },
      // 2 scoops on 3 drinks = quantity 6, linked to parent order_item_id 101
      {
        table: 'order_items',
        params: [42, 10, 101, 'Tapioca Pearls (Boba)', 6, 75],
      },
      { table: 'inventory', params: [42, []] },
    ]);
  });

  it('returns 400 and writes nothing when validation or discount redemption fails', async () => {
    recordedInserts = [];
    const empty = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(empty.status, 400);
    assert.match((await empty.json()).error, /at least one drink/i);

    const badDiscount = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discountCode: 'INVALID', items: [validLine()] }),
    });
    assert.equal(badDiscount.status, 400);
    assert.match((await badDiscount.json()).error, /not a valid discount code/);
    assert.equal(recordedInserts.length, 0);
  });

  const orderWithRewards = (extra) => fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [validLine()], ...extra }),
  });

  it('earns 10 points per dollar paid when an email is given', async () => {
    recordedInserts = [];
    rewardPoints = 0;
    // 525 + tax 43 = 568 paid -> 56 points
    const res = await orderWithRewards({ rewardEmail: ' Guest@TAMU.edu ' });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.pointsEarned, 56);
    assert.equal(body.pointsBalance, 56);
    assert.deepEqual(recordedInserts[0].params.slice(-4), [5, 56, 0, 0]);
    assert.deepEqual(recordedInserts.find((r) => r.table === 'reward_accounts').params, [5, 0, 56]);
  });

  it('takes $1 off per 1,000 points redeemed and earns on what is still paid', async () => {
    recordedInserts = [];
    rewardPoints = 2500;
    const res = await orderWithRewards({ rewardEmail: 'guest@tamu.edu', redeemRewards: 2 });
    assert.equal(res.status, 201);
    const body = await res.json();
    // 568 - 200 = 368 paid -> 36 points; 2500 - 2000 + 36 = 536
    assert.equal(body.rewardCents, 200);
    assert.equal(body.totalCents, 368);
    assert.equal(body.pointsEarned, 36);
    assert.equal(body.pointsBalance, 536);
    assert.deepEqual(recordedInserts[0].params.slice(-4), [5, 36, 2000, 200]);
  });

  it('rejects redemptions the customer cannot afford or that exceed the total', async () => {
    recordedInserts = [];
    const cases = [
      [{ rewardPoints: 500, body: { rewardEmail: 'guest@tamu.edu', redeemRewards: 1 } }, /Not enough points/],
      [{ rewardPoints: 10000, body: { rewardEmail: 'guest@tamu.edu', redeemRewards: 6 } }, /more than the order total/],
      [{ rewardPoints: 5000, body: { redeemRewards: 1 } }, /email to redeem/],
      [{ rewardPoints: 0, body: { rewardEmail: 'not-an-email' } }, /valid email/],
      [{ rewardPoints: 5000, body: { rewardEmail: 'guest@tamu.edu', redeemRewards: 1.5 } }, /whole number/],
    ];
    for (const [{ rewardPoints: points, body }, message] of cases) {
      rewardPoints = points;
      const res = await orderWithRewards(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match((await res.json()).error, message);
    }
    assert.equal(recordedInserts.length, 0);
  });

  it('returns 409 when a requested item is no longer available', async () => {
    recordedInserts = [];
    availableMenu = SAMPLE_MENU.filter((m) => m.id !== 1);

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [validLine({ menuItemId: 1 })] }),
    });

    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /Menu item #1 is no longer available/);
    assert.equal(recordedInserts.length, 0);
  });
});

describe('sizedPriceCents', () => {
  it('treats the menu price as Medium and adjusts Small and Large', () => {
    assert.equal(sizedPriceCents(525, 'S'), 475);
    assert.equal(sizedPriceCents(525, 'M'), 525);
    assert.equal(sizedPriceCents(525, 'L'), 600);
  });

  it('prices each size differently in a real order', () => {
    const subtotal = (size) => priceOrder([{ ...validLine(), size }], SAMPLE_MENU).subtotalCents;
    assert.deepEqual([subtotal('S'), subtotal('M'), subtotal('L')], [475, 525, 600]);
  });
});
