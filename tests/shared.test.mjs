// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { different } from '../tools/shared.mjs';

const files = different();
test('the files both games share are the same', { skip: !files && 'the other game is not on this computer' }, () => {
  assert.deepEqual(files, [], 'see npm run shared');
});
