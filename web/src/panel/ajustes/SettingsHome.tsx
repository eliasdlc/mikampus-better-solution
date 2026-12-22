import { PageHeader } from '../ui/PageHeader.tsx';
import { Conexiones } from './Conexiones.tsx';
import { SettingsIndex, SettingsPage, useWideSettings } from './Shell.tsx';

// `/ajustes`. On the phone the index alone, each section a pushed page; on a
// wide screen the index with Conexiones open beside it, as the mock opens.
export function SettingsHome() {
  const wide = useWideSettings();
  if (wide) {
    return (
      <SettingsPage slug="conexiones">
        <Conexiones />
      </SettingsPage>
    );
  }
  return (
    <>
      <PageHeader title="Ajustes" back={{ to: '/' }} />
      <SettingsIndex current={null} wide={false} />
    </>
  );
}
