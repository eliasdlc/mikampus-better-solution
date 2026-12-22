// The invented curriculum of the Carrera mock for `npm run panel:shots`: 220
// required credits, 136 approved (two courses exempted), 20 in progress, 64
// pending, three cycles estimated to the end. Every name and code is invented
// (TST-nnn); the subjects are generic. Nothing here is a real record.
//
// It also gives the Notas items the due dates the PVA would, by pointing each
// graded item at the assignment of the same name (base.mjs leaves `cmid` empty).
import { saveRequirementTree } from '../../src/peoplesoft/advisement.js';

export const seed = ({ db, user }) => {
  seedCurriculum(user);
  db.prepare(
    `UPDATE pva_grade_item SET cmid = (
       SELECT a.cmid FROM pva_assignment a WHERE a.user_id = pva_grade_item.user_id
         AND a.course_id = pva_grade_item.course_id AND a.name = pva_grade_item.itemname)
     WHERE itemtype = 'mod' AND cmid IS NULL`
  ).run();
};

// [cycle label, [name, credits, grade?]]. Grade EXO marks an exempted course.
const TAKEN = [
  ['Abril de 2024', [['Cálculo I', 4], ['Física I', 4], ['Introducción a la programación', 4], ['Lengua española I', 3], ['Inglés I', 0, 'EXO']]],
  ['Septiembre de 2024', [['Cálculo II', 4], ['Física II', 4], ['Programación I', 4], ['Lengua española II', 3], ['Inglés II', 0, 'EXO']]],
  ['Enero de 2025', [['Cálculo III', 4], ['Álgebra lineal', 4], ['Programación II', 4], ['Matemática discreta', 4], ['Filosofía', 3]]],
  ['Abril de 2025', [['Probabilidad', 4], ['Estructuras de datos I', 4], ['Arquitectura de computadores', 4], ['Circuitos digitales', 4], ['Historia dominicana', 3]]],
  ['Septiembre de 2025', [['Estadística', 4], ['Estructuras de datos II', 4], ['Bases de datos I', 4], ['Sistemas operativos I', 4], ['Economía', 3]]],
  ['Enero de 2026', [['Análisis de algoritmos', 4], ['Teoría de la computación', 4], ['Programación web', 4], ['Administración', 3], ['Sociología', 3]]],
  ['Abril de 2026', [['Sistemas operativos II', 4], ['Ingeniería de requisitos', 4], ['Investigación de operaciones', 4], ['Electiva de humanidades', 4]]],
  ['Septiembre de 2026', [['Programación móvil', 4], ['Seguridad informática', 4], ['Contabilidad', 3], ['Teoría de sistemas', 4]]],
];
const RUNNING = ['Enero de 2027', [['Ingeniería de software I', 4], ['Redes I', 4], ['Métodos numéricos', 4], ['Bases de datos II', 4], ['Ética profesional', 4]]];
// The degree path: [cycle label, [name, credits]].
const AHEAD = [
  ['Abril de 2027', [['Ingeniería de software II', 4], ['Redes II', 4], ['Inteligencia artificial', 4], ['Gestión de proyectos', 4], ['Electiva profesional I', 5]]],
  ['Septiembre de 2027', [['Aprendizaje automático', 4], ['Auditoría de sistemas', 4], ['Calidad de software', 4], ['Práctica profesional', 4], ['Electiva profesional II', 5]]],
  ['Enero de 2028', [['Trabajo de grado', 6], ['Computación en la nube', 4], ['Electiva profesional III', 4], ['Emprendimiento', 4], ['Seminario de ingeniería', 4]]],
];

// What approving a course opens, by title (the degree path derives it from the plan's prerequisites).
const OPENS = {
  'Ingeniería de software I': { direct: ['Ingeniería de software II'], chain: ['Calidad de software', 'Práctica profesional', 'Trabajo de grado'] },
  'Redes I': { direct: ['Redes II'], chain: ['Computación en la nube'] },
  'Métodos numéricos': { direct: ['Inteligencia artificial'], chain: ['Aprendizaje automático'] },
  'Bases de datos II': { direct: ['Auditoría de sistemas'], chain: [] },
  'Ingeniería de software II': { direct: ['Calidad de software', 'Práctica profesional', 'Trabajo de grado'], chain: [] },
  'Redes II': { direct: ['Computación en la nube'], chain: [] },
  'Inteligencia artificial': { direct: ['Aprendizaje automático'], chain: [] },
  'Gestión de proyectos': { direct: ['Trabajo de grado'], chain: [] },
  'Práctica profesional': { direct: ['Trabajo de grado'], chain: [] },
};
const noOpens = { direct: [], chain: [] };

let serial = 200;
const course = (name, units, status, takenTerm = null, grade = null) => {
  serial += 1;
  return {
    code: `TST-${serial}`, subject: 'TST', catalogNbr: String(serial), title: name, units, status, takenTerm, grade,
    courseId: null, offered: false, isCandidate: false,
  };
};
const counts = (required, taken) => ({ required, taken, needed: required - taken });
const sum = (rows) => rows.reduce((acc, [, units]) => acc + units, 0);

// Twelve pensum periods, three per year, in the order of the cycles above.
const periods = [...TAKEN, RUNNING, ...AHEAD.map(([label, rows]) => [label, rows.map(([n, u]) => [n, u])])].map(([label, rows], i) => {
  const state = i < TAKEN.length ? 'taken' : i === TAKEN.length ? 'in_progress' : 'pending';
  const items = rows.map(([name, units, grade]) => course(name, units, state, state === 'pending' ? null : label, state === 'taken' ? (grade ?? 'B') : null));
  return {
    id: 10 + i, kind: 'periodo', label: `Año ${Math.floor(i / 3) + 1} Período ${(i % 3) + 1}`,
    year: Math.floor(i / 3) + 1, period: (i % 3) + 1, satisfied: state === 'taken', collapsed: state === 'taken', position: i,
    units: counts(sum(rows), state === 'taken' ? sum(rows) : 0), courses: counts(rows.length, state === 'taken' ? rows.length : 0),
    gpaActual: null, items: [],
    children: [
      {
        id: 100 + i, kind: 'obligatorios', label: 'Cursos Obligatorios', year: null, period: null, satisfied: state === 'taken', collapsed: false,
        position: 0, units: counts(sum(rows), state === 'taken' ? sum(rows) : 0), courses: counts(rows.length, state === 'taken' ? rows.length : 0),
        gpaActual: null, items, children: [],
      },
    ],
  };
});

// The five courses base.mjs has the student enrolled in, by title.
const ENROLLED = {
  'Bases de datos II': 'TST-201',
  'Ética profesional': 'TST-202',
  'Métodos numéricos': 'TST-203',
  'Redes I': 'TST-204',
  'Ingeniería de software I': 'TST-205',
};

// The same curriculum as rows, so what is computed from the database (the
// credits of the next term in Dinero's estimate) has it too. The other courses
// are renumbered so their codes never collide with the enrolled ones.
function seedCurriculum(user) {
  const groups = [];
  const courses = [];
  const group = (from, id, parentId, position) => ({
    id, parentId, position, kind: from.kind, label: from.label, year: from.year, period: from.period,
    satisfied: from.satisfied, collapsed: false, gpaActual: null,
    unitsRequired: from.units.required, unitsTaken: from.units.taken, unitsNeeded: from.units.needed,
    coursesRequired: from.courses.required, coursesTaken: from.courses.taken, coursesNeeded: from.courses.needed,
  });
  const { tree } = api['/api/requirements'];
  groups.push(group(tree, tree.id, null, 0));
  periods.forEach((period, i) => {
    const [block] = period.children;
    // saveRequirementTree finds a parent by its position in the document.
    groups.push(group(period, period.id, 0, i * 2 + 1), group(block, block.id, i * 2 + 1, i * 2 + 2));
    for (const item of block.items) {
      const code = ENROLLED[item.title] ?? `TST-${Number(item.catalogNbr) + 400}`;
      courses.push({ ...item, groupId: block.id, code, catalogNbr: code.slice(4) });
    }
  });
  const profile = { career: 'Ingeniería de Sistemas', pensumNo: '2022', planLabel: null };
  saveRequirementTree(user, { profile, groups, courses }, { cohortStartTerm: 'Abril de 2024' });
}

const readAt = '2027-01-19T17:48:00.000Z';

export const api = {
  '/api/requirements': {
    term: '3010',
    syncedAt: readAt,
    profile: {
      user_id: 1, career: 'Ingeniería de Sistemas', pensum_no: '2022', plan_label: null, cohort_start_term: 'Abril de 2024',
      home_campus: null, updated_at: readAt,
    },
    tree: {
      id: 1, kind: 'root', label: 'Ingeniería de Sistemas', year: null, period: null, satisfied: false, collapsed: false, position: 0,
      units: counts(220, 136), courses: counts(60, 38), gpaActual: null, items: [], children: periods,
    },
  },
  '/api/degree-path': {
    available: true, reason: null, maxCredits: 22, startTerm: 'Abril de 2027', generatedAt: readAt,
    terms: AHEAD.map(([label, rows], i) => ({
      index: i + 1, label, credits: sum(rows),
      courses: rows.map(([title, credits], n) => ({
        code: `TST-${300 + i * 10 + n}`, title, credits, kind: title.startsWith('Electiva') ? 'electiva' : 'obligatoria',
        blockLabel: 'Año 4 Período ' + (i + 1), unlocks: (OPENS[title] ?? noOpens).direct.length, opens: OPENS[title] ?? noOpens, chainLength: 1, critical: false, requiredBy: null, conditionalOn: [],
      })),
    })),
    termsRemaining: 3, creditsRemaining: 64, coursesRemaining: 15, graduationTerm: 'Enero de 2028', binding: 'prerrequisitos',
    chainFloor: 3, loadFloor: 3, criticalPath: [],
    bottlenecks: [
      { code: 'TST-300', title: 'Ingeniería de software II', unlocks: 3, chainLength: 3, termIndex: 1, opens: OPENS['Ingeniería de software II'] },
      { code: 'TST-301', title: 'Redes II', unlocks: 1, chainLength: 2, termIndex: 1, opens: OPENS['Redes II'] },
      { code: 'TST-313', title: 'Práctica profesional', unlocks: 1, chainLength: 2, termIndex: 2, opens: OPENS['Práctica profesional'] },
    ],
    inProgress: periods[TAKEN.length].children[0].items.map((c) => ({ code: c.code, title: c.title, credits: c.units, opens: OPENS[c.title] ?? noOpens })),
    unscheduled: [], caveats: [],
  },
};
