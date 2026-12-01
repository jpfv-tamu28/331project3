import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hourLabel, isoDate, longDate, money, parsePriceCents, percent } from '../src/format.js';
import { flavorColor } from '../src/kiosk/drinkColors.js';

describe('money', () => {
  it('formats cents as dollars', () => {
    assert.equal(money(1950), '$19.50');
    assert.equal(money(5), '$0.05');
    assert.equal(money(null), '$0.00');
  });
});

describe('parsePriceCents', () => {
  it('reads dollars with up to two decimals', () => {
    assert.equal(parsePriceCents('5'), 500);
    assert.equal(parsePriceCents(' 5.2 '), 520);
    assert.equal(parsePriceCents('5.25'), 525);
    assert.equal(parsePriceCents('0.07'), 7);
  });

  it('rejects anything that is not a plain non-negative amount', () => {
    for (const bad of ['', '-1', '5.255', '$5', '5.', 'abc', '1e3']) assert.equal(parsePriceCents(bad), null, bad);
  });
});

describe('dates and labels', () => {
  it('uses the local calendar date, not UTC', () => {
    assert.equal(isoDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
    assert.equal(longDate('2026-11-02'), 'Nov 2, 2026');
  });

  it('labels hours on a 12-hour clock', () => {
    assert.deepEqual([0, 9, 12, 14].map(hourLabel), ['12 AM', '9 AM', '12 PM', '2 PM']);
  });

  it('formats tax rates as percents', () => {
    assert.equal(percent(0.0825), '8.25%');
  });
});

describe('flavorColor', () => {
  it('colors drinks by flavor and falls back to milk tea', () => {
    assert.equal(flavorColor('Taro Milk Tea'), '#b39ad8');
    assert.equal(flavorColor('MATCHA latte'), '#8db365');
    assert.equal(flavorColor('Classic Milk Tea'), '#c9a27e');
  });
});
