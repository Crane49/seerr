import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getFoldLayout } from './foldLayout';

const page = (
  width: number,
  height: number,
  { top = 0, left = 0, right = 0 } = {}
) =>
  getFoldLayout({
    width,
    height,
    insetTop: top,
    insetLeft: left,
    insetRight: right,
  });

describe('getFoldLayout', () => {
  it('puts the menu below the clock when the clock is beside the page', () => {
    assert.equal(page(466, 678, { right: 84 }), 'side');
    assert.equal(page(951, 669, { right: 84 }), 'side');
  });

  it('puts the search bar beside the clock when the clock is above the page', () => {
    assert.equal(page(669, 951, { top: 84 }), 'top');
  });

  it('changes nothing in a browser tab', () => {
    assert.equal(page(382, 580), null);
    assert.equal(page(669, 867), null);
    assert.equal(page(951, 585), null);
  });

  it('changes nothing on other phones and tablets', () => {
    assert.equal(page(393, 852, { top: 62 }), null);
    assert.equal(page(852, 393, { left: 62, right: 62 }), null);
    assert.equal(page(744, 1133, { top: 24 }), null);
  });
});
