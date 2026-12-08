"use client";

import type { ReactNode } from "react";

const base =
  "inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-semibold transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy";
export const button = `${base} border border-line bg-white text-navy`;
export const primary = `${base} bg-navy text-white`;
export const danger = `${base} bg-danger text-white`;
export const input =
  "h-11 w-full rounded-lg border border-line bg-white px-3 text-sm font-normal text-[#1e2229] outline-none focus:border-navy focus:shadow-[0_0_0_3px_rgba(36,63,129,0.15)]";

/** Native modal dialog: focus trap and Escape come from the browser. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      onClose={onClose}
      aria-label={title}
      className="m-auto max-h-[90dvh] w-[min(92vw,520px)] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl backdrop:bg-black/50"
    >
      <h2 className="text-xl font-semibold text-navy">{title}</h2>
      {children}
    </dialog>
  );
}
