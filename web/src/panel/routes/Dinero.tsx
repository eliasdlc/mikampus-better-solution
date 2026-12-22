import { NotReady } from '../ui/NotReady.tsx';

// Dinero (`/dinero`): how much do I owe and by when. No old screen covers it, so
// it says so. It is a pushed page of Hoy.
export function Dinero() {
  return <NotReady title="Dinero" back={{ to: '/hoy' }} />;
}
