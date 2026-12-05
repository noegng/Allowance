#!/usr/bin/env node
// Signeur ML-DSA-65 du propriétaire (hors chaîne).
//   node cli.mjs keygen <fichier.json>          génère une clé (la clé secrète reste dans ce fichier, hors git)
//   node cli.mjs blob <fichier.json>            clé publique étendue (38 112 o) pour le vérifieur on-chain
//   node cli.mjs keyhash <fichier.json>         keccak256 du blob, à enregistrer dans le compte
//   node cli.mjs sign <fichier.json> <0xmsg>    signature FIPS 204 (3 309 o), contexte vide
// Sortie : JSON sur stdout. Les messages signés sont les digests de 32 o calculés par le contrat.
import { readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { keccak256 } from 'ethers';
import { keygen, sign, verify, publicKeyToBlob65, hexToBytes, bytesToHex } from './zknox/mldsa65.js';
import { fileURLToPath } from 'node:url';

export function makeKey(seed = randomBytes(32)) {
  const { publicKey, secretKey } = keygen(Uint8Array.from(seed));
  const blob = publicKeyToBlob65(publicKey);
  return { scheme: 'ML-DSA-65', publicKey: bytesToHex(publicKey), secretKey: bytesToHex(secretKey), blob, keyHash: keccak256(blob) };
}

export function signDigest(key, msgHex) {
  const msg = hexToBytes(msgHex);
  const sig = sign(msg, hexToBytes(key.secretKey));
  if (!verify(sig, msg, hexToBytes(key.publicKey))) throw new Error('auto-vérification échouée');
  return bytesToHex(sig);
}

function load(f) {
  return JSON.parse(readFileSync(f, 'utf8'));
}

async function main() {
  const [cmd, file, arg] = process.argv.slice(2);
  if (cmd === 'keygen') {
    if (existsSync(file)) throw new Error(`${file} existe déjà`);
    const k = makeKey(arg ? hexToBytes(arg) : undefined);
    writeFileSync(file, JSON.stringify(k, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ file, keyHash: k.keyHash }));
  } else if (cmd === 'blob') {
    console.log(JSON.stringify({ blob: load(file).blob }));
  } else if (cmd === 'keyhash') {
    console.log(JSON.stringify({ keyHash: load(file).keyHash }));
  } else if (cmd === 'sign') {
    console.log(JSON.stringify({ sig: signDigest(load(file), arg) }));
  } else {
    console.error('usage: keygen|blob|keyhash|sign');
    process.exit(2);
  }
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) main().catch((e) => { console.error(e.message); process.exit(1); });
