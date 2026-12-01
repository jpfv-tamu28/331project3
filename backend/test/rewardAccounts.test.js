import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRewardRoutes } from '../src/routes/rewards.js';

describe('reward account routes', () => {
  let server;
  let baseUrl;
  const accounts = new Map([[1, { id: 1, email: 'a@tamu.edu', points: 1500 }]]);
  const queries = [];

  before(async () => {
    const fakeDb = {
      async query(sql, params) {
        queries.push(sql);
        if (sql.includes('FROM reward_accounts a')) {
          return { rows: [{ ...accounts.get(1), orders: 3, lastOrder: '2026-11-17' }] };
        }
        if (sql.startsWith('UPDATE reward_accounts')) {
          const account = accounts.get(params[0]);
          if (!account) return { rows: [] };
          account.points = params[1];
          return { rows: [account] };
        }
        throw new Error(`Unexpected SQL in test: ${sql}`);
      },
    };
    const app = express();
    app.use(express.json());
    app.use('/api/rewards', createRewardRoutes({ db: fakeDb }));
    // eslint-disable-next-line no-unused-vars
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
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

  const setPoints = (id, body) => fetch(`${baseUrl}/api/rewards/accounts/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('lists members with their order counts', async () => {
    const res = await fetch(`${baseUrl}/api/rewards/accounts`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [{ id: 1, email: 'a@tamu.edu', points: 1500, orders: 3, lastOrder: '2026-11-17' }]);
  });

  it('sets a member balance', async () => {
    const res = await setPoints(1, { points: 2500 });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).points, 2500);
    assert.equal(accounts.get(1).points, 2500);
  });

  it('rejects negative, fractional, huge or missing points without touching the database', async () => {
    const before = queries.length;
    for (const body of [{ points: -1 }, { points: 1.5 }, { points: '100' }, { points: 1_000_001 }, {}]) {
      const res = await setPoints(1, body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(queries.length, before);
  });

  it('rejects a bad id and 404s an unknown account', async () => {
    assert.equal((await setPoints('abc', { points: 5 })).status, 400);
    assert.equal((await setPoints(99, { points: 5 })).status, 404);
  });
});
