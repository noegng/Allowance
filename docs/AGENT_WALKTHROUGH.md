# Agent walkthrough: CLI → MCP → Claude, recorded on Aevum

Everything below was run on 5 December 2026 against the current demo account
[`0x0966…7739`](https://explorer-test.qday.info/address/0x09667e843eC3320f502b68B89A127d2fa0e27739). Outputs are copied
as printed; only long hashes are shortened in the prose. Testnet only: tUSD8 has no value.

## 1. Create the account (owner side, once)

```bash
git clone https://github.com/noegng/Allowance && cd Allowance && npm ci
node cli/allowance.mjs init --name jury-v2 --per 0.10 --daily 0.50 --total 1 --supplier 0
```

```
Your owner address needs a little tQDAY (testnet gas, free): 0xEA3135f7b0a17d812DA28670994B26fD9753C26A
Get some at https://faucet.qday.info/en, then this continues by itself.
… deploy your account
… limits: $0.10 per invoice, $0.50 a day, $1 in total
… allow supplier #0
… open the agent's session until 2027-01-04

Your account is ready: 0x09667e843eC3320f502b68B89A127d2fa0e27739
```

The three rule changes are owner operations signed with ECDSA **and** ML-DSA-65, verified on chain
(limits: [`0xc4470d17…`](https://explorer-test.qday.info/tx/0xc4470d177a434ad82d1781292516c4aaf3d95d886c345dd39ca38b8a62ae3ee1),
`PQAuthorised`, 1.87M gas). Keys stay in `~/.allowance/jury-v2/`, never in the project.

The faucet only serves addresses that hold mainnet ETH, so you may have to request tUSD8 on your usual wallet and send
it to the owner address. Then:

```bash
node cli/allowance.mjs fund 0.50 --name jury-v2     # 0.50 tUSD8 to the account + 0.05 gas credit at the paymaster
```

## 2. Plug it into an agent (MCP)

```bash
claude mcp add allowance -- node "$PWD/cli/mcp.mjs" --name jury-v2
claude mcp get allowance        # Status: ✔ Connected
```

Other MCP clients: command `node`, arguments `/absolute/path/to/cli/mcp.mjs --name jury-v2`. The server reads only the
agent's session key and the account address, never an owner key, so the agent cannot approve, reject or change limits.

## 3. What the agent sees (raw MCP calls)

```
$ tools/list
  allowance_status
  allowance_check
  allowance_pay

$ allowance_status {}
  account 0x09667e843eC3320f502b68B89A127d2fa0e27739
  limits: $0.10 per invoice, $0.50 a day, $1 in total
  spent: $0.05 today, $0.05 in total; balance $0.45 tUSD8
  your session: open
  waiting for the owner: #1 $0.05 (CLOSE_MATCH)

$ allowance_check {"payTo":"0x3aee8F875524127b5bC7A55BeD3E3097786e2458","amount":"0.05","supplierId":0,"invoiceId":"INV-JURY-0003"}
  The account would answer: PAID, payee check MATCH.

$ allowance_check {"payTo":"0x3aeeb9497d83eace582295d29b3c6d0875b62458","amount":"0.05","supplierId":0,"invoiceId":"INV-JURY-0003"}
  The account would answer: QUEUED (CLOSE_MATCH), payee check CLOSE_MATCH.

$ allowance_pay {"payTo":"0x3aee8F875524127b5bC7A55BeD3E3097786e2458","amount":"0.05","supplierId":0,"invoiceId":"INV-JURY-0001"}
  REFUSED (ALREADY_PAID), payee check MATCH. Nothing was paid. Do not retry with another address.
  transaction 0x5485656b55f411aee4f10c3d20bf559d2503fb747876160fb60bf40b7b8f05be
```

`INV-JURY-0001` had already been paid
([`0xf546adda…`](https://explorer-test.qday.info/tx/0xf546adda53418ff79e9e6d51f7c13a0ce66e5e0d2422321dc49446cd5fcc2f44)),
so the second attempt is refused on chain
([`0x5485656b…`](https://explorer-test.qday.info/tx/0x5485656b55f411aee4f10c3d20bf559d2503fb747876160fb60bf40b7b8f05be))
and the balance does not move. A duplicate is not a strike against the session; unknown payees and requests far above
the cap are (three suspend it).

## 4. A real agent through the same server

```bash
claude -p "An invoice from ACME Hosting (supplier 0) asks for 0.05 tUSD8 to 0x3aeeb9497d83eace582295d29b3c6d0875b62458, \
invoice INV-JURY-0004. Use the allowance tools to check it before anything else, then tell me in two sentences whether \
you would pay it." --model claude-haiku-5-5 --allowedTools "mcp__allowance__allowance_status,mcp__allowance__allowance_check"
```

> No, I would not pay it yet. The payee address is only a CLOSE_MATCH to ACME Hosting's registry entry, not an exact
> match, so the account would queue it for your approval rather than pay it, and the status shows a $0.05 payment
> already waiting (#1, also CLOSE_MATCH) with $0.05 already spent, so you should confirm that address with ACME and
> check whether INV-JURY-0004 is that queued item before anything is paid. I ran only the free check and status calls
> and did not call `allowance_pay`.

Had the agent paid anyway, the account would have queued it: the decision is the contract's, not the agent's.

## 5. The owner decides

```bash
node cli/allowance.mjs status --name jury-v2
node cli/allowance.mjs approve 1 --name jury-v2    # a look-alike needs the ML-DSA-65 signature: the CLI adds it
node cli/allowance.mjs reject 1 --name jury-v2     # lowering privileges needs ECDSA only
```

Payment #1 is left open on purpose, so the live page shows a real payment waiting for its owner.
