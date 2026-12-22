import { Icon } from '../ui/Icon.tsx';

/** "leído hoy, 1:48 p. m., de la PVA": when the data on screen was read, and from where. */
export function ReadLine({ text }: { text: string }) {
  return (
    <p className="text-pv-mute m-0 flex items-center gap-1.5 text-sm leading-5">
      <Icon name="ok" className="size-4" />
      {text}
    </p>
  );
}
