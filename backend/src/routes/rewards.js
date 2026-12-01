import { Router } from 'express';
import { pool } from '../db.js';
import { HttpError, asyncRoute, requireId } from '../http.js';
import { normalizeEmail } from '../../../shared/orderRules.js';

export function requireEmail(value) {
  const email = normalizeEmail(value);
  if (!email) throw new HttpError(400, 'Enter a valid email address.');
  return email;
}

/**
 * Locks the email's rewards row for the rest of the transaction, creating it on first use.
 * Locking stops two orders from spending the same points at once.
 */
export async function claimRewardAccount(client, email) {
  await client.query('INSERT INTO reward_accounts (email) VALUES ($1) ON CONFLICT (email) DO NOTHING', [email]);
  const { rows: [account] } = await client.query(
    'SELECT reward_account_id AS id, points FROM reward_accounts WHERE email = $1 FOR UPDATE',
    [email],
  );
  return account;
}

export function createRewardRoutes({ db = pool } = {}) {
  const router = Router();

  // GET /api/rewards?email= -> { points }; an email with no account yet has 0 points.
  router.get('/', asyncRoute(async (req, res) => {
    const email = requireEmail(req.query.email);
    const { rows: [account] } = await db.query('SELECT points FROM reward_accounts WHERE email = $1', [email]);
    res.json({ points: account?.points ?? 0 });
  }));

  // Staff only (see server.js). GET /api/rewards/accounts -> members, highest balance first.
  router.get('/accounts', asyncRoute(async (req, res) => {
    const { rows } = await db.query(
      `SELECT a.reward_account_id AS id, a.email, a.points,
              COUNT(o.order_id)::int AS orders,
              to_char(MAX(o.created_at), 'YYYY-MM-DD') AS "lastOrder"
         FROM reward_accounts a
         LEFT JOIN orders o ON o.reward_account_id = a.reward_account_id
        GROUP BY a.reward_account_id
        ORDER BY a.points DESC, a.email
        LIMIT 500`,
    );
    res.json(rows);
  }));

  // Staff only. PATCH /api/rewards/accounts/:id { points } sets the balance, e.g. to fix a missed order.
  router.patch('/accounts/:id', asyncRoute(async (req, res) => {
    const id = requireId(req.params.id, 'Account ID');
    const points = req.body?.points;
    if (!Number.isInteger(points) || points < 0 || points > 1_000_000) {
      throw new HttpError(400, 'Points must be a whole number from 0 to 1,000,000.');
    }
    const { rows: [account] } = await db.query(
      'UPDATE reward_accounts SET points = $2 WHERE reward_account_id = $1 RETURNING reward_account_id AS id, email, points',
      [id, points],
    );
    if (!account) throw new HttpError(404, 'Rewards account not found.');
    res.json(account);
  }));

  return router;
}

export default createRewardRoutes();
