import { Ajustes as AjustesAntiguo } from '../../routes/Ajustes.tsx';

// Ajustes (`/ajustes/*`): the old settings page covers every section until the
// five sections of the design (Conexiones, Agentes de IA, Tarjetas de Hoy,
// Avisos, Mis datos) are built as pushed pages under this path.
export function Ajustes() {
  return <AjustesAntiguo />;
}
