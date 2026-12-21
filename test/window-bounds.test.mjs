import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitWindow } from '../src/window-bounds.js';

test('restore negative coordinates on a monitor left of primary', () => {
  const saved = { x: -1240, y: 58, width: 1024, height: 640 };
  const rect = fitWindow(saved, { x: -1280, y: 30, width: 1280, height: 720 });
  assert.deepEqual(rect, { ...saved, minWidth: 960, minHeight: 600 });
});

test('removed monitor and smaller work area keep the whole window reachable', () => {
  const area = { x: 0, y: 24, width: 860, height: 540 };
  assert.deepEqual(fitWindow({ x: 2048, y: -640, width: 1600, height: 900 }, area),
    { ...area, minWidth: 860, minHeight: 540 });
});

test('first launch centers the window in available space', () => {
  const rect = fitWindow(null, { x: 0, y: 30, width: 1920, height: 1010 });
  assert.deepEqual([rect.x, rect.y], [320, 135]);
});
