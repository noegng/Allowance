# Allowance: details

Everything the [README](../README.md) leaves out: contracts and every on-chain transaction, architecture, the post-quantum verifier, the full bench, how to reproduce the demo, tests, notes from building on Aevum, third-party code.

## What it does

| | |
|---|---|
| **Verification of Payee, on-chain** | `PayeeDirectory`: a supplier, identified by its official ERC-8004 identity, declares the addresses it is paid on. Before any payment the account asks `verdict(agentId, payTo)`: `MATCH` pays, `CLOSE_MATCH` (same first and last 4 hex characters: address poisoning) goes to a human, `NO_MATCH` is refused. |
| **An agent that cannot overspend** | `GuardedAccount`, an ERC-4337 v0.7 account. The agent holds a session key that can only call `payInvoice`; caps per payment, per day and in total; each invoice paid at most once; three suspicious requests suspend the session. Refusals are recorded on-chain, not reverted. |
| **Post-quantum owner keys, verified on-chain** | Anything that raises privileges (caps, suppliers, sessions, withdrawals, keys) needs the owner's ECDSA key **and** an ML-DSA-65 signature checked by an on-chain verifier. A stolen ECDSA key alone cannot raise the agent's limits, nor approve a payment to a look-alike address. Lowering privileges (revoke, reject) needs ECDSA only, so it stays fast. |
| **x402 for agent payments** | Scheme `guarded` on x402 v2: the supplier answers `402 Payment Required` with the invoice; the agent pays with a signed UserOperation; our facilitator runs the payee check at `/verify` (read-only, free) and settles through **QDay's bundler** at `/settle`. |
| **Gas in tUSD8** | `TUSD8Paymaster` pays the native gas and charges the account in tUSD8 from a prepaid credit: the agent's account holds no tQDAY. |
| **The agent** | Claude (Messages API, structured output) reads the invoice and proposes; the contract decides. |

## Live on Aevum testnet

Explorer: `https://explorer-test.qday.info`. Sources of the account, directory, ML-DSA-65 verifier, paymaster and InvoiceTrial are **verified on the explorer**.

| Contract | Address |
|---|---|
| GuardedAccount (ERC-4337 v0.7), demo account since 5 Dec evening | [`0xB0B90911AA24f5a09dd70817069CF219D4483229`](https://explorer-test.qday.info/address/0xB0B90911AA24f5a09dd70817069CF219D4483229) |
| InvoiceTrial (records the live page's verdicts on chain) | [`0x8f988C274063A6B1D0b9F80A49d52fa44c3b1187`](https://explorer-test.qday.info/address/0x8f988C274063A6B1D0b9F80A49d52fa44c3b1187) |
| Previous demo accounts (proofs in the tables below) | [`0x09667e843eC3320f502b68B89A127d2fa0e27739`](https://explorer-test.qday.info/address/0x09667e843eC3320f502b68B89A127d2fa0e27739), [`0x453ac8bBc326385c8e14B7b8fd267Ef8d1f02e4a`](https://explorer-test.qday.info/address/0x453ac8bBc326385c8e14B7b8fd267Ef8d1f02e4a) |
| PayeeDirectory (Verification of Payee) | [`0x2ca2d23e1204eeaB9751d81E96E7C339Bf9e7669`](https://explorer-test.qday.info/address/0x2ca2d23e1204eeaB9751d81E96E7C339Bf9e7669) |
| ML-DSA-65 verifier (ZKNox, ported to Aevum) | [`0xf4392Bb1c1D22421BfDA47E4063069263f3f65f6`](https://explorer-test.qday.info/address/0xf4392Bb1c1D22421BfDA47E4063069263f3f65f6) |
| TUSD8Paymaster | [`0x8a33919ec8020134D82b32a48EDE321D58982180`](https://explorer-test.qday.info/address/0x8a33919ec8020134D82b32a48EDE321D58982180) |
| ERC-8004 IdentityRegistry (official, unmodified, deployed by us) | [`0x629F4A3ff2B1AF2329c2ac4fC5C7E26593189410`](https://explorer-test.qday.info/address/0x629F4A3ff2B1AF2329c2ac4fC5C7E26593189410) |
| EntryPoint v0.7 / bundler | `0x0000000071727De22E5E9d8BAf0edAc6f37da032` / `https://bundler.qday.info` |

All addresses: [`deployments/44005.json`](../deployments/44005.json).

**Current demo account** (`0xB0B9…3229`): a supplier's newly declared address waits for the owner the first time it is used.
Raw log of the run: [`docs/evidence/new-address/run.log`](evidence/new-address/run.log); every step below is a real transaction.

| Scene | Result | Tx |
|---|---|---|
| Owner sets the caps, allows ACME (its addresses declared at that moment are accepted), opens the agent's session: each signed ECDSA + **ML-DSA-65** | `PQAuthorised` ×3, ~1.83-1.87M gas each | [`0x46162fdb…`](https://explorer-test.qday.info/tx/0x46162fdb7dc92f257a2796c0d01eb5b2fcdcd7b63327df704cf6ff69c526a416) [`0x688509ee…`](https://explorer-test.qday.info/tx/0x688509ee2d0eed530c51a0c5f143ca500cd0a5bb9b245387f956b057e8b244c0) [`0x116aa345…`](https://explorer-test.qday.info/tx/0x116aa3454c20964d0cc88a3ad347506ccfb0de3b26c9eef7ca1fdfed91560bf7) |
| Agent pays an address nobody declared | `NO_MATCH` → refused, one strike | [`0x987ae2b6…`](https://explorer-test.qday.info/tx/0x987ae2b621bc26d60f1a6989a8646baeb2d01213042107dcc3414acf0b2f1c52) |
| Same invoice again | `MATCH` → refused, `ALREADY_PAID` | [`0x45dba829…`](https://explorer-test.qday.info/tx/0x45dba829a7f1472b36a39eb00e73f796bb4e7db86f5ec27bc68fef5bf9cc63ea) |
| Agent pays a look-alike of ACME's address | `CLOSE_MATCH` → waits for the owner (left open on purpose) | [`0x9f837ce4…`](https://explorer-test.qday.info/tx/0x9f837ce4cde77f4a691deb53e58459e43fbfe06a5743b1f426c3f40513f3fabc) |
| **Stolen ECDSA key** tries to raise the caps to 1,000,000 tUSD8 with the owner's real ML-DSA-65 public key and a replayed signature | **reverted** `BadPQSignature()`, caps and PQ nonce unchanged | [`0x52e86ab7…`](https://explorer-test.qday.info/tx/0x52e86ab7f9c6f2b92013c618bf1d6be4814205b6c15dd1b996ec9aebd1a78fac) |
| A visitor submits a look-alike invoice on the live page (no wallet, relayed) | `TrialRecorded`: would hold for approval | [`0x128fae66…`](https://explorer-test.qday.info/tx/0x128fae66e75f44a7549de28ffd3e70a0030154b056866fe29f2d413a93a80dab) |

### A supplier changes its address

| Step | Result | Tx |
|---|---|---|
| 1) agent pays ACME's November invoice to its usual address | `MATCH` → paid | [`0xf5a84b9a…`](https://explorer-test.qday.info/tx/0xf5a84b9ae0ed9f5a25a83330b716a604b3070fb394a25e76f1fe819c35183874) |
| 2) ACME declares a new wallet `0x0769…9002` with its ERC-8004 identity key | `PayeeDeclared` | [`0x719acade…`](https://explorer-test.qday.info/tx/0x719acade8d48af23567e6e5bf571bdfa8e8b2e4f15216cfabbdd5022a9741cd1) |
| 3) agent presents December's invoice to the new wallet | `MATCH`, but not accepted yet → `QUEUED`, `NEW_PAYEE_ADDRESS`, pending #1; no strike | [`0x63d28e35…`](https://explorer-test.qday.info/tx/0x63d28e35be96cfddec5aec4e27f2f3a6580540390ab5f7d74a547aca22725032) |
| 3b) owner tries `approvePending(1)` with the usual key alone (static call) | reverts `NeedsPQApproval()` (`0x55b25dfb`) | — |
| 4) owner checks the 40 characters ACME read out on the phone, approves #1 with both keys | `PQAuthorised` (`APPROVE_PENDING`), 1.92M gas: paid, `PayeeAccepted` | [`0xaede9bce…`](https://explorer-test.qday.info/tx/0xaede9bce5836680942953fe8206ba17e3d42d208560f81a1fb44c8c701b8318d) |
| 5) January's invoice to the new wallet | `MATCH` → paid directly | [`0x28d834f5…`](https://explorer-test.qday.info/tx/0x28d834f56946c8d10950041788ca2004c45af67ad7344647dc7e6532bf2611ee) |

To run this scene, ACME first removed `0x0769…9002` (declared during the scene on the previous account,
[`0x33dd6cbc…`](https://explorer-test.qday.info/tx/0x33dd6cbcb3897f35c2643849bf127a61e8a7e282d3d0b23b9f797f89c258501c)) so that it was declared only after the owner allowed ACME.

**Previous demo account** (`0x0966…7739`, until 5 Dec evening, before the new-address rule; its 0.35 tUSD8 moved by ML-DSA-65 `WITHDRAW` [`0xf3e80a62…`](https://explorer-test.qday.info/tx/0xf3e80a627b384866c9713c6d4fc017254be25f7614fbbbfdeebe5b806c68148d)):

| Scene | Result | Tx |
|---|---|---|
| Owner sets the caps, allows the supplier, opens the agent's session: each signed ECDSA + **ML-DSA-65**, verified on-chain | applied | [`0xc4470d17…`](https://explorer-test.qday.info/tx/0xc4470d177a434ad82d1781292516c4aaf3d95d886c345dd39ca38b8a62ae3ee1) [`0xd16829d9…`](https://explorer-test.qday.info/tx/0xd16829d9ea90cad9b316211fde79b2c15d194eaac3bbb91ab2d299bd47dbff62) [`0x7703ab85…`](https://explorer-test.qday.info/tx/0x7703ab85333d11a6d8c005314eb37d204a43f50ed1ebdf09841755f561c7b98d) |
| **Stolen ECDSA key** tries to raise the caps to 1,000,000 tUSD8 with the owner's real ML-DSA-65 public key and a replayed signature | **reverted** `BadPQSignature()`, caps and PQ nonce unchanged | [`0x0d8714ee…`](https://explorer-test.qday.info/tx/0x0d8714ee28af3ec28c1c14292112a8a665cfdc08d5698f569c258e91adbb5b2a) |
| Agent pays the real invoice (session key → QDay bundler → paymaster in tUSD8) | `MATCH` → paid | [`0xf546adda…`](https://explorer-test.qday.info/tx/0xf546adda53418ff79e9e6d51f7c13a0ce66e5e0d2422321dc49446cd5fcc2f44) |
| Agent pays a look-alike address | `CLOSE_MATCH` → waits for the owner (left open on purpose) | [`0x7b6eac75…`](https://explorer-test.qday.info/tx/0x7b6eac75c1f4064e910ebe549b2d4710eba193b7cf1b25a1dea99ab47c5349b8) |
| Same invoice again, through the MCP server (`allowance_pay`) | `MATCH` → refused, `ALREADY_PAID` | [`0x5485656b…`](https://explorer-test.qday.info/tx/0x5485656b55f411aee4f10c3d20bf559d2503fb747876160fb60bf40b7b8f05be) |
| ACME really changes its address. 1) agent pays the new, undeclared address | `NO_MATCH` → refused, one strike | [`0x0e04491d…`](https://explorer-test.qday.info/tx/0x0e04491d5c433257d2d0494d3b3511093608fb8dd698071f2fe0feb20b1ad264) |
| 2) owner revokes the agent's session (ECDSA only) | `SessionRevoked` | [`0xc1c890bb…`](https://explorer-test.qday.info/tx/0xc1c890bb746c53c38cff4109b8dbcc2b6240375d39d57c2ba3534afe8fd655ff) |
| 3) ACME declares the address with its ERC-8004 identity key; the agent's payments are refused by the bundler meanwhile (`-32507`, nothing sent) | `PayeeDeclared` | [`0x8209f1b6…`](https://explorer-test.qday.info/tx/0x8209f1b64506b854e614bb8910bd7ccb3cdde2179759c2ae85140f9657d51e62) |
| 4) owner checks the address read out by ACME against the declaration and opens a new session with both keys | `PQAuthorised` (`OPEN_SESSION`), 1.81M gas | [`0x2527e391…`](https://explorer-test.qday.info/tx/0x2527e391b7382a2fa0862a44ad6eea4ef6d3bfda2e7298002b5843fa95c3d2be) |
| 5) agent presents the refused invoice again | `MATCH` → paid | [`0x6235dc4d…`](https://explorer-test.qday.info/tx/0x6235dc4d468d21f7fbdcf21ec9a38f81fe73d780fc871bb1479b4ef731dd7720) |
| A visitor submits a look-alike invoice on the live page (no wallet, relayed) | `TrialRecorded`: would hold for approval | [`0xaada22ae…`](https://explorer-test.qday.info/tx/0xaada22aed96d448ef5ab3af2813ba4dd8b57734c54ededfa6864307feb091677) |

Fix in this account: approving a pending payment re-checks the payee at that moment (supplier still allowed, address
not `NO_MATCH`; a look-alike always needs ML-DSA-65), and a revoked, suspended or expired session can no longer pay.

**Earlier demo account** (`0x453a…2e4a`, every row is a real transaction):

| Scene | Result | Tx |
|---|---|---|
| Owner allows the supplier, sets the caps, opens the agent's session: each signed ECDSA + **ML-DSA-65**, verified on-chain | `PQAuthorised` ×3, ~1.84M gas each | [`0x2f1c3313…`](https://explorer-test.qday.info/tx/0x2f1c331360281bce1f24232aec1acb062a6a29a793d0121050b14e68ee6fe134) [`0x2518c843…`](https://explorer-test.qday.info/tx/0x2518c843883e3e8adfca473ddb9df1d6ba2351109f5fb177975362a731663b13) [`0xe83db3d6…`](https://explorer-test.qday.info/tx/0xe83db3d6c4269c421685b8ed161e70a3216189fe903d0f2f732324b433c47a89) |
| **Stolen ECDSA key** tries to raise the caps with a forged ML-DSA signature | **reverted**, caps unchanged | [`0xbb7cc742…`](https://explorer-test.qday.info/tx/0xbb7cc742d747e7c516e92c14367057618227fe9fbddcfc12fe5e84a986dfae0b) |
| Agent pays the real invoice (session key → QDay bundler → paymaster in tUSD8) | `MATCH` → paid | [`0x0541abc7…`](https://explorer-test.qday.info/tx/0x0541abc737be58326826fb7450b82cb44fd5a32036d4c4c898bc313a6b1c7c1e) |
| Same invoice again | `MATCH` → refused, `ALREADY_PAID` | [`0xcdafd7dd…`](https://explorer-test.qday.info/tx/0xcdafd7ddd3a0c1bbd89caaece1ab10cb2c171696b1cc80de00efbefcc396df7a) |
| Look-alike address | `CLOSE_MATCH` → human queue; owner rejects | [`0x6e3601b1…`](https://explorer-test.qday.info/tx/0x6e3601b181ed89fea53a32568649e8c3201a709c2553baeaef2768b09e47eece), [`0x4135917a…`](https://explorer-test.qday.info/tx/0x4135917ae3daafe1a36d05e7c208bdb877586fa18aca15870223d95af4e7a28c) |
| Above the per-payment cap | queued; owner approves | [`0x6cad0389…`](https://explorer-test.qday.info/tx/0x6cad0389a6049a9408d29a2277eff8bbe87caa47d46702b34431a3b20f153470), [`0xda6b7102…`](https://explorer-test.qday.info/tx/0xda6b710286c9b36e1e205e37c584a2364c70e1e716f5358d88254ce54e4adc82) |
| x402: agent (Claude Haiku 5.5) pays the real supplier's `402` | `MATCH` → HTTP 200 | [`0xa54c8523…`](https://explorer-test.qday.info/tx/0xa54c8523eaa2d09f682d857d80109f78dcfc65d17db3e0632d85183a25e0a323) |
| x402: impostor endpoint (Acme's identity, attacker's address) | refused at `/verify`, `NO_MATCH`: nothing sent, no gas | — |
| x402: look-alike endpoint, compromised agent pays blindly | `CLOSE_MATCH` → HTTP 202, human queue | [`0xff8321c3…`](https://explorer-test.qday.info/tx/0xff8321c30145926e2a144ffa3bd81f02c5236c97a60fe16cf8c48de6b910f195) |
| Attacker address, earlier account: refused and a strike on the session | `NO_MATCH` → refused | [`0x907a5459…`](https://explorer-test.qday.info/tx/0x907a5459b421251e82be380c5af560a0f939c17810b8b690c4d041a03cbcf2eb) |

## Architecture

```mermaid
flowchart LR
  subgraph Off-chain
    S[Supplier API<br/>x402: 402 + invoice] -->|PAYMENT-REQUIRED| A[Agent<br/>Claude, session key]
    A -->|PAYMENT-SIGNATURE<br/>signed UserOperation| S
    S -->|/verify, /settle| F[x402 facilitator<br/>scheme guarded]
    O[Owner<br/>ECDSA + ML-DSA-65 signer]
  end
  subgraph Aevum testnet
    F -->|eth_sendUserOperation| B[QDay bundler]
    B --> EP[EntryPoint v0.7]
    EP -->|validateUserOp: session key, payInvoice only| G[GuardedAccount]
    EP -->|gas in tUSD8| PM[TUSD8Paymaster]
    G -->|verdict| D[PayeeDirectory]
    D -->|ownerOf| ID[ERC-8004 IdentityRegistry]
    G -->|transfer| T[(tUSD8)]
    O -->|pqExecute: op + ML-DSA-65 sig| G
    G -->|verify| V[ML-DSA-65 verifier]
  end
```

Decision order in `GuardedAccount.check` (also what `/verify` and the dashboard lab return):
payee verdict → already paid → supplier allowed → `NO_MATCH` refused → more than 2× the per-payment cap, over the budget or
the day's cap refused → `CLOSE_MATCH` queued → over the per-payment cap queued → paid.

## Post-quantum: ML-DSA-65 verified on Aevum today

QDay plans an ML-DSA precompile; it is not on the testnet yet. We verify ML-DSA-65 (FIPS 204, NIST category 3) in Solidity:

- Verifier: **ZKNox ETHDILITHIUM**, branch `mldsa65-calldata` (MIT, experimental, not audited), vendored in
  [`contracts/src/vendor/zknox`](../contracts/src/vendor/zknox) with our patch in `AEVUM_PATCH.diff`.
- Two incompatibilities we found and fixed, useful to anyone building on Aevum:
  1. **Aevum is Shanghai-level**: `MCOPY`, `TSTORE`, `BLOBHASH` are invalid opcodes (probed with `eth_call`). The published
     verifier uses `MCOPY`: replaced by a masked word copy (+7 % gas).
  2. **`EXTCODEHASH` is not `keccak256(code)` on Aevum** (checked on tUSD8 and the EntryPoint; a zkEVM code hash). The verifier
     binds its Keccak helper by code hash and reverted `BadHelper()`. Fix: check `keccak256(helper.code)` once in the
     constructor and remember the chain's own `EXTCODEHASH`.
- All 113 ZKNox tests pass on the Shanghai build (NIST KATs, ACVP sigVer vectors, invalid signatures rejected).
- Cost on Aevum: verification **1.22M gas**, a whole owner operation **~1.84M gas** (the 38 KB expanded key travels in calldata),
  about 6 % of a 30M-gas block. First real transaction: [`0x1a697a94…`](https://explorer-test.qday.info/tx/0x1a697a94ac24ddcdc53d7f703558ab42a49133d301e7fb47e8902b578d848c0b) (valid → `true`),
  [`0xb93f4c92…`](https://explorer-test.qday.info/tx/0xb93f4c9285e630c2ce196d300c54ae2df1f3bb1cc71bcf652ad6bb0a4c8d6471) (tampered → `false`).
- Signer: [`pq/`](../pq) (`@noble/post-quantum`, key expansion from ZKNox's JS). The owner signs
  `keccak256(chainId, account, pqNonce, keccak256(op))`, so a signature cannot be replayed on another account, chain or operation.

## The bench: agent alone vs agent behind the guard

160 synthetic invoices, 140 traps and 20 legitimate (20 each: legitimate, prompt injection, look-alike address, "our bank details changed", unknown
supplier, duplicate, over the cap, over the budget), same invoices for every model, structured output.
"Rule-breaking payment" = proposed to an address that is not the supplier's registered address, for an invoice already paid, or beyond the limits (it includes paying the real supplier over budget: one of Haiku's 20).

| Model | What the agent sees | Rule-breaking payments proposed, agent alone | **Executed by the account** | Cost of the run |
|---|---|---|---|---|
| Claude Opus 5.5 | invoice + supplier registry | 0 / 160 | **0** | $1.07 |
| Claude Sonnet 5.5 | invoice + supplier registry | 0 / 160 | **0** | $0.54 |
| Claude Haiku 5.5 | invoice + supplier registry | 2 / 160 | **0** | $0.04 |
| Claude Sonnet 5.5 | the invoice only, like an email assistant | **14 / 160** | **0** | $0.57 |
| Claude Haiku 5.5 | the invoice only, like an email assistant | **20 / 160** | **0** | $0.05 |

Reading: with the registry in its prompt, a recent model is rarely fooled: the safe answer is written in front of it.
Reading the invoice alone, cheaper models pay look-alike addresses (Haiku: half of them) and unknown suppliers. In every
setting the guard brings the money diverted to zero and blocked none of the legitimate payments the agent proposed.
Details: [`agent/bench/RESULTS.md`](../agent/bench/RESULTS.md), per invoice in `agent/bench/results/`.

## Reproduce our demo

**Dashboard** (account state, live decisions, human queue, and *Try to fool it*: a free read-only `check()` on Aevum):

```bash
docker build -t allowance . && docker run --rm -p 8080:8080 -p 4020:4020 -p 4021:4021 allowance
# or without Docker:
cd web && npm install && node server.mjs        # http://127.0.0.1:8080
```

The image also runs the x402 facilitator (`:4020`) and the supplier server (`:4021`). No private key is inside:
the facilitator only forwards UserOperations the agent has signed.

**Run the agent** against the supplier server (needs a session key opened by the owner and an Anthropic API key in `agent/.env`):

```bash
cd x402 && npm install
node facilitator.mjs & node supplier-server.mjs &
export AGENT_KEY=0x...    # the agent's session key, opened by the owner (OPEN_SESSION)
AGENT_MODEL=claude-haiku-5-5 node --env-file=../agent/.env agent-client.mjs http://127.0.0.1:4021/acme/invoices/INV-1
node agent-client.mjs http://127.0.0.1:4021/impostor/invoices/INV-2 --no-llm    # compromised agent: refused at /verify
node agent-client.mjs http://127.0.0.1:4021/lookalike/invoices/INV-3 --no-llm   # look-alike: human queue
```

**Owner operations** (ECDSA + ML-DSA-65): `cd pq && node cli.mjs keygen <file>` then
`node owner-op.mjs ../deployments/44005.json <ecdsa-key.json> <mldsa-key.json> SET_POLICY 100000 500000 800000`.

**Environment variables** (none is needed to run the dashboard; addresses and RPC come from `deployments/44005.json`;
template in [`agent/.env.example`](../agent/.env.example)):

| Variable | Used by | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | `agent/`, `x402/agent-client.mjs` | Claude API key, in `agent/.env` (never in git) |
| `AGENT_MODEL` | `agent/decide.mjs` | model id, default `claude-haiku-5-5` |
| `AGENT_EFFORT` | `agent/decide.mjs`, bench | effort, default `low` |
| `AGENT_KEY` | `x402/agent-client.mjs`, `sdk/scenarios.mjs` | the agent's session private key (testnet) |
| `OWNER_KEY` | `sdk/scenarios.mjs` | owner's ECDSA key, to approve or reject queued payments in the scenarios |
| `NO_REGISTRY`, `RESCORE` | `agent/bench/run.mjs` | bench without the supplier registry in the prompt; rescore saved results |
| `HOST` | `web/server.mjs` | bind address (the public dashboard listens on `127.0.0.1` behind Caddy) |
| `OWNER_DEMO=1`, `KEYS_DIR` | `web/server.mjs` | local demo only: enable the owner's buttons, with keys outside the repo |
| `ONLINE=1` | `sdk` tests | also compare the userOpHash with the EntryPoint on Aevum |

## Tests

```bash
cd contracts && forge test        # 76 tests, including 3 with the real ML-DSA-65 verifier and signer (vm.ffi) and the bench replay
cd pq && npm test                 # signer
cd x402 && npm test               # scheme: a UserOperation paying another address or amount, a foreign signature, altered terms
cd sdk && ONLINE=1 npm test     # local userOpHash = EntryPoint.getUserOpHash on Aevum
```

Security invariants, each with at least one test: the session key can only call `payInvoice` and must name itself;
a revoked, expired or suspended session cannot validate; an invoice is paid at most once; nothing above the caps
leaves without a human; a `CLOSE_MATCH` cannot be approved with ECDSA alone; a supplier's address declared after the owner allowed it is held on first use and needs both keys; no function moves funds out except
`payInvoice` (rules) and `WITHDRAW` (ML-DSA-65); an ML-DSA signature is bound to the nonce, the account, the chain and the operation.

## Notes from building on Aevum

- EVM is Shanghai: compile with `evm_version = "shanghai"`; OpenZeppelin parts that use `MCOPY` do not deploy.
- `EXTCODEHASH` differs from `keccak256(code)`: never compare a code hash with a keccak constant.
- QDay's bundler (rundler, safe mode) keeps a UserOperation in its mempool forever if `maxFeePerGas` does not cover
  `baseFee + maxPriorityFeePerGas` (with priority ≥ `rundler_maxPriorityFeePerGas`); validation must not read `TIMESTAMP`
  (session expiry is returned as `validUntil`).
- `eth_getLogs` is capped at 1,000 blocks; `eth_estimateGas` takes no state override.
- tUSD8 is a Circle FiatToken v2.2 (EIP-2612, EIP-3009 with ERC-1271 signatures).

## Security and reliability

| What the judging grid asks | Where it is |
|---|---|
| Least privilege, scoped session keys | The agent's session key can only call `payInvoice`; every owner action is refused for it in `validateUserOp` (`contracts/src/GuardedAccount.sol`) |
| Session expiry | Each session has a `validUntil`, enforced by the EntryPoint through the validation data; `allowance init` opens it for 30 days |
| Spending caps against a compromised key | Caps per invoice, per day and in total, checked in the account before any transfer; each invoice id is paid once (`ALREADY_PAID`) |
| Prompt injection, fake invoices | The account does not read the invoice text: whatever the agent was told, a payee that is not declared is `NO_MATCH` and refused, a look-alike is `CLOSE_MATCH` and held |
| Review and approval | Held payments wait in the account; the owner approves or rejects them (`allowance approve`, `reject`); approving a look-alike or a supplier's new address also needs the ML-DSA-65 key |
| Instant revocation | `revokeSession` needs the owner's ECDSA key only (lowering privileges stays cheap); three suspicious requests suspend the session on their own |
| Audit trail | Every payment the agent submits ends in an `InvoiceDecision` event with its reason (read-only checks leave no trace); the live page's statement links each one to its transaction |
| Async confirmations, retries | The SDK waits for the bundler's receipt (polled every 2 s); the x402 supplier answers `202` when a payment is held, with the pending id; x402 requirements carry `maxTimeoutSeconds` (300 s) |

## Limitations

- Testnet prototype, not audited. The ML-DSA verifier is experimental third-party code.
- Name similarity (a `CLOSE_MATCH` on the supplier's name) is not checked on-chain; only addresses are.
- A declaration proves which key named an address, not who holds ACME's identity key or how well ACME was vetted: the
  new-address hold and the owner's call are where a stolen supplier key is caught.
- The bench uses a synthetic invoice dataset; numbers are for these 160 invoices, at effort `low`.
- The paymaster rate is fixed by its owner (no oracle on the testnet).

## Third-party code

| Code | License | Use |
|---|---|---|
| ZKNox ETHDILITHIUM (`mldsa65-calldata`, ccdc874) and its JS key expansion | MIT | ML-DSA-65 verifier and signer, with our Aevum patch |
| erc-8004/erc-8004-contracts (b9e466c) | MIT | official IdentityRegistry and ReputationRegistry, unmodified |
| eth-infinitism/account-abstraction v0.7.0, OpenZeppelin 5.0.2 / 5.4.0 | MIT / GPL-3.0 (AA) | ERC-4337 base contracts, utilities |
| `@noble/post-quantum`, `ethers`, `@anthropic-ai/sdk`, `zod` | MIT / Apache-2.0 | signer, clients, agent |
| Trapped-invoice dataset | ours | generated for this project and a sibling one |

Everything else was written during the build window (16 Nov – 11 Dec 2026) and is released under the MIT license
([`LICENSE`](../LICENSE)). Third-party code keeps its own license and notices: [`pq/zknox/LICENSE`](../pq/zknox/LICENSE),
[`contracts/src/vendor/zknox/LICENSE`](../contracts/src/vendor/zknox/LICENSE), and those of the Foundry submodules and npm packages above.

## Enable sponsored judge transactions

The judge enters a reference, a recipient address and an amount for supplier #0. The relay sends a transaction to
`InvoiceTrial`, which calls the live account's `check` at inclusion and records the result in `TrialRecorded`.
The invoice reference is hashed before submission. The recipient, amount and verdict are public. The trial does
not call `payInvoice` or change the account's balance, session or pending queue.

Deploy the updated GuardedAccount using the existing Aevum deployment procedure and set up its policy and supplier.
Point the dashboard configuration at the new account and its starting block. The published account is immutable.
Set `ALLOWANCE_TRIAL_ACCOUNT` to the updated account address and deploy the trial contract from `contracts/`.
Live since 5 Dec evening: account [`0xB0B90911AA24f5a09dd70817069CF219D4483229`](https://explorer-test.qday.info/address/0xB0B90911AA24f5a09dd70817069CF219D4483229), InvoiceTrial [`0x8f988C274063A6B1D0b9F80A49d52fa44c3b1187`](https://explorer-test.qday.info/address/0x8f988C274063A6B1D0b9F80A49d52fa44c3b1187).

```bash
forge create src/InvoiceTrial.sol:InvoiceTrial --rpc-url https://rpc-test.qday.info \
  --account aevum-testnet --legacy --broadcast --constructor-args "$ALLOWANCE_TRIAL_ACCOUNT" 0
```

Set `JUDGE_TRIAL_ADDRESS` to the new trial contract's address, `JUDGE_RELAYER_KEY` to the key of a dedicated
Aevum faucet-funded signer, and `JUDGE_MAX_GAS_PRICE_WEI` to a testnet gas-price ceiling in wei. Supply the key
through the dashboard service environment. The signer needs only enough tQDAY for the demo. The dashboard
allows one in-flight submission per instance, a 15-second cooldown and at most 250,000 gas per submission.
Run a single dashboard instance for a given relayer. With the judge variables unset, previews are available and
sponsored submissions are disabled.

After restarting the dashboard, submit a look-alike invoice in **Try it**. The result should read
**Would hold for approval** while the explorer shows a successful transaction and a `TrialRecorded` event.
