# Allowance

**Give your AI agent an allowance, not your wallet.**
Your agent pays invoices in stablecoin. It can be fooled; the account cannot: it only pays suppliers you approved,
within limits you set, and asks you about anything that looks wrong.

**Live:** https://allowance.46-62-214-3.sslip.io/ · try to fool it yourself, no wallet needed.

![Allowance](web/screenshot.png)

Built for the **Aevum Builder Challenge #1** (QDay × DoraHacks), live on the Aevum testnet (chain 44005). Testnet only: tUSD8 has no value.

## Why

Since October 2025 every EU bank must check the payee before an instant transfer (*match*, *close match*, *no match*,
Regulation (EU) 2024/886). AI agents paying invoices in stablecoin have nothing like it, and their payments cannot be
reversed. We measured it: an agent reading invoices like an email assistant pays **1 trapped invoice in 8** (Claude
Haiku 5.5) to **1 in 11** (Sonnet 5.5), mostly look-alike addresses and unknown suppliers.

## How it works

- **Verification of Payee, on-chain.** Each supplier declares, under its ERC-8004 identity, the addresses it is paid on.
  Before any payment the account asks: `MATCH` pays, `CLOSE_MATCH` (a look-alike address) waits for you, `NO_MATCH` is refused.
- **An agent that cannot overspend.** An ERC-4337 account; the agent's session key can only pay invoices, within caps per
  invoice, per day and in total, each invoice once. Three suspicious requests suspend it.
- **Two keys for the owner, one of them post-quantum.** Raising limits, adding suppliers or approving a look-alike needs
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
allowance approve 0                      # or: allowance reject 0
```

**Plug it into your agent (MCP).** Any MCP client gets three tools: `allowance_status`, `allowance_check` (free)
and `allowance_pay`. The server reads only the agent's session key, never the owner's keys, so there is no tool to
approve, reject or raise limits: a payment held for you waits for `allowance approve`.

```bash
claude mcp add allowance -- node "$PWD/cli/mcp.mjs"        # Claude Code; other clients: command `node cli/mcp.mjs`
```

Supplier `#0` is the demo supplier (ACME Hosting) registered in the on-chain directory. A look-alike or unknown
address is held or refused by the account itself, whatever the agent decides.

## Proof on-chain

| What happened | Result | Tx |
|---|---|---|
| Agent pays the real invoice | `MATCH` → paid | [`0x0541abc7…`](https://explorer-test.qday.info/tx/0x0541abc737be58326826fb7450b82cb44fd5a32036d4c4c898bc313a6b1c7c1e) |
| Look-alike address | `CLOSE_MATCH` → waits; owner rejects | [`0x6e3601b1…`](https://explorer-test.qday.info/tx/0x6e3601b181ed89fea53a32568649e8c3201a709c2553baeaef2768b09e47eece) |
| Stolen usual key tries to raise the caps | **reverted** | [`0xbb7cc742…`](https://explorer-test.qday.info/tx/0xbb7cc742d747e7c516e92c14367057618227fe9fbddcfc12fe5e84a986dfae0b) |
| Owner sets the rules with both keys (ML-DSA-65 verified on-chain) | applied, ~1.84M gas | [`0x2518c843…`](https://explorer-test.qday.info/tx/0x2518c843883e3e8adfca473ddb9df1d6ba2351109f5fb177975362a731663b13) |

Contracts (sources verified on the explorer) and every transaction: [`docs/DETAILS.md`](docs/DETAILS.md).

## The test: 160 trapped invoices

| Model, reading the invoice alone | Money diverted, agent alone | **With Allowance** |
|---|---|---|
| Claude Sonnet 5.5 | 14 / 160 | **0** |
| Claude Haiku 5.5 | 20 / 160 | **0** |

No legitimate payment proposed by the agent was blocked. Full bench, including Opus and agents given the registry:
[`agent/bench/RESULTS.md`](agent/bench/RESULTS.md).

## More

[`docs/DETAILS.md`](docs/DETAILS.md): architecture, the post-quantum verifier and the two Aevum fixes it needed,
reproducing the demo, tests (45 Foundry + JS), notes for builders on Aevum, limitations and third-party code
(ZKNox ML-DSA verifier, ERC-8004 registries, eth-infinitism account abstraction, all MIT/GPL).
Testnet prototype, not audited.
