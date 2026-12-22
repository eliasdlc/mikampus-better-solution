import { AvisosAntiguos } from '../panel/ajustes/AvisosAntiguos.tsx';

// The old settings page is gone: every section now lives in Ajustes of the Panel
// (web/src/panel/ajustes/), and what has no section of its own in Más opciones.
// Only its notification settings remain, rebuilt with the Panel pieces, because
// web/src/panel/ajustes/Avisos.tsx still shows them through this name. When the
// Avisos page of the design lands, this file and AvisosAntiguos.tsx go.
export function Ajustes() {
  return <AvisosAntiguos />;
}
