// The "opens MiCampus" arrow (Phosphor 2.1 arrow-square-out, regular). ui/Icon
// does not carry it yet and its generated file is shared, so a key that leaves
// the app carries this one inside its label. It is decorative: the label says
// where the key goes.
export function External({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false" className={`-ml-1 size-5 shrink-0 ${className}`}>
      <path d="M224,104a8,8,0,0,1-16,0V59.32l-66.33,66.34a8,8,0,0,1-11.32-11.32L196.68,48H152a8,8,0,0,1,0-16h64a8,8,0,0,1,8,8Zm-40,24a8,8,0,0,0-8,8v72H48V80h72a8,8,0,0,0,0-16H48A16,16,0,0,0,32,80V208a16,16,0,0,0,16,16H176a16,16,0,0,0,16-16V136A8,8,0,0,0,184,128Z" />
    </svg>
  );
}
