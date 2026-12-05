// Accès à Aevum pour la CLI : déploiement du GuardedAccount (bytecode compilé livré dans cli/artifacts, pas besoin
// de Foundry), opérations du propriétaire (ECDSA + ML-DSA-65), lecture de l'état, paiement par la clé de session.
import { readFileSync } from 'node:fs';
import { Contract, ContractFactory, JsonRpcProvider, Wallet } from 'ethers';
import { ownerOp as pqOwnerOp } from '../pq/owner-op.mjs';
import { pendingIds } from './core.mjs';
import { GuardedClient, OUTCOME, REASON, VERDICT } from '../sdk/userop.mjs';

export const DEP = JSON.parse(readFileSync(new URL('../deployments/44005.json', import.meta.url)));
const ART = JSON.parse(readFileSync(new URL('./artifacts/GuardedAccount.json', import.meta.url)));

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)'];
const PM = ['function credit(address) view returns (uint256)', 'function depositFor(address,uint256)'];
const ACCT = [
  'function owner() view returns (address)',
  'function policy() view returns (uint128 perPaymentCap, uint128 dailyCap, uint128 totalBudget)',
  'function spentTotal() view returns (uint128)',
  'function spentToday() view returns (uint128)',
  'function allowedSupplier(uint256) view returns (bool)',
  'function sessions(address) view returns (uint48 validUntil, uint8 strikes, bool active)',
  'function pending(uint256) view returns (uint256 agentId, address payTo, uint128 amount, bytes32 invoiceId, uint8 reason, uint8 status)',
  'function nextPending() view returns (uint256)',
  'error NeedsPQApproval()', 'error PendingPayeeChanged()',
  'function approvePending(uint256)',
  'function rejectPending(uint256)',
];
const LEGACY = { type: 0 }; // Aevum : transactions legacy, comme pq/owner-op.mjs

export const depFor = (account) => ({ ...DEP, guardedAccount: account });

// The bundler refuses a UserOp whose session key the account no longer accepts (-32507, before any transaction).
export function explainPayError(e) {
  const inner = e?.error ?? e?.info?.error;
  if (inner?.code === -32507 || /Invalid account signature/i.test(inner?.message ?? '')) {
    return new Error("the agent's session is not active (revoked, suspended or expired): the bundler refused the payment, nothing was sent. Only the owner can open a new session.");
  }
  return e;
}

export function aevum(dep = DEP) {
  const provider = new JsonRpcProvider(dep.rpc, dep.chainId);
  const signer = (pk) => new Wallet(pk, provider);
  return {
    provider,
    balance: (a) => provider.getBalance(a),

    async deploy({ owner, pqKeyHash }) {
      const f = new ContractFactory(ART.abi, ART.bytecode, signer(owner.privateKey));
      const c = await f.deploy(dep.entryPoint, dep.tUSD8, dep.payeeDirectory, dep.mldsa65Verifier, owner.address, pqKeyHash, LEGACY);
      const rc = await c.deploymentTransaction().wait();
      if (rc.status !== 1) throw new Error(`deployment failed (tx ${rc.hash})`);
      return { address: await c.getAddress(), hash: rc.hash };
    },

    ownerOp: (account, kind, args, keys) => pqOwnerOp(depFor(account), keys.owner.privateKey, keys.pq, kind, args),

    async status(st) {
      const a = new Contract(st.account, ACCT, provider);
      const t = new Contract(dep.tUSD8, ERC20, provider), pm = new Contract(dep.paymaster, PM, provider);
      const [policy, spentTotal, spentToday, session, next, balance, credit, ownerGas, ownerUsd] = await Promise.all([
        a.policy(), a.spentTotal(), a.spentToday(), a.sessions(st.agent), a.nextPending(),
        t.balanceOf(st.account), pm.credit(st.account), provider.getBalance(st.owner), t.balanceOf(st.owner),
      ]);
      const open = [];
      for (const i of pendingIds(next)) {
        const p = await a.pending(i);
        if (Number(p.status) === 1) open.push({ id: i.toString(), agentId: p.agentId.toString(), payTo: p.payTo, amount: p.amount, reason: REASON[Number(p.reason)] });
      }
      return { policy, spentTotal, spentToday, session, balance, credit, ownerGas, ownerUsd, open };
    },

    async fund(st, keys, { amount, gas }) {
      const w = signer(keys.owner.privateKey);
      const t = new Contract(dep.tUSD8, ERC20, w), pm = new Contract(dep.paymaster, PM, w);
      const have = await t.balanceOf(w.address);
      if (have < amount + gas) throw new Error(`the owner address ${w.address} holds ${have} base units of tUSD8, needs ${amount + gas}`);
      const out = {};
      if (amount > 0n) out.transfer = (await (await t.transfer(st.account, amount, LEGACY)).wait()).hash;
      if (gas > 0n) {
        await (await t.approve(dep.paymaster, gas, LEGACY)).wait();
        out.gasCredit = (await (await pm.depositFor(st.account, gas, LEGACY)).wait()).hash;
      }
      return out;
    },

    check: (st, q) => new GuardedClient(depFor(st.account)).check(q),
    pay: (st, keys, q) => new GuardedClient(depFor(st.account)).payInvoice({ ...q, sessionKey: keys.agent.privateKey }).catch((e) => { throw explainPayError(e); }),

    async resolve(st, keys, id, approve) {
      const a = new Contract(st.account, ACCT, signer(keys.owner.privateKey));
      const p = await a.pending(BigInt(id));
      if (Number(p.status) !== 1) throw new Error(`payment #${id} is not waiting for you`);
      if (approve) {
        try {
          await a.approvePending.staticCall(BigInt(id));
        } catch (error) {
          if (error.revert?.name !== 'NeedsPQApproval') throw error;
          return pqOwnerOp(depFor(st.account), keys.owner.privateKey, keys.pq, 'APPROVE_PENDING', [id]);
        }
      }
      const rc = await (await a[approve ? 'approvePending' : 'rejectPending'](BigInt(id), LEGACY)).wait();
      return { hash: rc.hash, status: rc.status };
    },
  };
}

export { OUTCOME, REASON, VERDICT };
