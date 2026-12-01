import { useState } from 'react';
import { Api, errorMessage } from '../api';
import { Modal } from '../components/Modal';
import { StateMessage } from '../components/StateMessage';
import { TableView } from '../components/TableView';
import { useResource } from '../components/useResource';
import { useToast } from '../components/ToastProvider';
import { money } from '../format';
import { POINTS_PER_REWARD, REWARD_CENTS } from '../../../shared/orderRules.js';

const MAX_POINTS = 1_000_000; // matches the server's limit

const COLUMNS = [
  { key: 'email', label: 'Email' },
  { key: 'points', label: 'Points', render: (a) => a.points.toLocaleString() },
  { key: 'value', label: 'Worth', render: (a) => money(Math.floor(a.points / POINTS_PER_REWARD) * REWARD_CENTS) },
  { key: 'orders', label: 'Orders' },
  { key: 'lastOrder', label: 'Last Order', render: (a) => a.lastOrder ?? 'Never' },
];

/** Rewards members by balance; selecting one lets a manager correct their points. */
export default function RewardsTab({ refreshKey }) {
  const accounts = useResource(() => Api.rewardAccounts(), [refreshKey]);
  const [editing, setEditing] = useState(null);

  if (!accounts.data) {
    return <StateMessage loading={accounts.loading} error={accounts.error} onRetry={accounts.reload} />;
  }
  return (
    <>
      <TableView
        rows={accounts.data.map((a) => ({ ...a, value: a.points }))}
        columns={COLUMNS}
        rowKey={(a) => a.id}
        caption="Rewards members"
        searchLabel="Search by email"
        searchText={(a) => a.email}
        onSelect={setEditing}
        noun="member"
      />
      {editing && (
        <PointsDialog
          account={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            accounts.reload();
          }}
        />
      )}
    </>
  );
}

function PointsDialog({ account, onClose, onSaved }) {
  const toast = useToast();
  const [points, setPoints] = useState(String(account.points));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const value = Number(points);
    if (!/^\d+$/.test(points.trim()) || value > MAX_POINTS) {
      toast.warning('Check the points', `Enter a whole number from 0 to ${MAX_POINTS.toLocaleString()}.`);
      return;
    }
    setBusy(true);
    try {
      await Api.setRewardPoints(account.id, value);
      toast.success('Points updated', `${account.email} now has ${value.toLocaleString()} points.`);
      onSaved();
    } catch (err) {
      toast.error("Couldn't update points", errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Adjust Points" submitLabel="Save" onSubmit={save} onClose={onClose} busy={busy}>
      <div className="form-grid">
        <span>Member</span>
        <strong>{account.email}</strong>
        <label htmlFor="rw-points">Points</label>
        <div>
          <input
            id="rw-points"
            className="field"
            inputMode="numeric"
            value={points}
            onChange={(e) => setPoints(e.target.value.replace(/\D/g, ''))}
            aria-describedby="rw-points-hint"
          />
          <p id="rw-points-hint" className="field-hint">
            Sets the balance, e.g. to add points for an order that missed them.
          </p>
        </div>
      </div>
    </Modal>
  );
}
