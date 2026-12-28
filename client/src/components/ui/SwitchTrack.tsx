import clsx from 'clsx';

/** Unified 38×22px switch track shared across SwitchButton and checkbox-backed switches. */
export function SwitchTrack({ checked }: { checked: boolean; compact?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'mp-switch-track relative inline-block h-[22px] w-[38px] shrink-0 rounded-full transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent',
        checked ? 'bg-cta-bg' : 'bg-switch-off',
      )}
    >
      <span
        className={clsx(
          'mp-switch-thumb absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-4' : 'translate-x-0',
        )}
      />
    </span>
  );
}
