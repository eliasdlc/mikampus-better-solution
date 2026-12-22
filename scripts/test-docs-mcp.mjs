// The tool list of docs/mcp.md against the tools the server registers.
// A student reads that page before turning on a lane that writes on their
// enrollment: a missing tool, an invented one, or one that writes and does not
// say so is a defect, not wording.
//
// The names come from an in-memory server with its three lanes on, never from a
// copied list, so a new tool breaks this test until it has its row.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-docs-mcp-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const PAGE = 'docs/mcp.md';
// Names shaped like a tool that the page quotes and are not one.
// Permission area keys look like tool names too.
const { AREA_KEYS } = await import('../src/shared/permissions.ts');
const NOT_TOOLS = new Set(['action_log', ...AREA_KEYS]);
const LANES = {
  '## Lo que puede leer': 'read',
  '### El carril de escritura': 'write',
  '### El carril de acción': 'action',
};

// A tool row opens with a name in backticks; its lane is the heading above it.
function documentedTools(section) {
  const rows = [];
  let lane = null;
  for (const line of section.split('\n')) {
    if (/^#{2,3} /.test(line)) lane = LANES[line.trim()] ?? null;
    const name = line.match(/^\| `([a-z_]+)` \|/)?.[1];
    if (!name) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    rows.push({ name, lane, what: cells[1] ?? '', writes: cells[2] ?? null });
  }
  return rows;
}

const { db } = await import('../src/db.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { createMcpServer, registerActions, registerWrites } = await import('../src/mcp/server.js');

try {
  const server = createMcpServer({ allowActions: true, allowWrites: true });
  const writeNames = new Set(await registerWrites(server));
  const actionNames = new Set(await registerActions(server));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-docs-mcp', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const { tools } = await client.listTools();
  await client.close();
  await server.close();

  const registered = new Map(
    tools.map((tool) => [
      tool.name,
      {
        lane: writeNames.has(tool.name) ? 'write' : actionNames.has(tool.name) ? 'action' : 'read',
        readOnly: tool.annotations?.readOnlyHint === true,
      },
    ])
  );
  const section = await readFile(path.join(root, PAGE), 'utf8');
  const rows = documentedTools(section);
  const documented = new Set(rows.map((row) => row.name));

  const missing = [...registered.keys()].filter((name) => !documented.has(name));
  assert.deepEqual(missing, [], `${PAGE}: falta la fila de ${missing.join(', ')}. Agrégala en la tabla de su carril.`);

  // In the prose too: an old name in a paragraph misleads as much as in a row.
  const quoted = [...section.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]);
  const invented = [...new Set([...documented, ...quoted])].filter((name) => !registered.has(name) && !NOT_TOOLS.has(name));
  assert.deepEqual(invented, [], `${PAGE}: ${invented.join(', ')} no existe en src/mcp. Quítala o corrige el nombre.`);

  assert.equal(rows.length, documented.size, `${PAGE}: una herramienta tiene más de una fila`);

  for (const row of rows) {
    const tool = registered.get(row.name);
    assert.equal(row.lane, tool.lane, `${PAGE}: ${row.name} es del carril "${tool.lane}" y está en la tabla de "${row.lane}"`);
    assert.ok(row.what, `${PAGE}: ${row.name} no dice qué hace`);
    // Reading tables have no "Escribe en" column: none of them writes.
    const saysReadOnly = row.lane === 'read' ? row.writes === null : row.writes === 'Nada';
    assert.equal(
      saysReadOnly,
      tool.readOnly,
      `${PAGE}: ${row.name} tiene readOnlyHint ${tool.readOnly} y la columna "Escribe en" dice "${row.writes ?? '(sin columna)'}"`
    );
  }

  console.log(`✓ docs/mcp.md y MCP: ${registered.size} herramientas, las mismas en los dos`);
} finally {
  db.close();
  await rm(dir, { recursive: true, force: true });
}
