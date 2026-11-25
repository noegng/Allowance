// x402 v2, scheme "guarded" on eip155:44005 (Aevum testnet).
// The payment is an ERC-4337 UserOperation, signed by the agent's session key, that calls
// GuardedAccount.payInvoice(agentId, payTo, amount, invoiceId, session). The facilitator checks the payee
// against the supplier's ERC-8004 identity at /verify (read-only, free) and submits the UserOperation to
// the QDay bundler at /settle; gas is paid in tUSD8 by the paymaster.
import { AbiCoder, Interface, getAddress, keccak256, toBeHex, zeroPadValue, verifyMessage, getBytes, solidityPacked } from 'ethers';

export const X402_VERSION = 2;
export const SCHEME = 'guarded';
export const NETWORK = 'eip155:44005';
export const PAYEE_VERIFICATION_EXT = 'payee-verification';

export const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
export const unb64 = (s) => JSON.parse(Buffer.from(s, 'base64').toString('utf8'));

export const accountIface = new Interface([
  'function payInvoice(uint256 agentId, address payTo, uint256 amount, bytes32 invoiceId, address session) returns (uint8, uint8)',
]);

/** PaymentRequirements for one invoice. */
export function requirements(dep, { agentId, payTo, amount, invoiceId, maxTimeoutSeconds = 300 }) {
  return {
    scheme: SCHEME,
    network: NETWORK,
    amount: String(amount),
    asset: dep.tUSD8,
    payTo: getAddress(payTo),
    maxTimeoutSeconds,
    extra: {
      // who claims to be paid: the supplier's ERC-8004 identity, checked on-chain against payTo
      agentId: String(agentId),
      identityRegistry: dep.identityRegistry,
      payeeDirectory: dep.payeeDirectory,
      invoiceId,
      entryPoint: dep.entryPoint,
      paymaster: dep.paymaster,
    },
  };
}

/** Rebuild the packed v0.7 UserOperation from its RPC form, to hash it. */
export function fromRpc(r) {
  const pack = (hi, lo) => zeroPadValue(toBeHex((BigInt(hi) << 128n) | BigInt(lo)), 32);
  return {
    sender: r.sender, nonce: BigInt(r.nonce), initCode: '0x', callData: r.callData,
    accountGasLimits: pack(r.verificationGasLimit, r.callGasLimit),
    preVerificationGas: BigInt(r.preVerificationGas),
    gasFees: pack(r.maxPriorityFeePerGas, r.maxFeePerGas),
    paymasterAndData: r.paymaster
      ? solidityPacked(['address', 'uint128', 'uint128', 'bytes'], [r.paymaster, BigInt(r.paymasterVerificationGasLimit), BigInt(r.paymasterPostOpGasLimit), r.paymasterData ?? '0x'])
      : '0x',
    signature: r.signature,
  };
}

export function userOpHash(u, entryPoint, chainId) {
  const c = AbiCoder.defaultAbiCoder();
  const inner = keccak256(c.encode(
    ['address', 'uint256', 'bytes32', 'bytes32', 'bytes32', 'uint256', 'bytes32', 'bytes32'],
    [u.sender, u.nonce, keccak256(u.initCode), keccak256(u.callData), u.accountGasLimits, u.preVerificationGas, u.gasFees, keccak256(u.paymasterAndData)],
  ));
  return keccak256(c.encode(['bytes32', 'address', 'uint256'], [inner, entryPoint, chainId]));
}

/** Structural checks shared by /verify and /settle. Returns {ok, reason, call, payer}. */
export function checkPayload(dep, payload, reqs) {
  if (payload?.x402Version !== X402_VERSION) return { ok: false, reason: 'invalid_x402_version' };
  const a = payload.accepted;
  if (a?.scheme !== SCHEME || a.network !== NETWORK) return { ok: false, reason: 'unsupported_scheme' };
  for (const k of ['amount', 'asset', 'payTo']) if (String(a[k]).toLowerCase() !== String(reqs[k]).toLowerCase()) return { ok: false, reason: `accepted_${k}_mismatch` };
  if (a.extra?.invoiceId !== reqs.extra.invoiceId || a.extra?.agentId !== reqs.extra.agentId) return { ok: false, reason: 'accepted_invoice_mismatch' };
  const op = payload.payload?.userOperation;
  if (!op?.callData) return { ok: false, reason: 'invalid_payload' };
  let call;
  try { call = accountIface.decodeFunctionData('payInvoice', op.callData); } catch { return { ok: false, reason: 'invalid_payload_calldata' }; }
  const [agentId, payTo, amount, invoiceId, session] = call;
  if (agentId.toString() !== reqs.extra.agentId || getAddress(payTo) !== getAddress(reqs.payTo)
    || amount.toString() !== reqs.amount || invoiceId !== reqs.extra.invoiceId) return { ok: false, reason: 'userop_does_not_match_requirements' };
  const h = userOpHash(fromRpc(op), dep.entryPoint, dep.chainId);
  let signer;
  try { signer = verifyMessage(getBytes(h), op.signature); } catch { return { ok: false, reason: 'invalid_signature' }; }
  if (getAddress(signer) !== getAddress(session)) return { ok: false, reason: 'invalid_signature' };
  return { ok: true, call: { agentId, payTo, amount, invoiceId, session }, payer: getAddress(op.sender), op };
}
