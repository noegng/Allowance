import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, symlinkSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('..', import.meta.url));
const INIT = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n';

// The MCP server must answer however the client spells its path: through a symlink, or with a space in it.
function answers(script) {
  const home = mkdtempSync(join(tmpdir(), 'allowance-entry-'));
  mkdirSync(join(home, 'default'));
  writeFileSync(join(home, 'default', 'agent.json'), JSON.stringify({ address: '0x4c6c9CD4b59276251981f2f3521cbCf277fcb362', privateKey: '0x' + '11'.repeat(32) }));
  writeFileSync(join(home, 'default', 'account.json'), JSON.stringify({ account: '0x925bA11E306e23C2d52a48B0E61D07A24CBf6080', done: ['session'] }));
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script], { env: { ...process.env, ALLOWANCE_HOME: home }, cwd: tmpdir() });
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (out.includes('"serverInfo"')) { p.kill(); resolve(true); } });
    p.on('exit', () => resolve(out.includes('"serverInfo"')));
    p.stdin.write(INIT);
    setTimeout(() => { p.kill(); }, 5000);
  });
}

for (const [label, dirName] of [['a symlinked folder', 'link'], ['a folder with a space', 'my link']]) {
  test(`mcp.mjs answers when started through ${label}`, async () => {
    const base = mkdtempSync(join(tmpdir(), 'allowance-path-'));
    symlinkSync(CLI, join(base, dirName));
    assert.equal(await answers(join(base, dirName, 'mcp.mjs')), true);
  });
}
