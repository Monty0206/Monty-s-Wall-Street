#!/usr/bin/env node
// Starts both MCP servers over stdio and lists their tools: a quick "is the desk wired up" check.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFileSync } from 'node:fs';

const { mcpServers } = JSON.parse(readFileSync(new URL('../.mcp.json', import.meta.url)));
let failed = false;
for (const [name, cfg] of Object.entries(mcpServers)) {
  const client = new Client({ name: 'desk-check', version: '0.0.0' });
  try {
    await client.connect(new StdioClientTransport({ command: cfg.command, args: cfg.args, stderr: 'ignore' }));
    const { tools } = await client.listTools();
    console.log(`✔ ${name}: ${tools.length} tools`);
    if (name === 'monty-bridge') {
      const res = await client.callTool({ name: 'desk_status', arguments: {} });
      console.log(res.content[0].text);
    }
  } catch (e) {
    failed = true;
    console.log(`✘ ${name}: ${e.message}`);
  } finally {
    await client.close().catch(() => {});
  }
}
process.exit(failed ? 1 : 0);
