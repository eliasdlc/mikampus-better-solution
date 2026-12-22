// The page of Dar de baja (web/src/panel/inscripcion/Baja.tsx), rendered to
// text with invented readings: the list it asks to confirm is the one of the
// review, its facts are the ones that came with that review, and a send that
// cannot be found out offers a way out that claims nothing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(path.join(tmpdir(), 'mikampus-baja-'));

const ENTRY = `
  import { renderToStaticMarkup } from 'react-dom/server';
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
  import { MemoryRouter, Route, Routes } from 'react-router-dom';
  import { Baja } from './web/src/panel/inscripcion/Baja.tsx';
  export function render(readings) {
    const client = new QueryClient();
    for (const [key, data] of readings) client.setQueryData(key, data);
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/inscripcion/baja/1']}>
          <Routes><Route path="/inscripcion/baja/:classNbr" element={<Baja />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }
`;

try {
  const outfile = path.join(dir, 'baja.cjs');
  await build({
    stdin: { contents: ENTRY, resolveDir: root, loader: 'tsx' },
    outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'error',
  });
  const { render } = (await import(pathToFileURL(outfile).href)).default;
  const text = (readings) => render(readings).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  const item = (extra) => ({ classNbr: '1', code: 'TST-301', title: 'Redes II', section: '072', credits: 4, practice: false, meetings: [], outcome: null, full: false, message: null, ...extra });
  const review = { id: 'r', kind: 'drop', state: 'open', termLabel: '2027-2', items: [item(), item({ classNbr: '2', section: '272', credits: null, practice: true })], expiresInMs: 60_000, lifeMinutes: 10, seen: false, note: null };
  const facts = (today, level) => ({
    course: { code: 'TST-301', title: 'Redes II', credits: 4, termLabel: '2027-2', termCode: '3020', sections: [{ classNbr: '1', section: '072', meetings: [] }] },
    today, level, credits: { before: 21, after: 17 }, seats: null, alternative: null,
    deadlines: { deleteBy: '2027-01-21', retainBy: '2027-01-28', penaltyFrom: '2027-01-29', readAt: '2027-01-19T17:32:00.000Z' },
  });
  const reviews = (extra) => ({
    term: null, waiting: null, review: null, drop: null, stopped: null, agents: [], enrolled: { courses: [], credits: null, readAt: null }, waitlisted: [],
    droppable: [{ code: 'TST-301', title: 'Redes II', credits: 4, termLabel: '2027-2', classNbr: '1' }], alternatives: {}, finish: {}, links: { pay: '#', enroll: '#' }, ...extra,
  });

  const page = text([
    [['panel', 'inscripcion-revision'], reviews()],
    // What was read yesterday, before midnight: nothing may read it anymore.
    [['review', 'drop-facts', '1'], facts('2027-01-21', 'delete')],
    [['review', 'drop', '1'], { review, facts: facts('2027-01-22', 'retain') }],
  ]);
  assert.match(page, /Redes II sección 072/);
  assert.match(page, /Redes II práctica 272/, 'every class of the review is on the page, not the ones of another reading');
  assert.match(page, /aparece como retirada MiCampus lo llama “dropped”\. Estás aquí/, 'the consequence is the one of today');
  assert.doesNotMatch(page, /: nada/, 'not the one of yesterday');

  const uncertain = { ...review, state: 'uncertain', note: 'No pude leer tu horario: MiCampus no abre' };
  const waiting = (closable) => text([[['panel', 'inscripcion-revision'], reviews({ drop: uncertain, waiting: { kind: 'drop', state: 'uncertain', reading: false, closable } })]]);
  assert.doesNotMatch(waiting(false), /Ya lo revisé en MiCampus/);
  assert.match(waiting(true), /Ya lo revisé en MiCampus/, 'after several readings that failed the student can close it');
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('✓ dar de baja enseña lo que tiene su revisión, con los plazos de hoy');
