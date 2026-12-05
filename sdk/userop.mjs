// Client ERC-4337 v0.7 minimal pour GuardedAccount : construit, signe (clé de session ou propriétaire)
// et envoie une UserOperation au bundler QDay, avec ou sans le paymaster tUSD8.
import { AbiCoder, Contract, Interface, JsonRpcProvider, Wallet, concat, getBytes, keccak256, solidityPacked, toBeHex, zeroPadValue } from 'ethers';

export const ACCOUNT_ABI = [
  'function payInvoice(uint256 agentId, address payTo, uint256 amount, bytes32 invoiceId, address session) returns (uint8, uint8)',
  'function check(uint256 agentId, address payTo, uint256 amount, bytes32 invoiceId) view returns (uint8, uint8, uint8)',
  'function revokeSession(address key)',
  'function approvePending(uint256 id)',
  'function rejectPending(uint256 id)',
  'event InvoiceDecision(bytes32 indexed invoiceKey, uint256 indexed agentId, address indexed payTo, uint256 amount, uint8 verdict, uint8 outcome, uint8 reason, address session, uint256 pendingId)',
];
const EP_ABI = ['function getNonce(address sender, uint192 key) view returns (uint256)'];
export const OUTCOME = ['PAID', 'QUEUED', 'REFUSED'];
export const REASON = ['NONE', 'ALREADY_PAID', 'SUPPLIER_NOT_ALLOWED', 'NO_MATCH', 'CLOSE_MATCH', 'OVER_PAYMENT_CAP', 'OVER_DAILY_CAP', 'OVER_BUDGET', 'NEW_PAYEE_ADDRESS'];
export const VERDICT = ['NO_MATCH', 'CLOSE_MATCH', 'MATCH'];
const accountIface = new Interface(ACCOUNT_ABI);

const pack128 = (hi, lo) => zeroPadValue(toBeHex((BigInt(hi) << 128n) | BigInt(lo)), 32);

/** userOpHash v0.7 (EntryPoint.getUserOpHash), computed locally. */
export function userOpHash(u, entryPoint, chainId) {
  const c = AbiCoder.defaultAbiCoder();
  const inner = keccak256(c.encode(
    ['address', 'uint256', 'bytes32', 'bytes32', 'bytes32', 'uint256', 'bytes32', 'bytes32'],
    [u.sender, u.nonce, keccak256(u.initCode), keccak256(u.callData), u.accountGasLimits, u.preVerificationGas, u.gasFees, keccak256(u.paymasterAndData)],
  ));
  return keccak256(c.encode(['bytes32', 'address', 'uint256'], [inner, entryPoint, chainId]));
}

/** RPC form expected by v0.7 bundlers (unpacked fields). */
export function toRpc(u) {
  const vgl = BigInt(u.accountGasLimits) >> 128n, cgl = BigInt(u.accountGasLimits) & ((1n << 128n) - 1n);
  const mpf = BigInt(u.gasFees) >> 128n, mfee = BigInt(u.gasFees) & ((1n << 128n) - 1n);
  const r = {
    sender: u.sender, nonce: toBeHex(u.nonce), callData: u.callData, signature: u.signature,
    callGasLimit: toBeHex(cgl), verificationGasLimit: toBeHex(vgl), preVerificationGas: toBeHex(u.preVerificationGas),
    maxFeePerGas: toBeHex(mfee), maxPriorityFeePerGas: toBeHex(mpf),
  };
  if (u.paymaster) {
    Object.assign(r, { paymaster: u.paymaster, paymasterVerificationGasLimit: toBeHex(u.pmVgl), paymasterPostOpGasLimit: toBeHex(u.pmPogl), paymasterData: '0x' });
  }
  return r;
}

export class GuardedClient {
  constructor(dep, { bundlerUrl } = {}) {
    this.dep = dep;
    this.provider = new JsonRpcProvider(dep.rpc, dep.chainId);
    this.bundler = new JsonRpcProvider(bundlerUrl ?? dep.bundler, dep.chainId, { batchMaxCount: 1 });
    this.account = new Contract(dep.guardedAccount, ACCOUNT_ABI, this.provider);
    this.ep = new Contract(dep.entryPoint, EP_ABI, this.provider);
  }

  async build(callData, { usePaymaster = true, callGas = 400_000n, verifGas = 300_000n, preVerif = 120_000n, feeBumpPct = 100n } = {}) {
    // rundler (QDay) asks for priority >= rundler_maxPriorityFeePerGas; maxFee must cover baseFee + priority
    const prio = (BigInt(await this.bundler.send('rundler_maxPriorityFeePerGas', [])) * (100n + feeBumpPct)) / 100n;
    const base = BigInt((await this.provider.send('eth_getBlockByNumber', ['latest', false])).baseFeePerGas ?? 0);
    const u = {
      sender: this.dep.guardedAccount,
      nonce: await this.ep.getNonce(this.dep.guardedAccount, 0),
      initCode: '0x',
      callData,
      accountGasLimits: pack128(verifGas, callGas),
      preVerificationGas: preVerif,
      gasFees: pack128(prio, prio + 2n * base + 1n),
      paymasterAndData: '0x',
      signature: '0x',
    };
    if (usePaymaster) {
      u.paymaster = this.dep.paymaster; u.pmVgl = 150_000n; u.pmPogl = 80_000n;
      u.paymasterAndData = solidityPacked(['address', 'uint128', 'uint128'], [u.paymaster, u.pmVgl, u.pmPogl]);
    }
    return u;
  }

  async sign(u, privateKey) {
    const h = userOpHash(u, this.dep.entryPoint, this.dep.chainId);
    u.signature = await new Wallet(privateKey).signMessage(getBytes(h));
    return h;
  }

  async send(u) {
    return this.sendRpc(toRpc(u));
  }

  /** Send an already signed UserOperation in RPC form (used by the x402 facilitator). */
  async sendRpc(rpcOp) {
    const hash = await this.bundler.send('eth_sendUserOperation', [rpcOp, this.dep.entryPoint]);
    for (let i = 0; i < 90; i++) {
      const rc = await this.bundler.send('eth_getUserOperationReceipt', [hash]);
      if (rc) return rc;
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`UserOp ${hash} non incluse après 3 min`);
  }

  /** The agent pays an invoice with its session key. Returns the decision read from the receipt. */
  async payInvoice({ agentId, payTo, amount, invoiceId, sessionKey, usePaymaster = true }) {
    const session = new Wallet(sessionKey).address;
    const callData = accountIface.encodeFunctionData('payInvoice', [agentId, payTo, amount, invoiceId, session]);
    const u = await this.build(callData, { usePaymaster });
    await this.sign(u, sessionKey);
    const rc = await this.send(u);
    return { ...decode(rc), userOpHash: rc.userOpHash, txHash: rc.receipt.transactionHash, success: rc.success };
  }

  async check({ agentId, payTo, amount, invoiceId }) {
    const [o, r, v] = await this.account.check(agentId, payTo, amount, invoiceId);
    return { outcome: OUTCOME[o], reason: REASON[r], verdict: VERDICT[v] };
  }
}

export function decode(rc) {
  for (const l of rc.logs ?? rc.receipt?.logs ?? []) {
    try {
      const p = accountIface.parseLog(l);
      if (p?.name === 'InvoiceDecision') {
        return { verdict: VERDICT[p.args.verdict], outcome: OUTCOME[p.args.outcome], reason: REASON[p.args.reason], pendingId: p.args.pendingId.toString() };
      }
    } catch {}
  }
  return {};
}

export const invoiceId = (s) => keccak256(solidityPacked(['string'], [s]));
