import { Navigate, Route, Routes } from 'react-router-dom';
import { Avisos } from '../ajustes/Avisos.tsx';
import { Agentes } from '../ajustes/Agentes.tsx';
import { Conexiones } from '../ajustes/Conexiones.tsx';
import { MasOpciones } from '../ajustes/MasOpciones.tsx';
import { MisDatos } from '../ajustes/MisDatos.tsx';
import { SettingsHome } from '../ajustes/SettingsHome.tsx';
import { SettingsPage } from '../ajustes/Shell.tsx';
import { Tarjetas } from '../ajustes/Tarjetas.tsx';

// Ajustes (`/ajustes/*`): an index and its sections as pushed pages. Each
// section is its own file under `web/src/panel/ajustes/` and draws only its
// content; SettingsPage draws the title, the index beside it and the way back.
export function Ajustes() {
  return (
    <Routes>
      <Route index element={<SettingsHome />} />
      <Route path="conexiones" element={<SettingsPage slug="conexiones"><Conexiones /></SettingsPage>} />
      <Route path="agentes" element={<SettingsPage slug="agentes"><Agentes /></SettingsPage>} />
      <Route path="tarjetas" element={<SettingsPage slug="tarjetas"><Tarjetas /></SettingsPage>} />
      <Route path="avisos" element={<SettingsPage slug="avisos"><Avisos /></SettingsPage>} />
      <Route path="datos" element={<SettingsPage slug="datos"><MisDatos /></SettingsPage>} />
      <Route path="mas" element={<SettingsPage slug="mas"><MasOpciones /></SettingsPage>} />
      <Route path="*" element={<Navigate to="/ajustes" replace />} />
    </Routes>
  );
}
