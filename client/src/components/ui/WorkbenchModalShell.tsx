import type { ReactNode, RefObject } from 'react';
import { ModalPortal } from './Modal';

export function WorkbenchModalShell({
  title,
  onClose,
  dialogRef,
  children,
}: {
  title: string;
  onClose: () => void;
  dialogRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  return (
    <ModalPortal>
      <div
        data-mp-blocking-modal="true"
        className="fixed inset-x-0 bottom-0 top-[var(--mp-titlebar-height,0px)] z-[130] flex items-center justify-center p-4 sm:p-6"
        style={{ backgroundColor: 'var(--color-backdrop, rgba(15, 23, 42, 0.36))' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={dialogRef}
          data-mp-expand=""
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          className="mxu-overlay-surface flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-bg-elevated text-text-primary shadow-[var(--mp-shadow-dialog)] outline-none"
        >
          {children}
        </div>
      </div>
    </ModalPortal>
  );
}
