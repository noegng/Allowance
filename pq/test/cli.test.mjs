import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeKey, signDigest } from '../cli.mjs';
import { verify, hexToBytes, KEY_BYTES65 } from '../zknox/mldsa65.js';

test('clé déterministe depuis une graine, blob de 38 112 octets', () => {
  const a = makeKey(new Uint8Array(32).fill(7));
  const b = makeKey(new Uint8Array(32).fill(7));
  assert.equal(a.keyHash, b.keyHash);
  assert.equal((a.blob.length - 2) / 2, KEY_BYTES65);
});

test('signature vérifiable, et refusée sur un autre message', () => {
  const k = makeKey(new Uint8Array(32).fill(1));
  const m = '0x' + '11'.repeat(32);
  const sig = signDigest(k, m);
  assert.equal((sig.length - 2) / 2, 3309);
  assert.ok(verify(hexToBytes(sig), hexToBytes(m), hexToBytes(k.publicKey)));
  assert.ok(!verify(hexToBytes(sig), hexToBytes('0x' + '12'.repeat(32)), hexToBytes(k.publicKey)));
});
