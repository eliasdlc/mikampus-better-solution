import { Navigate } from 'react-router-dom';

// Agentes de IA: its page arrives with the record of what each agent did. Until
// then the address leads to the index instead of an empty screen.
export function Agentes() {
  return <Navigate to="/ajustes" replace />;
}
