import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, getBytes, keccak256, toUtf8Bytes } from 'ethers';
import { requirements, checkPayload, fromRpc, userOpHash, accountIface, X402_VERSION } from '../scheme.mjs';

const dep = {
  chainId: 44005, entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032', tUSD8: '0x456569838f1d43009A91ebA4263147Afd7233483',
  identityRegistry: '0x629F4A3ff2B1AF2329c2ac4fC5C7E26593189410', payeeDirectory: '0x2ca2d23e1204eeaB9751d81E96E7C339Bf9e7669',
  paymaster: '0x8a33919ec8020134D82b32a48EDE321D58982180',
};
const session = Wallet.createRandom();
const payTo = '0x3aee8F875524127b5bC7A55BeD3E3097786e2458';
const invoiceId = keccak256(toUtf8Bytes('acme:INV-1'));
const reqs = requirements(dep, { agentId: 0, payTo, amount: 52_000, invoiceId });

async function payment({ callPayTo = payTo, amount = 52_000n, signer = session } = {}) {
  const rpc = {
    sender: '0x290e4f3C3460A0af0B490327A9BAB9a400C06159', nonce: '0x1',
    callData: accountIface.encodeFunctionData('payInvoice', [0n, callPayTo, amount, invoiceId, session.address]),
    callGasLimit: '0x61a80', verificationGasLimit: '0x493e0', preVerificationGas: '0x1d4c0',
    maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00',
    paymaster: dep.paymaster, paymasterVerificationGasLimit: '0x249f0', paymasterPostOpGasLimit: '0x13880', paymasterData: '0x', signature: '0x',
  };
  rpc.signature = await signer.signMessage(getBytes(userOpHash(fromRpc(rpc), dep.entryPoint, dep.chainId)));
  return { x402Version: X402_VERSION, accepted: reqs, payload: { userOperation: rpc } };
}

test('un paiement conforme passe les contrôles structurels', async () => {
  const c = checkPayload(dep, await payment(), reqs);
  assert.equal(c.ok, true, c.reason);
});

test('une UserOp qui paie une autre adresse que la facture est refusée', async () => {
  const c = checkPayload(dep, await payment({ callPayTo: '0x9fB8e15c37F7C288105973a3B5244B3B546e384D' }), reqs);
  assert.equal(c.reason, 'userop_does_not_match_requirements');
});

test('un autre montant est refusé', async () => {
  assert.equal(checkPayload(dep, await payment({ amount: 999_999n }), reqs).reason, 'userop_does_not_match_requirements');
});

test('une signature d\'une autre clé que la session nommée est refusée', async () => {
  assert.equal(checkPayload(dep, await payment({ signer: Wallet.createRandom() }), reqs).reason, 'invalid_signature');
});

test('accepted modifié par le client est refusé', async () => {
  const p = await payment();
  p.accepted = { ...p.accepted, payTo: '0x9fB8e15c37F7C288105973a3B5244B3B546e384D' };
  assert.equal(checkPayload(dep, p, reqs).reason, 'accepted_payTo_mismatch');
});
