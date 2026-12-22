import React from "react";
import { LogoMark } from "./Logo";

const LINKS = [
  { path: "/browse-services", label: "Services" },
  { path: "/register?role=provider", label: "Become a pro" },
  { path: "/faq", label: "Help" },
];

export const Footer: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => (
  <footer className="border-t border-slate-200 bg-white">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-10 gap-y-5 px-5 py-8 text-sm text-slate-500">
      <span className="flex items-center gap-2.5 font-display text-lg font-extrabold text-slate-900">
        <LogoMark className="h-8 w-auto" />
        ServiceHub
      </span>
      <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-2">
        {LINKS.map((l) => (
          <button
            key={l.path}
            type="button"
            onClick={() => onNavigate(l.path)}
            className="min-h-[44px] font-semibold text-slate-700 underline-offset-4 hover:underline"
          >
            {l.label}
          </button>
        ))}
      </nav>
      <span>© {new Date().getFullYear()} ServiceHub. Photos and video from Pexels.</span>
    </div>
  </footer>
);
