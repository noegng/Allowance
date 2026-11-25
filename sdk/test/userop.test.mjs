import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Contract, JsonRpcProvider } from 'ethers';
import { GuardedClient, userOpHash } from '../userop.mjs';

const dep = JSON.parse(readFileSync(new URL('../../deployments/44005.json', import.meta.url)));

test('userOpHash local = EntryPoint.getUserOpHash sur Aevum', { skip: !process.env.ONLINE }, async () => {
  const c = new GuardedClient(dep);
  const u = await c.build('0x1234', { usePaymaster: true });
  const ep = new Contract(dep.entryPoint, [
    'function getUserOpHash((address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)) view returns (bytes32)',
  ], new JsonRpcProvider(dep.rpc, dep.chainId));
  const onchain = await ep.getUserOpHash([u.sender, u.nonce, u.initCode, u.callData, u.accountGasLimits, u.preVerificationGas, u.gasFees, u.paymasterAndData, '0x']);
  assert.equal(userOpHash(u, dep.entryPoint, dep.chainId), onchain);
});
