import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Api, errorMessage } from './api';
import { Modal } from './components/Modal';
import { StateMessage } from './components/StateMessage';
import { useResource } from './components/useResource';
import { useToast } from './components/ToastProvider';
import { money } from './format';
import CustomizeDialog from './cashier/CustomizeDialog';
import { addPlainItem, orderTotals, toOrderRequest } from './cashier/order';
import { REWARD_CENTS, isPlainItem, maxRewards, normalizeEmail } from '../../shared/orderRules.js';
import CartPanel from './kiosk/CartPanel';
import DrinkArt from './kiosk/DrinkArt';
import OrderBuddy from './kiosk/OrderBuddy';
import { flavorColor } from './kiosk/drinkColors';
import Magnifier from './kiosk/Magnifier';
import SettingsDialog from './kiosk/SettingsDialog';
import WeatherIcon from './kiosk/WeatherIcon';
import { useKioskSettings } from './kiosk/useKioskSettings';
import gearIcon from './assets/gear.png';
import TranslateButton from './components/TranslateButton';

import './Kiosk.css';

const isTopping = (item) => item.itemType?.toLowerCase() === 'topping';
const PICKS_SECTION = "Today's Picks";
const sectionId = (category) => `kiosk-section-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
// The confirmation screen resets itself for the next customer after this long.
const CONFIRMATION_MS = 20000;
const PAYMENT_NOTES = {
  card: ' charged to your card.',
  giftcard: ' charged to your gift card.',
  cash: ' due at the counter. Please pay the cashier.',
};

/**
 * Self-order kiosk: menu sections laid side by side and scrolled left to right, two rows of
 * large square tiles per section, section tabs across the top, a cart panel toggled from the top left,
 * and a settings gear (theme, text size, magnifier, weather) at the top right.
 * Reuses the cashier's customize dialog and pricing so both screens charge the same way.
 */
export default function Kiosk() {
  const toast = useToast();
  const menu = useResource(() => Api.menu({ availableOnly: true }), []);
  const suggestions = useResource(() => Api.weatherSuggestions(), []);
  const [lines, setLines] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [editing, setEditing] = useState(null); // { item, index }; index -1 adds a new line
  const [payment, setPayment] = useState('card');
  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState(null); // order returned by the server
  const [rewardEmail, setRewardEmail] = useState('');
  const [rewardPoints, setRewardPoints] = useState(null); // balance once looked up
  const [redeem, setRedeem] = useState(0); // $1 rewards the customer chose to use
  const [activeSection, setActiveSection] = useState(null);
  const [bump, setBump] = useState(0); // restarts the cart badge animation on every add
  const [settings, updateSettings] = useKioskSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const trackRef = useRef(null);
  const kioskRef = useRef(null);
  const tabRefs = useRef({});
  const [intro, setIntro] = useState(true);
  const introPlayed = useRef(false);
  const introAnimsRef = useRef([]);

  const items = useMemo(() => menu.data ?? [], [menu.data]);
  const toppings = useMemo(() => items.filter(isTopping), [items]);
  // One section per drink category, in the order categories first appear on the menu.
  const sections = useMemo(() => {
    const map = new Map();
    for (const item of items) {
      if (isTopping(item)) continue;
      if (!map.has(item.category)) map.set(item.category, []);
      map.get(item.category).push(item);
    }
    const result = [...map.entries()].map(([category, drinks]) => ({ category, drinks }));
    // Use the full menu items so the customize dialog gets every field it needs.
    const picks = (suggestions.data?.items ?? []).map((s) => items.find((i) => i.id === s.id)).filter(Boolean);
    if (picks.length > 0) result.unshift({ category: PICKS_SECTION, drinks: picks });
    return result;
  }, [items, suggestions.data]);
  
    const startedOnPicks = useRef(false);
    useLayoutEffect(() => {
      if (startedOnPicks.current || !menu.data || suggestions.loading) return;
      startedOnPicks.current = true;
      trackRef.current?.scrollTo({ left: 0 });
      setActiveSection(sections[0]?.category ?? null);
    }, [menu.data, suggestions.loading, sections]);
  // Intro: in each column, tiles start stacked flush on the bottom edge (bottom tile on the floor,
  // the next one resting on top of it). Only the y position animates; x and rotation never change.
  useLayoutEffect(() => {
    // Waits for suggestions too, so their section doesn't pop in and shove the menu sideways.
    if (introPlayed.current || !menu.data || suggestions.loading || sections.length === 0) return;
    introPlayed.current = true;

    const track = trackRef.current;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches || settings.animationsPaused;
    if (!track || reduceMotion || !track.animate) {
      setIntro(false);
      return;
    }

    const view = track.getBoundingClientRect();
    const tiles = [...track.querySelectorAll('.kiosk-grid > li')];
    if (tiles.length === 0) {
      setIntro(false);
      return;
    }

    // Group tiles by column (same left edge), then stack each column from the bottom up.
    const columns = new Map();
    for (const li of tiles) {
      const r = li.getBoundingClientRect();
      const key = Math.round(r.left + track.scrollLeft);
      if (!columns.has(key)) columns.set(key, []);
      columns.get(key).push({ li, r });
    }

    const anims = [];
    for (const column of columns.values()) {
      column.sort((a, b) => b.r.bottom - a.r.bottom); // lowest tile first
      // One timing per column, so the tiles in it rise as a single stack and never overlap.
      const delay = 500 + Math.random() * 250;
      const duration = 1700 + Math.random() * 200;
      let floor = view.bottom; // the bottom of the page, then the top of the tile beneath
      for (const { li, r } of column) {
        const dy = floor - r.bottom; // how far down this tile starts from its grid spot
        floor -= r.height;
        anims.push(
          li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
            delay,
            duration,
            easing: 'cubic-bezier(0.22, 1.2, 0.36, 1)', // slight overshoot, like buoyancy
            fill: 'both',
          }),
        );
      }
    }

    introAnimsRef.current = anims;
    Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
      anims.forEach((a) => a.cancel());
      if (introAnimsRef.current === anims) introAnimsRef.current = [];
      setIntro(false);
    });
  }, [menu.data, suggestions.loading, sections, settings.animationsPaused]);

  const handleSettingsChange = (patch) => {
    if (patch.animationsPaused && introAnimsRef.current.length > 0) {
      introAnimsRef.current.forEach((a) => a.cancel());
      introAnimsRef.current = [];
      setIntro(false);
    }
    updateSettings(patch);
  };

  const baseTotals = orderTotals(lines);
  const maxRedeem = rewardPoints === null ? 0 : maxRewards(rewardPoints, baseTotals.total);
  const redeemCount = Math.min(redeem, maxRedeem); // the cart may have shrunk since it was chosen
  const rewardCents = redeemCount * REWARD_CENTS;
  const totals = { ...baseTotals, reward: rewardCents, total: baseTotals.total - rewardCents };
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0);
  const current = activeSection ?? sections[0]?.category;

  // While a tab's smooth scroll is running, keep that tab selected instead of tracking every frame.
  const scrollingTo = useRef(null);

  // Where a section starts in the scroller's coordinates (its left edge lined up with the track padding).
  const sectionStart = (category) => {
    const track = trackRef.current;
    const el = document.getElementById(sectionId(category));
    if (!track || !el) return 0;
    return el.offsetLeft - track.offsetLeft - Number.parseFloat(getComputedStyle(track).paddingLeft);
  };

  // Highlight the tab of the section at the left edge of the scroller.
  const syncActiveSection = useCallback(() => {
    const track = trackRef.current;
    if (!track || scrollingTo.current) return;
    let active = sections[0]?.category;
    for (const { category } of sections) {
      if (sectionStart(category) <= track.scrollLeft + 8) active = category;
    }
    // Sections near the end can't reach the left edge; once scrolled all the way, select the last one.
    if (track.scrollLeft > 0 && track.scrollLeft + track.clientWidth >= track.scrollWidth - 4) {
      active = sections.at(-1)?.category;
    }
    setActiveSection(active);
  }, [sections]);

  // A tab's scroll is done when the browser says so (scrollend), or after a second as a fallback.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    const done = () => { scrollingTo.current = null; };
    track.addEventListener('scrollend', done);
    return () => track.removeEventListener('scrollend', done);
  }, [menu.data]);

  // Keep the highlighted tab visible when the tab bar itself overflows.
  useEffect(() => {
    tabRefs.current[current]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);

  const goToSection = (category) => {
    const track = trackRef.current;
    if (!track) return;
    const left = Math.min(sectionStart(category), track.scrollWidth - track.clientWidth);
    setActiveSection(category);
    if (Math.abs(track.scrollLeft - left) < 2) return;
    scrollingTo.current = category;
    setTimeout(() => {
      if (scrollingTo.current === category) scrollingTo.current = null;
    }, 1000);
    track.scrollTo({ left, behavior: 'smooth' });
  };

  const saveLine = (line) => {
    const adding = editing.index < 0;
    setLines((list) => (adding ? [...list, line] : list.map((l, i) => (i === editing.index ? line : l))));
    setEditing(null);
    if (adding) {
      setBump((b) => b + 1);
      toast.success('Added to your order', `${line.quantity} × ${line.item.name}`);
    }
  };

  // Adds one of the drink as-is (no toppings, default options), skipping the customize dialog.
  // NOTE: keep this line shape in sync with what CustomizeDialog passes to onSave.
  const quickAdd = (item) => {
    setLines((list) => {
      // Merge into an identical plain line so repeated taps just raise its quantity.
      const i = list.findIndex((l) => l.item.id === item.id && l.quick);
      if (i >= 0) return list.map((l, j) => (j === i ? { ...l, quantity: l.quantity + 1 } : l));
      return [...list, { item, quantity: 1, toppings: [], quick: true }];
    });
    setBump((b) => b + 1);
    toast.success('Added to your order', item.name);
  };

  const addPlain = (item) => {
    setLines((list) => addPlainItem(list, item));
    setBump((b) => b + 1);
    toast.success('Added to your order', item.name);
  };

  const startOver = useCallback(() => {
    setLines([]);
    setPlaced(null);
    setCartOpen(false);
    setPayment('card');
    setRewardEmail('');
    setRewardPoints(null);
    setRedeem(0);
    trackRef.current?.scrollTo({ left: 0 });
    setActiveSection(null);
  }, []);

  useEffect(() => {
    if (!placed) return undefined;
    const timer = setTimeout(startOver, CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [placed, startOver]);

  const placeOrder = async () => {
    setPlacing(true);
    try {
      const order = await Api.createOrder({
        items: toOrderRequest(lines),
        paymentMethod: payment,
        rewardEmail: normalizeEmail(rewardEmail),
        redeemRewards: redeemCount,
      });
      setPlaced(order);
    } catch (err) {
      toast.error("We couldn't place your order", errorMessage(err));
    } finally {
      setPlacing(false);
    }
  };
  

  return (
    <main ref={kioskRef} className={`kiosk${intro ? ' kiosk-intro' : ''}`}>
      <header className="kiosk-header">
        <button
          type="button"
          className={`kiosk-cart-toggle${cartOpen ? ' active' : ''}`}
          aria-expanded={cartOpen}
          aria-controls="kiosk-cart"
          onClick={() => setCartOpen((o) => !o)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 7h12l-1.2 12.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 7Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M9 7V6a3 3 0 0 1 6 0v1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <span className="sr-only">{cartOpen ? 'Hide' : 'Show'} your order, </span>
          {itemCount > 0 && (
            <span key={bump} className="kiosk-cart-badge">
              {itemCount}
              <span className="sr-only"> {itemCount === 1 ? 'item' : 'items'}</span>
            </span>
          )}
          <span className="kiosk-cart-total">{money(totals.total)}</span>
        </button>
        <h1 className="kiosk-brand">Boba Bops</h1>
        <div className="kiosk-header-actions">
          <button
            type="button"
            className={`kiosk-motion-btn${settings.animationsPaused ? ' paused' : ''}`}
            aria-label={settings.animationsPaused ? 'Play animations' : 'Pause animations'}
            onClick={() => handleSettingsChange({ animationsPaused: !settings.animationsPaused })}
          >
            {settings.animationsPaused ? (
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M8 5v14l11-7Z" fill="currentColor" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
                <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
              </svg>
            )}
            <span>{settings.animationsPaused ? 'Play' : 'Pause'}</span>
          </button>
          <TranslateButton />
          <button
            type="button"
            className="kiosk-icon-btn kiosk-settings-btn"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen(true)}
          >
            <img src={gearIcon} alt="" />
            <span className="sr-only">Settings</span>
          </button>
        </div>
      </header>

      {menu.data && (
        <div className="kiosk-liquid" aria-hidden="true">
          <div className="kiosk-liquid-fill" />
        </div>
      )}

      <nav className="kiosk-tabs" aria-label="Menu sections">
        {sections.map(({ category }) => (
          <button
            key={category}
            ref={(el) => { tabRefs.current[category] = el; }}
            type="button"
            className="kiosk-tab"
            aria-current={category === current ? 'true' : undefined}
            aria-controls={sectionId(category)}
            onClick={() => goToSection(category)}
          >
            {category}
          </button>
        ))}
      </nav>

      <div className="kiosk-body">
        <CartPanel
          open={cartOpen}
          onClose={() => setCartOpen(false)}
          lines={lines}
          totals={totals}
          payment={payment}
          onPaymentChange={setPayment}
          onEdit={(index) => setEditing({ item: lines[index].item, index })}
          onQuantity={(index, quantity) => setLines((list) => list.map((l, i) => (i === index ? { ...l, quantity } : l)))}
          onRemove={(index) => setLines((list) => list.filter((_, i) => i !== index))}
          onPlaceOrder={placeOrder}
          placing={placing}
          rewards={{
            email: rewardEmail,
            // A half-typed email would silently get no points or receipt, so ordering waits until it's valid or empty.
            emailIncomplete: rewardEmail.trim() !== '' && !normalizeEmail(rewardEmail),
            onEmailChange: (value) => { setRewardEmail(value); setRewardPoints(null); setRedeem(0); },
            points: rewardPoints,
            onPoints: setRewardPoints,
            redeem: redeemCount,
            maxRedeem,
            onRedeem: setRedeem,
          }}
        />

        {menu.data ? (
          <div
            ref={trackRef}
            className="kiosk-track"
            role="region"
            aria-label="Menu, scroll sideways for more"
            tabIndex={0}
            onScroll={syncActiveSection}
            onWheel={(e) => {
              // A mouse wheel scrolls vertically; turn that into sideways movement on desktop.
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) trackRef.current.scrollLeft += e.deltaY;
            }}
          >
            {sections.map(({ category, drinks }) => (
              <section key={category} id={sectionId(category)} className="kiosk-section" aria-labelledby={`${sectionId(category)}-title`}>
                <h2 id={`${sectionId(category)}-title`}>{category}</h2>
                <ul className="kiosk-grid">
                  {category === PICKS_SECTION && suggestions.data?.weather && (
                    <li className="kiosk-picks-card">
                      <WeatherIcon icon={suggestions.data.weather.icon} isDay={suggestions.data.weather.isDay} className="kiosk-picks-icon" />
                      <span className="kiosk-picks-temp">{suggestions.data.weather.temperatureF}°F</span>
                      <span className="kiosk-picks-condition">{suggestions.data.weather.condition}</span>
                      <span className="kiosk-picks-reason">{suggestions.data.reason}</span>
                    </li>
                  )}
                  {drinks.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="kiosk-tile"
                        style={{ '--tile-color': flavorColor(item.name) }}
                        onClick={() => (isPlainItem(item) ? addPlain(item) : setEditing({ item, index: -1 }))}
                      >
                        <span className="kiosk-tile-art"><DrinkArt item={item} /></span>
                        <span className="kiosk-tile-name">{item.name}</span>
                        {item.description && <span className="kiosk-tile-desc">{item.description}</span>}
                        <span className="kiosk-tile-price">{money(item.priceCents)}</span>
                      </button>
                      {!isPlainItem(item) && (
                        <button
                          type="button"
                          className="kiosk-tile-add"
                          aria-label={`Add ${item.name} to order`}
                          onClick={() => quickAdd(item)}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                          </svg>
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {sections.length === 0 && <p className="state-message">The menu is empty right now.</p>}
          </div>
        ) : (
          <StateMessage loading={menu.loading} error={menu.error} onRetry={menu.reload} />
        )}
      </div>

      {editing && (
        <CustomizeDialog
          item={editing.item}
          toppings={toppings}
          existing={editing.index >= 0 ? lines[editing.index] : null}
          onSave={saveLine}
          onClose={() => setEditing(null)}
          className="kiosk-modal"
          width={600}
        />
      )}

      {settingsOpen && (
        <SettingsDialog settings={settings} onChange={handleSettingsChange} onClose={() => setSettingsOpen(false)} />
      )}

      {settings.magnifier !== 'off' && <Magnifier sourceRef={kioskRef} zoom={Number(settings.magnifier)} />}

      {placed && (
        <Modal title="Thank you!" submitLabel="Start a new order" onClose={startOver} className="kiosk-modal kiosk-done">
          <p className="kiosk-done-number">Order #{placed.id}</p>
          <p>
            {money(placed.totalCents)}
            {PAYMENT_NOTES[payment]}
          </p>
          <p>We'll call your number when your drinks are ready.</p>
          {placed.pointsBalance != null && (
            <p className="kiosk-done-points">
              You earned {placed.pointsEarned.toLocaleString()} points
              {placed.rewardCents > 0 && ` and saved ${money(placed.rewardCents)}`}.
              {' '}Balance: {placed.pointsBalance.toLocaleString()} points.
            </p>
          )}
          {placed.pointsBalance != null && (
            <p className="kiosk-done-receipt">
              {placed.receiptSent
                ? `Your receipt is on its way to ${normalizeEmail(rewardEmail)}.`
                : "We couldn't email your receipt this time, but your points were saved."}
            </p>
          )}
          <OrderBuddy orderId={placed.id} />
        </Modal>
      )}
    </main>
  );
}