import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { Segmented } from '../components/Segmented';
import { Stepper } from '../components/Stepper';
import { money } from '../format';
import {
  HOT, ICE_LEVELS, MAX_QUANTITY, MAX_TOPPING_COUNT, SIZES, SUGAR_LEVELS, hasIceChoice, sizedPriceCents,
} from '../../../shared/orderRules.js';
import { lineCents } from './order';

// Boba is the add-on customers look for first (user study), so it leads the list.
const isBoba = (t) => /boba|tapioca/i.test(t.name);

/**
 * Size / ice / sugar / add-ons / quantity for one drink (Cashier.openCustomizationDialog).
 * existing is the order line being edited, or null to add a new one.
 */
export default function CustomizeDialog({ item, toppings, existing, onSave, onClose, className, width = 480 }) {
  const [size, setSize] = useState(existing?.size ?? 'M');
  const iced = hasIceChoice(item);
  const [hot, setHot] = useState(existing?.ice === HOT);
  // Kept while Hot is picked, so switching back to Iced restores the last ice level.
  const [ice, setIce] = useState(existing?.ice && existing.ice !== HOT ? existing.ice : '100%');
  const [sugar, setSugar] = useState(existing?.sugar ?? '100%');
  const [quantity, setQuantity] = useState(existing?.quantity ?? 1);
  // Each add-on keeps its own count, so a drink can take e.g. two scoops of boba.
  // Matched by ID; an add-on removed from the menu since then simply starts at zero.
  const [counts, setCounts] = useState(() => Object.fromEntries(
    toppings.map((t) => [t.id, existing?.toppings.find((x) => x.item.id === t.id)?.count ?? 0]),
  ));

  const sortedToppings = useMemo(() => [...toppings].sort((a, b) => isBoba(b) - isBoba(a)), [toppings]);

  const line = useMemo(() => ({
    item,
    size,
    ice: !iced ? null : hot ? HOT : ice,
    sugar,
    quantity,
    toppings: toppings.filter((t) => counts[t.id] > 0).map((t) => ({ item: t, count: counts[t.id] })),
  }), [item, size, iced, hot, ice, sugar, quantity, toppings, counts]);

  return (
    <Modal
      title={item.name}
      headerAction={existing && <span className="badge badge-editing">Editing your drink</span>}
      tone={existing ? 'accent' : undefined}
      submitLabel={existing ? 'Save Changes' : 'Add to Order'}
      onSubmit={() => onSave(line)}
      onClose={onClose}
      width={width}
      className={`${className ?? ''} customize-dialog`.trim()}
    >
      <div className="customize">
        <div className="customize-intro">
          <p className="muted">{item.category} · {money(item.priceCents)}</p>
          {item.description && <p className="customize-desc">{item.description}</p>}
        </div>

        <fieldset>
          <legend>Size</legend>
          <Segmented
            label="Size"
            options={SIZES.map((s) => ({ value: s.value, label: `${s.label} ${money(sizedPriceCents(item.priceCents, s.value))}` }))}
            value={size}
            onChange={setSize}
          />
        </fieldset>

        {iced && (
          <fieldset>
            <legend>Temperature</legend>
            <Segmented label="Temperature" options={['Iced', HOT]} value={hot ? HOT : 'Iced'} onChange={(v) => setHot(v === HOT)} />
          </fieldset>
        )}

        {iced && !hot && (
          <fieldset>
            <legend>Ice Level</legend>
            <Segmented label="Ice level" options={ICE_LEVELS} value={ice} onChange={setIce} />
          </fieldset>
        )}

        <fieldset>
          <legend>Sugar Level</legend>
          <Segmented label="Sugar level" options={SUGAR_LEVELS} value={sugar} onChange={setSugar} />
        </fieldset>

        {toppings.length > 0 && (
          <fieldset>
            <legend>Add-Ons</legend>
            <ul className="addons">
              {sortedToppings.map((t) => {
                const n = counts[t.id];
                return (
                  <li key={t.id} className={n > 0 ? 'chosen' : undefined}>
                    <span className="addon-name">
                      {t.name} <span className="muted">+{money(t.priceCents)}</span>
                      {t.description && <span className="addon-desc">{t.description}</span>}
                    </span>
                    <Stepper
                      small
                      label={t.name}
                      value={n}
                      max={MAX_TOPPING_COUNT}
                      onChange={(v) => setCounts((c) => ({ ...c, [t.id]: v }))}
                    />
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        <fieldset>
          <legend>Quantity</legend>
          <div className="qty-row">
            <Stepper label="Quantity" value={quantity} min={1} max={MAX_QUANTITY} onChange={setQuantity} />
            <strong className="line-total" aria-live="polite">
              <span className="sr-only">Line total </span>{money(lineCents(line))}
            </strong>
          </div>
        </fieldset>
      </div>
    </Modal>
  );
}
