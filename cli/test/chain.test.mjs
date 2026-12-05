import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainPayError } from '../chain.mjs';

// Recorded on Aevum (5 Dec): with the session revoked, QDay's bundler answers -32507 "Invalid account signature"
// and ethers reports only "could not coalesce error". The agent and the CLI must be told what happened.
test('a bundler rejection of the session signature says the session is not active and nothing was sent', () => {
  const e = Object.assign(new Error('could not coalesce error'), { shortMessage: 'could not coalesce error', error: { code: -32507, message: 'Invalid account signature' } });
  const out = explainPayError(e);
  assert.match(out.message, /session is not active/);
  assert.match(out.message, /revoked, suspended or expired/);
  assert.match(out.message, /nothing was sent/i);
});

test('other errors pass through unchanged', () => {
  const e = new Error('network down');
  assert.equal(explainPayError(e), e);
});
