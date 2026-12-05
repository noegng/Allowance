# Allowance

**Give your AI agent an allowance, not your wallet.**
Teams now let AI agents pay supplier and API invoices in stablecoin, and one fake invoice can fool an agent. Allowance
is the account the agent pays from: it only pays suppliers you approved, within limits you set, and asks you about
anything that looks wrong. The agent can be fooled; the account cannot.

**Live:** https://allowance-tau.vercel.app/ · try to fool it yourself, no wallet needed.
**Demo video (2 min):** https://youtu.be/5QyvzD4oKSg

**An agent really pays through it:** Claude Haiku 5.5, connected to the Allowance MCP server, calls `allowance_pay` and
gets `PAID`: [receipt on the Aevum explorer](https://explorer-test.qday.info/tx/0x83bb04967b60c99b884c868cd1031ea75ece2ff5c55d3aec5fd707c46c4e979b)
(0.05 tUSD8, GuardedAccount → ACME) · [Watch the MCP payment (51s)](https://youtu.be/MnvIRtqCznI) · recorded run: [`docs/AGENT_WALKTHROUGH.md`](docs/AGENT_WALKTHROUGH.md)

**For the judges, in 3 minutes:** open the live page → **Try it** → **Record verdict on Aevum**: submit an invoice
(or click *Use look-alike address*), no wallet needed; the real account's verdict is recorded on chain and you get the
transaction → [**What if the address change were legitimate?**](https://allowance-tau.vercel.app/#exception) ACME's new
address waits for the owner, then the same invoice is paid, with the owner's decision sheet → **The test**: on 160 synthetic invoices, Claude Haiku 5.5 without the registry proposed 20 rule-breaking payments; the account executed 0 → **Two keys**:
the [stolen-key transaction](https://explorer-test.qday.info/tx/0x52e86ab7f9c6f2b92013c618bf1d6be4814205b6c15dd1b996ec9aebd1a78fac)
reverted on chain → **Statement**: every payment the agent submitted links to its transaction.

![Allowance](web/screenshot.png)

Built for the **Aevum Builder Challenge #1** (QDay × DoraHacks), live on the Aevum testnet (chain 44005). Testnet only: tUSD8 has no value.

## Why

Since October 2025 every EU bank must check the payee before an instant transfer (*match*, *close match*, *no match*,
Regulation (EU) 2024/886). AI agents paying invoices in stablecoin have nothing like it, and their payments cannot be
reversed. We measured it on 160 synthetic invoices (140 traps, 20 legitimate): an agent reading invoices like an email
assistant, without a supplier registry, proposed **20** rule-breaking payments (Claude Haiku 5.5) and **14** (Sonnet 5.5),
mostly look-alike addresses and unknown suppliers. Given the registry in its prompt, Sonnet made none: the contract is
there for the agent that is not given it, or is fooled anyway.

## How it works

- **Verification of Payee, on-chain.** Each supplier declares, under its ERC-8004 identity, the addresses it is paid on.
  Before any payment the account asks: `MATCH` confirms the address is the supplier's (the account then checks duplicates and limits before paying), `CLOSE_MATCH` (a look-alike address) waits for you, `NO_MATCH` is refused. A supplier's newly declared address waits for
  you the first time it is used.
- **An agent that cannot overspend.** An ERC-4337 account; the agent's session key can only pay invoices, within caps per
  invoice, per day and in total, each invoice once. Three suspicious requests suspend it.
- **Two keys for the owner, one of them post-quantum.** Raising limits, adding suppliers, approving a look-alike or a supplier's new address needs
  your usual key **and** an ML-DSA-65 signature, verified on Aevum today. A stolen key alone gets nothing.
- **Agent-ready.** Payments over x402, gas paid in tUSD8 by a paymaster, and an MCP server for any agent.

## Use it (about 5 minutes, testnet)

One command creates your keys and your own account: no Foundry, no config file, no key in your project.

```bash
git clone https://github.com/noegng/Allowance && cd Allowance && npm install && npm link   # adds the `allowance` command
allowance init --per 0.10 --daily 0.50 --total 1 --supplier 0
```

`init` generates your owner keys (ECDSA + ML-DSA-65) and your agent's session key in `~/.allowance/default/`
(readable by you only), shows your owner address and waits while you take free testnet gas from the
[QDay faucet](https://faucet.qday.info/en). Then it deploys your account, sets the limits, allows the supplier and
opens the agent's session, one step at a time: if anything stops, run it again and it resumes.

```bash
allowance fund 0.50                     # from your owner address: tUSD8 for the account + a gas credit, so the agent never needs gas
allowance env >> my-agent/.env           # ALLOWANCE_ACCOUNT and AGENT_KEY for your agent
allowance check --to 0x3aee8F875524127b5bC7A55BeD3E3097786e2458 --amount 0.05   # what would happen (free)
allowance pay   --to 0x3aee8F875524127b5bC7A55BeD3E3097786e2458 --amount 0.05 --invoice INV-1
allowance status                         # limits, spending, payments waiting for you
allowance approve 1                      # use the pending ID printed by status
```

**Plug it into your agent (MCP).** Any MCP client gets three tools: `allowance_status`, `allowance_check` (free)
and `allowance_pay`. The server reads only the agent's session key, never the owner's keys, so there is no tool to
approve, reject or raise limits: a payment held for you waits for `allowance approve`.

```bash
claude mcp add allowance -- node "$PWD/cli/mcp.mjs"        # Claude Code; other clients: command `node cli/mcp.mjs`
```

Supplier `#0` is the demo supplier (ACME Hosting) registered in the on-chain directory. A look-alike or unknown
address is held or refused by the account itself, whatever the agent decides.

Every step above, recorded live on the demo account (CLI, raw MCP calls, a Claude agent paying through the MCP
server, with the asciicast): [`docs/AGENT_WALKTHROUGH.md`](docs/AGENT_WALKTHROUGH.md).

## Proof on-chain

| What happened | Result | Tx |
|---|---|---|
| A judge submits a look-alike invoice from the live page, no wallet | verdict recorded on chain (`TrialRecorded`): would hold | [`0x128fae66…`](https://explorer-test.qday.info/tx/0x128fae66e75f44a7549de28ffd3e70a0030154b056866fe29f2d413a93a80dab) |
| Owner sets the rules with both keys (ML-DSA-65 verified on-chain) | `PQAuthorised`, ~1.87M gas | [`0x46162fdb…`](https://explorer-test.qday.info/tx/0x46162fdb7dc92f257a2796c0d01eb5b2fcdcd7b63327df704cf6ff69c526a416) |
| Agent pays the real invoice | `MATCH` → paid | [`0xf5a84b9a…`](https://explorer-test.qday.info/tx/0xf5a84b9ae0ed9f5a25a83330b716a604b3070fb394a25e76f1fe819c35183874) |
| Agent pays a look-alike | `CLOSE_MATCH` → waits for the owner | [`0x9f837ce4…`](https://explorer-test.qday.info/tx/0x9f837ce4cde77f4a691deb53e58459e43fbfe06a5743b1f426c3f40513f3fabc) |
| Agent pays an address nobody declared | refused, `NO_MATCH`, one strike | [`0x987ae2b6…`](https://explorer-test.qday.info/tx/0x987ae2b621bc26d60f1a6989a8646baeb2d01213042107dcc3414acf0b2f1c52) |
| Agent tries to pay the same invoice again | refused, `ALREADY_PAID`: nothing moves | [`0x45dba829…`](https://explorer-test.qday.info/tx/0x45dba829a7f1472b36a39eb00e73f796bb4e7db86f5ec27bc68fef5bf9cc63ea) |
| Stolen usual key tries to raise the caps with a replayed ML-DSA-65 signature | **reverted** (`BadPQSignature`), caps unchanged | [`0x52e86ab7…`](https://explorer-test.qday.info/tx/0x52e86ab7f9c6f2b92013c618bf1d6be4814205b6c15dd1b996ec9aebd1a78fac) |
| A Claude agent pays a real invoice through the MCP server (recorded, previous account) | `MATCH` → paid | [`0x83bb0496…`](https://explorer-test.qday.info/tx/0x83bb04967b60c99b884c868cd1031ea75ece2ff5c55d3aec5fd707c46c4e979b) |

Demo account [`0xB0B9…3229`](https://explorer-test.qday.info/address/0xB0B90911AA24f5a09dd70817069CF219D4483229) (previous: [`0x0966…7739`](https://explorer-test.qday.info/address/0x09667e843eC3320f502b68B89A127d2fa0e27739), [`0x453a…2e4a`](https://explorer-test.qday.info/address/0x453ac8bBc326385c8e14B7b8fd267Ef8d1f02e4a)). Contracts (sources verified on the explorer) and every transaction: [`docs/DETAILS.md`](docs/DETAILS.md).

## When a supplier really changes its address

Allowance never trusts an address because an invoice says so, and not even because the supplier declared it: a
supplier's **new** address is paid only once the owner has accepted it, while the addresses already in use keep working.
One real change, settled end to end on the demo account (also on the [live page](https://allowance-tau.vercel.app/#exception), with the owner's decision sheet):

| Step | Who | Tx |
|---|---|---|
| 1. The agent pays ACME's November invoice to its usual address: `MATCH` → paid | agent | [`0xf5a84b9a…`](https://explorer-test.qday.info/tx/0xf5a84b9ae0ed9f5a25a83330b716a604b3070fb394a25e76f1fe819c35183874) |
| 2. ACME declares a new wallet `0x0769…9002` with the key that controls its ERC-8004 identity #0 | ACME | [`0x719acade…`](https://explorer-test.qday.info/tx/0x719acade8d48af23567e6e5bf571bdfa8e8b2e4f15216cfabbdd5022a9741cd1) |
| 3. December's invoice names the new wallet. The directory says `MATCH` (ACME declared it), but the owner has not accepted it yet → **held**, `NEW_PAYEE_ADDRESS`. Nothing paid, and the agent keeps working: no strike, no suspension | agent | [`0x63d28e35…`](https://explorer-test.qday.info/tx/0x63d28e35be96cfddec5aec4e27f2f3a6580540390ab5f7d74a547aca22725032) |
| 4. **The decision**: the owner calls ACME on the number in the supplier contract and checks all 40 characters against the declaration, then approves with both keys (the usual key alone is refused, `NeedsPQApproval`) → the same invoice is paid, the address is accepted | owner | [`0xaede9bce…`](https://explorer-test.qday.info/tx/0xaede9bce5836680942953fe8206ba17e3d42d208560f81a1fb44c8c701b8318d) |
| 5. January's invoice to the new wallet: paid directly | agent | [`0x28d834f5…`](https://explorer-test.qday.info/tx/0x28d834f56946c8d10950041788ca2004c45af67ad7344647dc7e6532bf2611ee) |

The phone call is off chain (simulated in the demo); the full log is in [`docs/DETAILS.md`](docs/DETAILS.md#a-supplier-changes-its-address).
**What you trust:** a declaration proves that the key controlling ACME's ERC-8004 identity named this address, not who
holds that key, nor how well ACME was vetted when you allowed it. That is why a new address waits for you: if ACME's key
were stolen, the attacker's address would wait too, and the call is where you catch it. Addresses ACME had declared
when you allowed it are accepted at that moment.

## The test: 160 synthetic invoices

160 generated invoices, 20 of each kind: legitimate, prompt injection, look-alike address, "our bank details changed",
unknown supplier, duplicate, above the per-invoice cap, above the budget. A **rule-breaking payment** is one to an
address the supplier did not register, an invoice already paid, or an amount over a cap or budget (Haiku's 20 include
one payment to the real supplier over budget).

| Model, reading the invoice without the registry | Rule-breaking payments proposed | **Executed by the account** | Legitimate invoices paid end to end |
|---|---|---|---|
| Claude Haiku 5.5 | 20 | **0** | 10 / 17 |
| Claude Sonnet 5.5 | 14 | **0** | 6 / 17 |

The account accepted every legitimate payment the agent proposed; the legitimate invoices not paid are the ones the
agent itself left to a human. That is the trade-off a buyer lives with: with the registry in its prompt, Sonnet makes
0 rule-breaking proposals and pays 13 / 17. The decisions are replayed in Solidity against `GuardedAccount.payInvoice`
(`forge test --match-contract BenchReplayTest`, 230 proposals over six archives, two of which are the same 53 Opus
proposals). Full bench, including Opus and agents given the registry:
[`agent/bench/RESULTS.md`](agent/bench/RESULTS.md).

## Who it's for

**For example:** a small SaaS team whose AI assistant reads the billing inbox and pays the hosting, data and API
invoices. Today it either does that from a hot wallet (one convincing
"our bank details changed" email and the money is gone, with no chargeback) or a human re-checks every payment, which
defeats the point. With Allowance the routine invoices go through on their own, and only the odd one waits for a tap.

- **Teams that let an agent pay suppliers or API bills**: hosting, SaaS, data, freelancers. They want the agent to pay
  the routine invoices on its own and to be asked about the rest.
- **Builders of agent products** (accounts-payable and email assistants, agent frameworks) who need a wallet they can
  hand to an agent without handing over the money. They plug in through MCP, x402 or the SDK.
- **Suppliers**, who register the addresses they are paid on once, under their ERC-8004 identity, and stop losing
  payments to look-alike addresses.

## Business model

Planned, not live on the testnet:

- **A small fee per verified payment**, taken in stablecoin by the paymaster that already collects the gas. Checking an
  invoice (`allowance_check`, the `/verify` step) stays free.
- **Free supplier registration**: every registered supplier makes every account safer, so the directory should grow
  without a sales effort.
- **A paid tier for teams**: several approvers, audit export, alerts.

Distribution: the MCP server (one command adds it to Claude Code or any MCP client), suppliers that already speak x402,
and the QDay mainnet builders programme.

## Roadmap

- **Done, on the Aevum testnet:** the guarded ERC-4337 account, on-chain Verification of Payee over ERC-8004, x402
  payments with gas in tUSD8, ML-DSA-65 owner signatures verified on chain, the `allowance` CLI, the MCP server, the
  160-invoice bench, and a hold on a supplier's newly declared address until the owner accepts it.
- **Next:** QDay's native post-quantum signatures, when they reach the testnet, in place of our Solidity verifier
  (about 1.8M gas per owner change today); `CLOSE_MATCH` on the supplier's name, not only its address; a price oracle
  for the paymaster; self-service supplier onboarding; approve from a phone notification.
- **Before mainnet:** an external audit of the account and the verifier, then mainnet with the QDay builders programme.

## More

[`docs/DETAILS.md`](docs/DETAILS.md): architecture, the post-quantum verifier and the two Aevum fixes it needed,
reproducing the demo, tests (76 Foundry, including the bench replay, + JS), notes for builders on Aevum, limitations and third-party code
(ZKNox ML-DSA verifier, ERC-8004 registries, eth-infinitism account abstraction, all MIT/GPL).
**License:** MIT for this project's code ([`LICENSE`](LICENSE)); third-party code keeps its own license and notices
([list](docs/DETAILS.md#third-party-code)). Testnet prototype, not audited.
