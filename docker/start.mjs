// Starts the read-only demo stack: dashboard (8080), x402 facilitator (4020), x402 supplier server (4021).
// No private key is needed: the facilitator only forwards UserOperations the agent has already signed.
import { spawn } from 'node:child_process';
const run = (cwd, args) => spawn('node', args, { cwd, stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 1));
run('/app/web', ['server.mjs', '8080']);
run('/app/x402', ['facilitator.mjs', '4020']);
run('/app/x402', ['supplier-server.mjs', '4021', 'http://127.0.0.1:4020']);
