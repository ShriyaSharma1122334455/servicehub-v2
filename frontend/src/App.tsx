import { useState, useEffect, useRef } from "react";
import type { User, Provider } from "../types";
import { UserRole } from "../types";
import {
  API_BASE,
  authFetch,
  getAccessToken,
  login as apiLogin,
  logout as apiLogout,
  onSessionChange,
  register as apiRegister,
  restoreSession,
} from "./lib/session";
import { Navbar } from "./components/NavBar";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { Register } from "./pages/Register";
import { Profile } from "./pages/Profile";
import { ProviderDashboard } from "./pages/ProviderDashboard";
import { CustomerDashboard } from "./pages/CustomerDashboard";
import { FAQ } from "./pages/FAQ";
import { VisualDamageAssessment } from "./pages/VisualDamageAssessment";
import { ServiceProviders } from "./pages/ServiceProviders";
import { BookingConfirmation } from "./pages/BookingConfirmation";
import { ProviderBookings } from "./pages/ProviderBookings";
import { Chatbot } from "./components/Chatbot";
import { PhotoCheckButton } from "./components/PhotoCheckButton";
import { EditProfile } from "./pages/EditProfile";
import { BrowseServices } from "./pages/BrowseServices";
import { toUserRole } from "./lib/roleUtils";
import { features } from "./lib/features";
import { NotFoundPage } from "./components/ErrorPage";
import { MyBusiness } from "./pages/MyBusiness";
import { AdminComplaints } from "./pages/AdminComplaints";

// Left behind by the old Supabase login (it stored the access token here).
// Removed on startup; the new session never touches localStorage.
const LEGACY_STORAGE_KEYS = ["servicehub-auth", "servicehub-migration-version"];

type ProviderRegistrationMeta = {
  businessName: string;
  description: string;
  services: Array<{
    category: string;
    description: string;
    price: string;
  }>;
};

type MeProfile = {
  id: string | null;
  full_name: string;
  email: string;
  role: string;
  avatar_url?: string | null;
};

const avatarFor = (name: string) =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=3b1238&color=fff`;

// Our API takes phone numbers in E.164 form (+12015551234). The form accepts
// 10–15 digits; 10 digits are treated as a US number.
const toE164 = (phone?: string): string | undefined => {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length >= 11 && digits.length <= 15 && digits[0] !== "0")
    return `+${digits}`;
  return undefined;
};

const App = () => {
  const [user, setUser] = useState<User | Provider | null>(null);
  const [currentPath, setCurrentPath] = useState("/");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authRestored, setAuthRestored] = useState(false);

  const [basePath, search] = currentPath.split("?");
  const searchParams = new URLSearchParams(search || "");
  const profileTypeParam = searchParams.get("type");
  const initialProfileType =
    profileTypeParam === "user" || profileTypeParam === "provider"
      ? profileTypeParam
      : null;

  /** Loads GET /api/users/me and stores it as the logged-in user. */
  const loadProfile = async (): Promise<
    { success: true; role: UserRole } | { success: false; message: string }
  > => {
    try {
      const resp = await authFetch(`${API_BASE}/api/users/me`);
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.success) {
        return {
          success: false,
          message: json?.error || "Unable to load account profile.",
        };
      }
      const profile = json.data as MeProfile;
      const name = profile.full_name || profile.email.split("@")[0];
      setUser({
        id: profile.id ?? "",
        name,
        email: profile.email,
        role: toUserRole(profile.role),
        avatar: profile.avatar_url || avatarFor(name),
      } as User);
      setIsAuthenticated(true);
      return { success: true, role: toUserRole(profile.role) };
    } catch {
      return {
        success: false,
        message: "Unable to load account profile. Please try again.",
      };
    }
  };

  // On app start / page reload: restore the session from the httpOnly
  // refresh cookie. authRestored stays false until we know, so protected
  // pages don't redirect to /login before the check finishes.
  useEffect(() => {
    LEGACY_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));

    const restore = async () => {
      if (await restoreSession()) {
        await loadProfile();
      }
      setAuthRestored(true);
    };
    void restore();

    // If the session ends elsewhere (refresh rejected, logout), log out here too.
    const unsubscribe = onSessionChange((loggedIn) => {
      if (!loggedIn) {
        setUser(null);
        setIsAuthenticated(false);
      }
    });
    return () => {
      unsubscribe();
    };
  }, []); // runs once on mount

  useEffect(() => {
    const handleHashChange = () => {
      const path = window.location.hash.replace("#", "") || "/";
      setCurrentPath(path);
    };
    handleHashChange();
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  // Protected paths require a logged-in session
  const isProtectedPath =
    basePath === "/dashboard" ||
    basePath.startsWith("/profile") ||
    basePath === "/my-bookings" ||
    basePath.startsWith("/booking-confirmation");

  // Redirect unauthenticated users away from protected pages
  useEffect(() => {
    if (!authRestored) return;
    if (isProtectedPath && !isAuthenticated) {
      window.location.hash = "/login";
    }
  }, [isProtectedPath, isAuthenticated, authRestored]);

  // The photo check is for customers and guests (one free check a day).
  useEffect(() => {
    if (basePath === "/visual-damage" && user && user.role !== UserRole.CUSTOMER) {
      window.location.hash = "/dashboard";
    }
  }, [basePath, user]);

  const isEditProfile = basePath === "/profile/edit";

  const profileIdMatch = !isEditProfile
    ? basePath.match(/^\/profile\/(.+)$/)
    : null;
  const profileId = profileIdMatch ? profileIdMatch[1] : null;

  const bookServiceMatch = basePath.match(/^\/book\/(.+)$/);
  const bookServiceId = bookServiceMatch ? bookServiceMatch[1] : null;

  const bookingConfirmationMatch = basePath.match(
    /^\/booking-confirmation\/(.+)$/,
  );
  const bookingConfirmationId = bookingConfirmationMatch
    ? bookingConfirmationMatch[1]
    : null;

  // A guest who picks a pro (or wants a second photo check) has to sign in
  // first. Remember the page, so they come back to it instead of starting over.
  const returnTo = useRef<string | null>(null);

  const navigate = (path: string) => {
    const signingIn = /^\/(login|register)\b/.test(path);
    if (!signingIn) returnTo.current = null;
    else if (basePath.startsWith("/book/") || basePath === "/visual-damage") returnTo.current = currentPath;

    // Clicking the same section link twice doesn't change the address, so
    // no page would react to it: scroll there directly.
    const section = path.match(/[?&]section=(\w+)/)?.[1];
    if (section && window.location.hash === `#${path}`) {
      document.getElementById(section)?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    window.location.hash = path;
  };

  /** The current access token (kept in memory by lib/session, refreshed automatically). */
  const getToken = (): string => getAccessToken();

  const handleLogin = async (
    email: string,
    role: UserRole,
    password?: string,
  ): Promise<{ success: boolean; message?: string }> => {
    if (!password) return { success: false, message: "Password required" };

    try {
      const result = await apiLogin(email.trim(), password);
      if (!result.success) return { success: false, message: result.message };

      const profile = await loadProfile();
      if (!profile.success) {
        await apiLogout();
        return { success: false, message: profile.message };
      }

      // The login form asks which kind of account you're signing in to.
      if (profile.role !== role) {
        await apiLogout();
        setUser(null);
        setIsAuthenticated(false);
        return {
          success: false,
          message: `Invalid role selected. This account is registered as a ${profile.role.toLowerCase()}.`,
        };
      }

      // All authenticated users land on /dashboard; the route renders the
      // role-appropriate view (CustomerDashboard or ProviderDashboard).
      navigate(
        profile.role === UserRole.ADMIN ? "/admin/complaints"
          : profile.role === UserRole.CUSTOMER ? returnTo.current ?? "/dashboard"
          : "/dashboard",
      );
      return { success: true };
    } catch (err) {
      console.error("Login failed", err);
      return { success: false, message: "Login failed. Please try again." };
    }
  };

  const handleLogout = async () => {
    await apiLogout();
    setIsAuthenticated(false);
    setUser(null);
    navigate("/");
  };

  const handleRegister = async (
    email: string,
    role: UserRole,
    password?: string,
    name?: string,
    phone?: string,
    _dob?: string,
    _street?: string,
    _city?: string,
    _state?: string,
    _zip?: string,
    providerMeta?: ProviderRegistrationMeta,
  ): Promise<{ success: boolean; message?: string }> => {
    if (!password) return { success: false, message: "Password required" };

    try {
      const isProvider = String(role).toLowerCase() === "provider";

      // Providers pick trades by name ("Plumbing"); the API wants category IDs.
      let provider:
        | {
            business_name: string;
            description?: string;
            category_ids: number[];
          }
        | undefined;
      if (isProvider && providerMeta) {
        const resp = await fetch(`${API_BASE}/api/categories`);
        const json = await resp.json().catch(() => ({}));
        const categories: { id: number; name: string; slug: string }[] =
          json?.data ?? [];
        const idFor = (label: string) =>
          categories.find(
            (c) =>
              c.name.toLowerCase() === label.toLowerCase() ||
              c.slug === label.toLowerCase(),
          )?.id;
        const categoryIds = providerMeta.services
          .map((s) => idFor(s.category))
          .filter((id): id is number => typeof id === "number");
        if (categoryIds.length === 0) {
          return {
            success: false,
            message: "Please choose at least one service category.",
          };
        }
        provider = {
          business_name: providerMeta.businessName.trim(),
          description: providerMeta.description?.trim() || undefined,
          category_ids: [...new Set(categoryIds)],
        };
      }

      // Date of birth and address aren't part of sign-up on the new API yet;
      // they're added to the profile after registration.
      const result = await apiRegister({
        email: email.trim(),
        password,
        full_name: (name || email.split("@")[0]).trim(),
        phone: toE164(phone),
        role: isProvider ? "provider" : "customer",
        provider,
      });
      if (!result.success) return { success: false, message: result.message };

      // Registration also logs the user in (the API returns a session).
      const profile = await loadProfile();
      if (!profile.success) return { success: false, message: profile.message };

      navigate(isProvider ? "/dashboard" : returnTo.current ?? "/dashboard");
      return { success: true };
    } catch (err) {
      console.error("Register failed", err);
      return {
        success: false,
        message: "An unexpected error occurred. Please try again.",
      };
    }
  };

  const renderContent = () => {
    if (isProtectedPath && !isAuthenticated) {
      return null;
    }

    if (isEditProfile) {
      return (
        <EditProfile
          onNavigate={navigate}
          currentUser={user}
          onProfileUpdate={(newName) => {
            setUser((prev) => (prev ? { ...prev, name: newName } : prev));
          }}
        />
      );
    }

    if (profileId) {
      return (
        <Profile
          profileId={profileId}
          onNavigate={navigate}
          initialType={initialProfileType || undefined}
          currentUser={user}
        />
      );
    }

    if (bookServiceId) {
      return (
        <ServiceProviders
          serviceId={bookServiceId}
          onNavigate={navigate}
          user={user}
          token={getToken()}
        />
      );
    }

    if (bookingConfirmationId) {
      return (
        <BookingConfirmation
          bookingId={bookingConfirmationId}
          token={getToken()}
          onNavigate={navigate}
        />
      );
    }

    switch (basePath) {
      case "/":
        return (
          <Home
            onNavigate={navigate}
            user={user}
            section={searchParams.get("section")}
          />
        );
      case "/browse-services":
        return (
          <BrowseServices
            // A new ?q= (e.g. from the home page search) starts a fresh page.
            key={searchParams.get("q") ?? ""}
            user={user}
            token={getToken()}
            onNavigate={navigate}
            initialQuery={searchParams.get("q") ?? ""}
          />
        );
      case "/login":
        return (
          <Login
            onLogin={handleLogin}
            onRegisterClick={() => navigate("/register")}
          />
        );
      case "/my-bookings":
        return isAuthenticated ? (
          user && String(user.role).toLowerCase() === "provider" ? (
            <ProviderBookings token={getToken()} onNavigate={navigate} />
          ) : (
            <CustomerDashboard
              user={user}
              token={getToken()}
              onNavigate={navigate}
            />
          )
        ) : null;
      case "/register":
        return (
          <Register
            key={searchParams.get("role") ?? ""}
            initialRole={
              searchParams.get("role") === "provider"
                ? UserRole.PROVIDER
                : UserRole.CUSTOMER
            }
            onRegister={handleRegister}
            onLoginClick={() => navigate("/login")}
          />
        );
      case "/admin/complaints":
        return isAuthenticated && user?.role === UserRole.ADMIN
          ? <AdminComplaints />
          : <NotFoundPage onHome={() => navigate("/")} />;

      case "/dashboard":
        // Route to the role-appropriate dashboard. ProviderDashboard also
        // performs its own role check internally as a safety net.
        if (user?.role === UserRole.ADMIN) return <AdminComplaints />;
        if (user && String(user.role).toLowerCase() === "customer") {
          return (
            <CustomerDashboard
              user={user}
              token={getToken()}
              onNavigate={navigate}
            />
          );
        }
        return (
          <ProviderDashboard
            user={user}
            token={getToken()}
            onNavigate={navigate}
          />
        );

      case "/my-business":
        // Providers only: what they offer, prices, hours and time off.
        return isAuthenticated && user && String(user.role).toLowerCase() === "provider"
          ? <MyBusiness onNavigate={navigate} />
          : <NotFoundPage onHome={() => navigate("/")} />;

      case "/faq":
        return (
          <FAQ
            userRole={user?.role?.toLowerCase() as "customer" | "provider"}
          />
        );
      case "/visual-damage": {
        // Wait until we know who this is; providers are being sent away (above).
        if (!authRestored || (user && user.role !== UserRole.CUSTOMER)) {
          return (
            <div className="flex flex-col items-center justify-center min-h-[50vh] px-4 text-center text-slate-500 text-sm">
              Redirecting…
            </div>
          );
        }
        return <VisualDamageAssessment onNavigate={navigate} isGuest={!user} />;
      }
    }

    // Unknown paths.
    return <NotFoundPage onHome={() => navigate("/")} />;
  };

  return (
    <div className="min-h-screen bg-transparent">
      <Navbar
        user={user}
        onLogout={handleLogout}
        onNavigate={navigate}
        currentPath={currentPath}
      />
      <main>{renderContent()}</main>

      {/* The assistant answers about your own bookings; admins have none. */}
      {basePath === "/dashboard" && user?.role === UserRole.CUSTOMER && (
        <PhotoCheckButton onClick={() => navigate("/visual-damage")} />
      )}
      {features.chatbot && user?.role !== UserRole.ADMIN && <Chatbot user={user} />}
    </div>
  );
};

export default App;
