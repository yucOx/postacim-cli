import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isServerPath, blockServerLoad } from '../src/updateGuard.mjs';

for (const base of ['/api', '/ws', '/livekit']) {
  test(`${base} proxies only complete segments and denies executable loads`, () => {
    for (const origin of ['https://host', 'http://localhost:5173']) {
      for (const path of [base, base + '/', base + '/v1?q=1', base + '?x=2']) {
        const url = origin + path;
        assert.ok(isServerPath(new URL(url).pathname));
        assert.equal(blockServerLoad({ url, resourceType: 'xhr' }, origin), false);
        for (const resourceType of ['mainFrame', 'subFrame', 'script', 'object']) {
          assert.ok(blockServerLoad({ url, resourceType }, origin));
        }
      }
      for (const suffix of ['-evil', 'ary/', '%2Ffoo', '.js', '/../index.html']) {
        assert.equal(isServerPath(new URL(origin + base + suffix).pathname), false);
      }
    }
  });
}
