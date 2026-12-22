import { Navigate, Route, Routes } from 'react-router-dom';
import { Avisos } from '../ajustes/Avisos.tsx';
import { Agentes } from '../ajustes/Agentes.tsx';
import { SettingsHome } from '../ajustes/SettingsHome.tsx';

// Ajustes (`/ajustes/*`): an index and its sections as pushed pages. Each
// section is its own file under `web/src/panel/ajustes/`.
export function Ajustes() {
  return (
    <Routes>
      <Route index element={<SettingsHome />} />
      <Route path="avisos" element={<Avisos />} />
      <Route path="agentes" element={<Agentes />} />
      <Route path="*" element={<Navigate to="/ajustes" replace />} />
    </Routes>
  );
}
