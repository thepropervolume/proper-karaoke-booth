import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SingerAvailabilityControl } from '../../src/renderer/SingerAvailabilityControl';
import { SINGER_ON_HOLD } from '../../src/domain/singer-availability';

test('singer list keeps availability controls in the actions menu', () => {
  const html=renderToStaticMarkup(React.createElement(SingerAvailabilityControl, {
    singer:{id:'singer-1',name:'Ben'},nowMs:0,busy:false,onChange:()=>{},onHold:()=>{},onRemove:()=>{},onDelete:async()=>({ok:true}),onRename:async()=>true,removeBlocked:false,onCollection:()=>{},
  }));
  assert.match(html,/Actions for Ben/); assert.match(html,/aria-haspopup="menu"/);
  assert.doesNotMatch(html,/Mark unavailable|Unavailable for|Hold until returned|Remove from show|Delete Singer|Rename Singer/);
});

test('held singers show a hold label without an invented return time', () => {
  const html = renderToStaticMarkup(React.createElement(SingerAvailabilityControl, {
    singer: { id: 'singer-1', name: 'Ben', unavailableUntilMs: SINGER_ON_HOLD }, nowMs: 0, busy: false,
    onChange: () => {}, onHold: () => {}, onRemove: () => {}, onDelete: async () => ({ ok: true }), onRename: async () => true, removeBlocked: false, onCollection: () => {},
  }));
  assert.match(html, /On hold/);
  assert.doesNotMatch(html, /back in|minutes/);
});

test('a joined singer has a visible co-host access action and distinct Live Queue status', () => {
  const html = renderToStaticMarkup(React.createElement(SingerAvailabilityControl, {
    singer: { id: 'singer-1', name: 'Alex', unavailableUntilMs: SINGER_ON_HOLD }, nowMs: 0, busy: false,
    onChange: () => {}, onHold: () => {}, onRemove: () => {}, onDelete: async () => ({ ok: true }), onRename: async () => true, removeBlocked: false, onCollection: () => {},
    activity: { connected: true, recentPerformance: true },
    coHost: { singerId: 'singer-1', canMakePermanent: false }, onCoHost: async () => true,
  }));
  assert.match(html, /Grant Co-Host/);
  assert.match(html, /On hold/);
  assert.match(html, /Using Live Queue/);
  assert.match(html, /Sang in the last 3 hours/);
});
