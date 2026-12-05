import assert from 'node:assert/strict';
import test from 'node:test';
import { Interface, Transaction, Wallet, id } from 'ethers';
import { createTrial, parseTrial } from '../trial.mjs';

const payTo = '0x3aee8F875524127b5bC7A55BeD3E3097786e2458';
test('trial preserves exact tUSD8 precision and hashes the reference', () => {
  assert.deepEqual(parseTrial({ payTo, amount: '0.000001', invoice: ' INV-1 ' }),
    { payTo, amount: 1n, invoiceId: id('INV-1') });
});

test('trial rejects invalid references, amounts and recipients', () => {
  const valid = { payTo, amount: '0.05', invoice: 'INV-1' };
  for (const patch of [
    { invoice: ' ' }, { invoice: 'I'.repeat(81) }, { amount: 0.05 }, { amount: '-1' },
    { amount: '0' }, { amount: '1e-3' }, { amount: '0.0000001' }, { payTo: '0x1234' },
    { payTo: '0x0000000000000000000000000000000000000000' },
  ]) assert.throws(() => parseTrial({ ...valid, ...patch }));
});

test('the sponsor signs only the configured trial and obtains its decision from the receipt', async () => {
  const account = '0x0000000000000000000000000000000000000001';
  const address = '0x0000000000000000000000000000000000000002';
  const key = Wallet.createRandom().privateKey;
  const abi = new Interface([
    'function account() view returns (address)',
    'function supplierId() view returns (uint256)',
    'function record(address,uint128,bytes32)',
    'event TrialRecorded(bytes32 indexed invoiceId,address indexed payTo,address indexed submittedBy,uint256 amount,uint8 outcome,uint8 reason,uint8 verdict)',
  ]);
  let broadcast;
  const provider = {
    call: async ({ data }) => {
      const name = abi.getFunction(data).name;
      return abi.encodeFunctionResult(name, [name === 'account' ? account : 0n]);
    },
    getTransactionCount: async () => 0,
    getFeeData: async () => ({ gasPrice: 3n }),
    getNetwork: async () => ({ chainId: 44005n }),
    broadcastTransaction: async (raw) => { broadcast = Transaction.from(raw); return broadcast; },
    getTransactionReceipt: async () => null,
  };
  const trial = createTrial({ provider, address, key, expectedAccount: account, maxGasPrice: 4n });
  const invoice = parseTrial({ payTo, amount: '0.05', invoice: 'INV-1' });
  assert.equal((await trial.submit(invoice)).hash, broadcast.hash);
  assert.equal(broadcast.to, address);
  assert.equal(broadcast.value, 0n);
  assert.equal(broadcast.chainId, 44005n);
  assert.equal(broadcast.gasLimit, 250_000n);
  assert.deepEqual([...abi.decodeFunctionData('record', broadcast.data)], [payTo, invoice.amount, invoice.invoiceId]);
  assert.equal(await trial.submit(invoice), null);
  assert.equal(await trial.receipt(broadcast.hash), null);

  const encoded = abi.encodeEventLog('TrialRecorded',
    [invoice.invoiceId, payTo, broadcast.from, invoice.amount, 1, 4, 1]);
  provider.getTransactionReceipt = async () => ({ status: 1, to: address, logs: [{ address, ...encoded }] });
  assert.deepEqual(await trial.receipt(broadcast.hash), { outcome: 1, reason: 4, verdict: 1 });
});
