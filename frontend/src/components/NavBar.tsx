import React, { useState } from "react";
import { UserRole } from "../../types";
import { Menu, X, LogOut } from "lucide-react";
import { NotificationBell } from "./NotificationBell";
import { LogoMark } from "./Logo";

interface NavbarProps {
  user: { name: string; role: UserRole; avatar?: string } | null;
  onLogout: () => void;
  onNavigate: (path: string) => void;
  currentPath: string;
}

type NavLink = { path: string; label: string };

const HELP: NavLink = { path: "/faq", label: "Help" };

const GUEST_LINKS: NavLink[] = [
  { path: "/browse-services", label: "Services" },
  { path: "/?section=how", label: "How it works" },
  { path: "/register?role=provider", label: "Become a pro" },
  HELP,
];

const CUSTOMER_LINKS: NavLink[] = [
  { path: "/dashboard", label: "Dashboard" },
  { path: "/browse-services", label: "Services" },
  { path: "/visual-damage", label: "Photo check" },
  HELP,
];

// A provider's pages: the day's jobs, all bookings, and what they sell and when.
const PROVIDER_LINKS: NavLink[] = [
  { path: "/dashboard", label: "Dashboard" },
  { path: "/my-bookings", label: "Bookings" },
  { path: "/my-business", label: "My business" },
  HELP,
];

// Admins work the support queue.
const ADMIN_LINKS: NavLink[] = [{ path: "/admin/complaints", label: "Complaints" }, HELP];

const linksFor = (role?: UserRole): NavLink[] =>
  role === UserRole.PROVIDER ? PROVIDER_LINKS
    : role === UserRole.ADMIN ? ADMIN_LINKS
    : role === UserRole.CUSTOMER ? CUSTOMER_LINKS
    : GUEST_LINKS;

export const Navbar: React.FC<NavbarProps> = ({
  user,
  onLogout,
  onNavigate,
  currentPath,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const links = linksFor(user?.role);

  const homePath =
    user?.role === UserRole.PROVIDER ? "/dashboard"
      : user?.role === UserRole.ADMIN ? "/admin/complaints"
      : "/";

  // Notifications are about bookings: providers manage theirs on
  // /my-bookings, customers see theirs on the dashboard.
  const openBookings = () =>
    onNavigate(
      user?.role === UserRole.PROVIDER ? "/my-bookings" : "/dashboard",
    );

  const go = (path: string) => {
    onNavigate(path);
    setIsOpen(false);
  };

  const isCurrent = (path: string) => currentPath === path;
  const menuItem =
    "block w-full rounded-2xl px-4 py-3 text-left text-base font-semibold text-slate-700 hover:bg-slate-50";

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200/70 bg-white">
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => go(homePath)}
          aria-label="ServiceHub home"
          className="flex shrink-0 items-center gap-2.5 font-display text-[23px] font-extrabold tracking-tight text-slate-900 max-[359px]:gap-1.5 max-[359px]:text-[19px] sm:text-[26px]"
        >
          <LogoMark className="h-9 w-auto sm:h-10" />
          ServiceHub
        </button>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <button
              key={l.path}
              type="button"
              onClick={() => go(l.path)}
              aria-current={isCurrent(l.path) ? "page" : undefined}
              className={`min-h-[44px] rounded-full px-4 text-[15px] font-semibold transition-colors ${
                isCurrent(l.path)
                  ? "bg-lilac text-slate-900"
                  : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {l.label}
            </button>
          ))}
        </nav>

        {/* Right side. One bell for every screen size: a second copy inside
            the mobile menu would still mount (CSS only hides it) and poll
            the API twice. */}
        <div className="flex items-center gap-1.5">
          {user && user.role !== UserRole.ADMIN && <NotificationBell onOpenBookings={openBookings} />}

          {user ? (
            <div className="hidden items-center gap-1 md:flex">
              <button
                type="button"
                onClick={() => go("/profile/me")}
                className="flex min-h-[44px] items-center gap-2 rounded-full pl-1.5 pr-3 transition-colors hover:bg-slate-100"
              >
                <img src={user.avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
                <span className="max-w-[140px] truncate text-sm font-bold text-slate-900">
                  {user.name}
                </span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                title="Log out"
                className="grid h-11 w-11 place-items-center rounded-full text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600"
              >
                <LogOut size={18} />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => go("/login")}
                className="hidden min-h-[44px] rounded-full px-4 text-[15px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 md:block"
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => go("/register")}
                className="min-h-[44px] whitespace-nowrap rounded-full bg-plum px-5 text-[15px] font-bold text-white transition-colors hover:bg-plum-light"
              >
                Sign up
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            aria-expanded={isOpen}
            aria-controls="mobile-menu"
            aria-label={isOpen ? "Close menu" : "Open menu"}
            className="grid h-11 w-11 place-items-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 md:hidden"
          >
            {isOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {isOpen && (
        <nav
          id="mobile-menu"
          aria-label="Menu"
          className="absolute inset-x-3 top-full mt-2 rounded-3xl border border-slate-200 bg-white p-2 shadow-xl md:hidden"
        >
          {links.map((l) => (
            <button key={l.path} type="button" onClick={() => go(l.path)} className={menuItem}>
              {l.label}
            </button>
          ))}
          <div className="mx-4 my-2 h-px bg-slate-200" />
          {user ? (
            <>
              <button type="button" onClick={() => go("/profile/me")} className={menuItem}>
                My profile
              </button>
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  setIsOpen(false);
                }}
                className={`${menuItem} !text-red-600 hover:!bg-red-50`}
              >
                Log out
              </button>
            </>
          ) : (
            <button type="button" onClick={() => go("/login")} className={menuItem}>
              Log in
            </button>
          )}
        </nav>
      )}
    </header>
  );
};
