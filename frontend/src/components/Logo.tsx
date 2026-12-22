import React from "react";

// The brand mark: a front door with a ticked price tag hanging on it.
// public/favicon.svg is the same drawing.
export const LogoMark: React.FC<{ className?: string }> = ({ className = "h-10 w-auto" }) => (
  <svg viewBox="0 0 72 86" className={className} aria-hidden="true">
    <path d="M5 82V36Q5 4 36 4T67 36V82Z" fill="#3b1238" />
    <path d="M36 14V32" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    <path d="M36 29 55 44V73H17V44Z" fill="#ffd55a" stroke="#ffd55a" strokeWidth="5" strokeLinejoin="round" />
    <path d="M26 57 34 65 47 50" fill="none" stroke="#3b1238" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
