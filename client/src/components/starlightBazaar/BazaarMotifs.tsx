import clsx from 'clsx';

/**
 * Lightweight, zero-GPU-bloat inline SVG motifs for Starlight Bazaar cards.
 * Each motif uses `currentColor` with low opacity so it adapts cleanly to light,
 * dark, winter-snow, and custom wallpaper themes.
 */
export function MusicStaffMotif({ className }: { className?: string }) {
  return (
    <svg
      className={clsx(
        'pointer-events-none select-none absolute -right-1 -bottom-1 h-28 w-44 text-accent opacity-[0.11] dark:opacity-[0.16]',
        className,
      )}
      viewBox="0 0 210 126"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 38 C56 20 112 56 202 30 M8 50 C56 32 112 68 202 42 M8 62 C56 44 112 80 202 54 M8 74 C56 56 112 92 202 66 M8 86 C56 68 112 104 202 78"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.65"
      />
      <g fill="currentColor">
        <ellipse cx="52" cy="64" rx="7" ry="5" transform="rotate(-18 52 64)" />
        <rect x="57.5" y="28" width="2.2" height="36" rx="1" />
        <path d="M59.5 28 C71 29 76 37 74 46 C71 40 66 37 59.5 36 Z" />

        <ellipse cx="106" cy="70" rx="7" ry="5" transform="rotate(-18 106 70)" />
        <ellipse cx="134" cy="60" rx="7" ry="5" transform="rotate(-18 134 60)" />
        <rect x="111.5" y="32" width="2.2" height="38" rx="1" />
        <rect x="139.5" y="24" width="2.2" height="36" rx="1" />
        <path d="M111.5 32 L141.7 24 L141.7 30 L111.5 38 Z" />

        <ellipse cx="176" cy="48" rx="6" ry="4.3" transform="rotate(-18 176 48)" />
        <rect x="180.5" y="18" width="2" height="30" rx="1" />
        <path d="M182.5 18 C191 20 195 26 193 33 C190 28 186 26 182.5 25 Z" />
      </g>
    </svg>
  );
}

export function StageSpotlightMotif({ className }: { className?: string }) {
  return (
    <svg
      className={clsx(
        'pointer-events-none select-none absolute -right-1 -bottom-1 h-28 w-44 text-rose-500 dark:text-rose-400 opacity-[0.12] dark:opacity-[0.17]',
        className,
      )}
      viewBox="0 0 210 126"
      fill="none"
      aria-hidden="true"
    >
      <path d="M40 0 L84 126 L12 126 Z" fill="currentColor" fillOpacity="0.22" />
      <path d="M150 0 L204 126 L112 126 Z" fill="currentColor" fillOpacity="0.18" />
      <path
        d="M12 88 L46 88 L58 62 L72 104 L88 46 L104 94 L120 72 L134 88 L198 88"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M168 24 L171 33 L180 36 L171 39 L168 48 L165 39 L156 36 L165 33 Z"
        fill="currentColor"
      />
      <circle cx="132" cy="30" r="3" fill="currentColor" fillOpacity="0.7" />
    </svg>
  );
}

export function AuctionGavelMotif({ className }: { className?: string }) {
  return (
    <svg
      className={clsx(
        'pointer-events-none select-none absolute -right-1 -bottom-1 h-28 w-44 text-violet-500 dark:text-violet-400 opacity-[0.12] dark:opacity-[0.17]',
        className,
      )}
      viewBox="0 0 210 126"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="98"
        y="32"
        width="38"
        height="18"
        rx="5"
        transform="rotate(-32 98 32)"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <path
        d="M124 44 L164 88"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <rect
        x="62"
        y="84"
        width="56"
        height="11"
        rx="5"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <path
        d="M28 46 C28 36 37 29 50 29 L76 29 C86 29 92 35 92 43 C92 52 85 57 74 57 L54 57 L40 66 L43 57 C33 56 28 52 28 46 Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="50" cy="43" r="2.2" fill="currentColor" />
      <circle cx="60" cy="43" r="2.2" fill="currentColor" />
      <circle cx="70" cy="43" r="2.2" fill="currentColor" />
    </svg>
  );
}

/** 5-bar static decorative audio equalizer accent. */
export function MusicEqualizer({ className }: { className?: string }) {
  return (
    <span className={clsx('mp-eq-bars', className)} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
