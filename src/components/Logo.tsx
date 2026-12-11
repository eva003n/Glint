export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#1F1C28" stroke="#332E3F" />
      <path d="M16 5 L18.2 13.8 L27 16 L18.2 18.2 L16 27 L13.8 18.2 L5 16 L13.8 13.8 Z" fill="#A78BFA" />
    </svg>
  );
}

export function Logo({ size = 30, tagline = false }: { size?: number; tagline?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={size} />
      <span className="font-display text-[19px] font-bold tracking-tight">Glint</span>
      {tagline && (
        <span className="hidden border-l border-edge pl-2.5 text-xs text-faint sm:inline">Talk it through. Watch it render.</span>
      )}
    </span>
  );
}

export function Spark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 3 L18.6 13.4 L29 16 L18.6 18.6 L16 29 L13.4 18.6 L3 16 L13.4 13.4 Z" fill="#A78BFA" />
    </svg>
  );
}
