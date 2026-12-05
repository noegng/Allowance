#!/usr/bin/env node
// Opération du propriétaire signée ECDSA (tx) + ML-DSA-65 (pqExecute) sur un GuardedAccount.
//   node owner-op.mjs <deployments.json> <ecdsaKeyFile> <mldsaKeyFile> <KIND> [args...]
// KIND : SET_POLICY perPayment daily total | ALLOW_SUPPLIER agentId true|false | OPEN_SESSION key validUntil
//        APPROVE_PENDING id | WITHDRAW to amount | SET_OWNER addr | SET_PQ_KEY hash | ACCEPT_PAYEE agentId addr true|false
// Les fichiers de clés restent hors du repo. Imprime le hash de la tx et le gas.
import { readFileSync, realpathSync } from 'node:fs';
import { AbiCoder, Contract, JsonRpcProvider, Wallet } from 'ethers';
import { signDigest } from './cli.mjs';
import { fileURLToPath } from 'node:url';

const KINDS = ['SET_POLICY', 'ALLOW_SUPPLIER', 'OPEN_SESSION', 'APPROVE_PENDING', 'WITHDRAW', 'SET_OWNER', 'SET_PQ_KEY', 'ACCEPT_PAYEE'];
const TYPES = {
  SET_POLICY: ['tuple(uint128,uint128,uint128)'],
  ALLOW_SUPPLIER: ['uint256', 'bool'],
  OPEN_SESSION: ['address', 'uint48'],
  APPROVE_PENDING: ['uint256'],
  WITHDRAW: ['address', 'uint256'],
  SET_OWNER: ['address'],
  SET_PQ_KEY: ['bytes32'],
  ACCEPT_PAYEE: ['uint256', 'address', 'bool'],
};
const ABI = [
  'function pqDigest(bytes op) view returns (bytes32)',
  'function pqExecute(bytes op, bytes pk, bytes sig)',
];

export function encodeOp(kind, args) {
  const c = AbiCoder.defaultAbiCoder();
  const vals = kind === 'SET_POLICY' ? [args.map(BigInt)] : args.map((a) => (a === 'true' ? true : a === 'false' ? false : a));
  return c.encode(['uint8', 'bytes'], [KINDS.indexOf(kind), c.encode(TYPES[kind], vals)]);
}

export async function ownerOp(dep, ecdsaKey, mldsaKey, kind, args) {
  const provider = new JsonRpcProvider(dep.rpc, dep.chainId);
  const owner = new Wallet(ecdsaKey, provider);
  const acct = new Contract(dep.guardedAccount, ABI, owner);
  const op = encodeOp(kind, args);
  const digest = await acct.pqDigest(op);
  const sig = signDigest(mldsaKey, digest);
  const overrides = { gasLimit: 4_000_000, type: 0 };
  if (kind === 'APPROVE_PENDING') await acct.pqExecute.staticCall(op, mldsaKey.blob, sig, overrides);
  const tx = await acct.pqExecute(op, mldsaKey.blob, sig, overrides);
  const rc = await tx.wait();
  return { kind, hash: rc.hash, status: rc.status, gasUsed: rc.gasUsed.toString(), block: rc.blockNumber };
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const [depFile, ecdsaFile, mldsaFile, kind, ...args] = process.argv.slice(2);
  const dep = JSON.parse(readFileSync(depFile, 'utf8'));
  const ecdsa = JSON.parse(readFileSync(ecdsaFile, 'utf8')).data[0].private_key;
  const mldsa = JSON.parse(readFileSync(mldsaFile, 'utf8'));
  ownerOp(dep, ecdsa, mldsa, kind, args).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.shortMessage ?? e.message); console.error(e.stack); process.exit(1); });
}
