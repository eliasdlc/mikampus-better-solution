// La lista de herramientas MCP del README contra las que el servidor registra.
// El README es lo que lee un estudiante antes de encender un carril que escribe
// en su matrícula: una herramienta que falta, una inventada o una que escribe y
// no lo dice es un error, no un detalle de redacción.
//
// Los nombres salen de un servidor en memoria con los tres carriles puestos, no
// de una lista copiada acá, así que una herramienta nueva rompe este test hasta
// que tenga su fila.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-readme-mcp-'));
process.env.MIKAMPUS_DB = path.join(dir, 'test.db');
process.env.MIKAMPUS_DATA_DIR = dir;
process.env.MIKAMPUS_SILENT = '1';

const SECTION = '## Tu agente de IA (MCP)';
// Nombres con forma de herramienta que el README cita y no lo son.
// Permission area keys look like tool names too.
const { AREA_KEYS } = await import('../src/shared/permissions.ts');
const NOT_TOOLS = new Set(['action_log', ...AREA_KEYS]);
const LANES = {
  '### Lo que puede leer': 'read',
  '#### El carril de escritura': 'write',
  '#### El carril de acción': 'action',
};

function sectionOf(readme) {
  const start = readme.indexOf(`${SECTION}\n`);
  assert.notEqual(start, -1, `README.md no tiene la sección "${SECTION}"`);
  const end = readme.indexOf('\n## ', start + SECTION.length);
  return readme.slice(start, end === -1 ? undefined : end);
}

// Una fila de herramienta es la que abre con un nombre entre backticks. El
// carril sale del encabezado bajo el que está.
function documentedTools(section) {
  const rows = [];
  let lane = null;
  for (const line of section.split('\n')) {
    if (/^#{3,4} /.test(line)) lane = LANES[line.trim()] ?? null;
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
  const client = new Client({ name: 'test-readme', version: '1.0.0' });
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
  const section = sectionOf(await readFile(path.join(root, 'README.md'), 'utf8'));
  const rows = documentedTools(section);
  const documented = new Set(rows.map((row) => row.name));

  const missing = [...registered.keys()].filter((name) => !documented.has(name));
  assert.deepEqual(missing, [], `README.md, "${SECTION}": falta la fila de ${missing.join(', ')}. Agrégala en la tabla de su carril.`);

  // También en la prosa: un nombre viejo en un párrafo engaña igual que en una fila.
  const quoted = [...section.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]);
  const invented = [...new Set([...documented, ...quoted])].filter((name) => !registered.has(name) && !NOT_TOOLS.has(name));
  assert.deepEqual(invented, [], `README.md, "${SECTION}": ${invented.join(', ')} no existe en src/mcp. Quítala o corrige el nombre.`);

  assert.equal(rows.length, documented.size, 'README.md: una herramienta tiene más de una fila');

  for (const row of rows) {
    const tool = registered.get(row.name);
    assert.equal(row.lane, tool.lane, `README.md: ${row.name} es del carril "${tool.lane}" y está en la tabla de "${row.lane}"`);
    assert.ok(row.what, `README.md: ${row.name} no dice qué hace`);
    // Las tablas de lectura no tienen columna "Escribe en": ninguna escribe.
    const saysReadOnly = row.lane === 'read' ? row.writes === null : row.writes === 'Nada';
    assert.equal(
      saysReadOnly,
      tool.readOnly,
      `README.md: ${row.name} tiene readOnlyHint ${tool.readOnly} y la columna "Escribe en" dice "${row.writes ?? '(sin columna)'}"`
    );
  }

  console.log(`✓ README y MCP: ${registered.size} herramientas, las mismas en los dos`);
} finally {
  db.close();
  await rm(dir, { recursive: true, force: true });
}
