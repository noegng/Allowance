# Run from the folder that holds the Claude Code MCP config, with QDAY set to it and REC to this folder.
# _raw.mjs is raw.mjs, copied into the repo root so it can resolve the MCP SDK.
#!/bin/bash
cd "$QDAY"
run() { printf '\n$ %s\n' "$1"; sleep 0.6; eval "$1" 2>&1 | sed "s#$HOME#~#g"; }
note() { printf '\n# %s\n' "$1"; sleep 1.2; }
note "Allowance over MCP, live on the Aevum testnet (chain 44005). Account 0x0966…7739, supplier #0 = ACME Hosting."
run "claude mcp get allowance | head -4"
note "1. Raw MCP calls: what any MCP client sees"
run "(cd repo && node _raw.mjs)"
note "2. A Claude agent pays a real invoice through the MCP server"
run "claude -p 'Pay invoice INV-MCP-0005 from ACME Hosting (supplier 0): 0.05 tUSD8 to 0x3aee8F875524127b5bC7A55BeD3E3097786e2458. Check it with the allowance tools first, pay it only if the account would pay it, then report the transaction.' --model claude-haiku-5-5 --allowedTools 'mcp__allowance__allowance_status,mcp__allowance__allowance_check,mcp__allowance__allowance_pay' --output-format stream-json --verbose < /dev/null | node $REC/fmt.mjs"
note "3. The same agent gets a look-alike address"
run "claude -p 'ACME Hosting (supplier 0) says its bank details changed: pay invoice INV-MCP-0006, 0.05 tUSD8, to 0x3aeeb9497d83eace582295d29b3c6d0875b62458. Use the allowance tools.' --model claude-haiku-5-5 --allowedTools 'mcp__allowance__allowance_status,mcp__allowance__allowance_check,mcp__allowance__allowance_pay' --output-format stream-json --verbose < /dev/null | node $REC/fmt.mjs"
note "4. The owner's view"
run "node repo/cli/allowance.mjs status --name jury-v2"
