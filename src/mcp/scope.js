import { AREAS, areaOf, areaOfSyncKind, own } from '../shared/permissions.ts';

// What one call may put in its answer. The gate (src/mcp/permissions.js) says
// whether a tool runs; the scope says which pieces of its answer the
// connection may read, because one tool answers from several areas.
//
// A tool asks `scope.may(area)` before it adds a piece. A no leaves the piece
// out and remembers it, and `withinScope` then says so in ONE entry of
// `unknown`: an empty value would read as "there is nothing".

const PIECES = {
  schedule: 'Horario',
  tasks_grades: 'Notas y tareas',
  curriculum_enrollment: 'Pénsum e inscripción',
  payments: 'Pagos',
};

export function createScope(isGranted) {
  const left = new Set();
  return {
    may(area) {
      if (isGranted(area)) return true;
      left.add(area);
      return false;
    },
    note() {
      if (!left.size) return null;
      const pieces = AREAS.filter((area) => left.has(area.key)).map((area) => own(PIECES, area.key) ?? areaOf(area.key).label);
      return {
        kind: 'sin_permiso',
        reason: `${pieces.join('; ')}: este agente no tiene permiso. Se dejó fuera de la respuesta, no es que no haya nada. Solo el estudiante lo da, en Ajustes, Agentes de IA.`,
      };
    },
  };
}

// A tool called from code and not by an agent (the tests, a script). Every call
// of an agent carries the scope that src/mcp/server.js builds from its grants.
const everything = () => createScope(() => true);

export function mayReadSync(scope, kind) {
  const area = areaOfSyncKind(kind);
  return area !== null && scope.may(area);
}

// The PVA tools say which enrolled course of MiCampus each classroom is.
const ENROLLED_COURSE_KEYS = new Set(['micampus', 'micampusCode']);

function withoutEnrolledCourses(value, scope) {
  if (Array.isArray(value)) return value.map((entry) => withoutEnrolledCourses(entry, scope));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (entry !== null && ENROLLED_COURSE_KEYS.has(key)) return [key, scope.may('schedule') ? entry : null];
      return [key, withoutEnrolledCourses(entry, scope)];
    })
  );
}

/** Wraps a reading tool: filters its freshness by source and says what was left out. */
export function withinScope(run) {
  return (args = {}) => {
    const scope = args.scope ?? everything();
    const { summary, payload } = run({ ...args, scope });
    const data = withoutEnrolledCourses(payload.data, scope);
    const freshness = payload.freshness.filter((entry) => mayReadSync(scope, entry.kind));
    const note = scope.note();
    return { summary, payload: { ...payload, data, freshness, unknown: note ? [note, ...payload.unknown] : payload.unknown } };
  };
}
