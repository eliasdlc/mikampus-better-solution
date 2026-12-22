import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './Icon.tsx';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// A sheet is a modal dialog: it takes the focus, keeps it inside (Tab and
// Shift+Tab wrap), closes with Escape or a tap on the dim, and gives the focus
// back to what opened it. It is a bottom sheet on the phone and a centered card
// of 580 px from 640 px. It uses the native <dialog>, which also makes the page
// behind inert for screen readers; the wrap below keeps focus from escaping to
// the browser chrome.
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      // The first thing to land on is the close key, so Enter never confirms
      // something by accident.
      dialog.querySelector<HTMLElement>('[data-sheet-close]')?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (open) return;
    const previous = opener.current;
    if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
    opener.current = null;
  }, [open]);

  function onKeyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab') return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null
    );
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === event.currentTarget)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A tap on the dim (the dialog box itself, outside the panel) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
      className="m-0 mt-auto max-h-[calc(100dvh-16px)] w-full max-w-none overflow-auto bg-transparent p-0 text-inherit backdrop:bg-black/40 sm:m-auto sm:max-w-[580px]"
    >
      <div className="bg-pv-sf text-pv-ink flex flex-col gap-3.5 rounded-t-[var(--pv-r-now)] p-4 pb-[calc(1rem+var(--safe-bottom))] shadow-[var(--pv-float)] sm:rounded-[var(--pv-r-now)] sm:p-5">
        <div className="flex items-start gap-2">
          <h2 id={titleId} className="font-display m-0 flex-1 text-[22px] leading-[27px]">
            {title}
          </h2>
          <button
            type="button"
            data-sheet-close
            onClick={onClose}
            aria-label="Cerrar"
            className="text-pv-body hover:bg-pv-ink/[0.055] -mt-1 -mr-2 grid size-11 place-items-center rounded-[var(--pv-r-key)]"
          >
            <Icon name="cerrar" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
