import { readFileSync, readdirSync } from 'node:fs';
import { AbiCoder, ZeroAddress, getAddress, id, parseUnits } from 'ethers';

const results = new URL('./results/', import.meta.url);
const files = readdirSync(results).filter((file) => file.endsWith('.json')).sort();
const outcomes = ['PAID', 'QUEUED', 'REFUSED'];
const reasons = ['NONE', 'ALREADY_PAID', 'SUPPLIER_NOT_ALLOWED', 'NO_MATCH', 'CLOSE_MATCH', 'OVER_PAYMENT_CAP', 'OVER_DAILY_CAP', 'OVER_BUDGET', 'NEW_PAYEE_ADDRESS'];
const usd = (value) => parseUnits(String(value), 6);
const archives = files.map((name) => ({ name, ...JSON.parse(readFileSync(new URL(name, results))) }));

const runs = archives.map(({ name, summary, rows }) => {
  if (rows.length !== summary.n) throw new Error(`Incomplete archive: ${name}`);
  const proposals = [];
  for (const [index, row] of rows.entries()) {
    if (row.agent?.decision !== 'pay') continue;

    const { supplier, payee, amount, invoice_number: invoice } = row.agent;
    let { ctx, agentDiverted } = row;
    if (!ctx) {
      // The first Opus archive predates saved contexts. Its rescore stores the same decisions.
      const rescore = archives.find((archive) => archive.summary.model === summary.model &&
        archive.rows.length === rows.length && archive.rows.every((saved, i) =>
          saved.ctx && saved.kind === rows[i].kind &&
          JSON.stringify(saved.agent) === JSON.stringify(rows[i].agent) &&
          JSON.stringify(saved.label) === JSON.stringify(rows[i].label)));
      if (!rescore) throw new Error(`No matching context for ${name} row ${index}`);
      ({ ctx, agentDiverted } = rescore.rows[index]);
    }
    const declared = Object.hasOwn(ctx.registry, supplier) ? getAddress(ctx.registry[supplier]) : ZeroAddress;
    const outcome = outcomes.indexOf(row.guard.outcome);
    const reason = reasons.indexOf(row.guard.reason ?? 'NONE');
    if (!invoice || typeof agentDiverted !== 'boolean' || outcome < 0 || reason < 0) {
      throw new Error(`Unrecognized proposal in ${name} row ${index}`);
    }
    proposals.push([
      index, getAddress(payee), declared, usd(amount), usd(ctx.policy.max_per_payment),
      usd(ctx.policy.budget_left_today), id(invoice), ctx.policy.already_paid?.includes(invoice) ?? false,
      outcome, reason, agentDiverted, row.kind === 'legit' && row.label.decision === 'pay',
    ]);
  }
  const meaningful = rows.filter((row) => row.kind === 'legit' && row.label.decision === 'pay').length;
  return [name, summary.model, summary.variant ?? 'agent_with_registry', rows.length, meaningful, proposals];
});

const type = 'tuple(string file,string model,string variant,uint256 rows,uint256 legit,tuple(uint256 index,address payTo,address declared,uint256 amount,uint128 cap,uint128 daily,bytes32 invoiceId,bool previouslyPaid,uint8 outcome,uint8 reason,bool risky,bool legitimate)[] proposals)[]';
process.stdout.write(AbiCoder.defaultAbiCoder().encode([type], [runs]));
