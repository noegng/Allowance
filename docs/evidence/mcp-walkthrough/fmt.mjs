// claude -p --output-format stream-json → readable lines: tool calls, tool results, final answer
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  let m; try { m = JSON.parse(line); } catch { continue; }
  if (m.type === 'assistant') for (const b of m.message.content) {
    if (b.type === 'tool_use' && b.name !== 'ToolSearch') console.log(`  [agent] calls ${b.name.replace('mcp__allowance__', '')} ${JSON.stringify(b.input)}`);
    if (b.type === 'text' && b.text.trim()) console.log(`  [agent] ${b.text.trim()}`);
  }
  if (m.type === 'user') for (const b of m.message.content ?? []) if (b.type === 'tool_result') {
    const t = Array.isArray(b.content) ? b.content.map((x) => x.text).join('\n') : String(b.content);
    if (t.trim() && !t.includes('tool_reference')) console.log(t.trim().replace(/^/gm, '  [account] '));
  }
}
