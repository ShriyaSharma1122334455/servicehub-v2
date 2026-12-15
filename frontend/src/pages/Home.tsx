import React, { useState, useEffect } from "react";
import { ServiceCategory } from "../../types";
import type { User, Provider } from "../../types";
import { ArrowRight, Search } from "lucide-react";
import { ServiceCatalogModal } from "../components/ServiceCatalogModal";

const SERVICE_ICONS: Record<string, string> = {
  [ServiceCategory.CLEANING]: "✨",
  [ServiceCategory.PLUMBING]: "🔧",
  [ServiceCategory.ELECTRICAL]: "⚡",
  [ServiceCategory.PEST_CONTROL]: "🐛",
};

// Map display name → backend slug
const SLUG_MAP: Record<string, string> = {
  [ServiceCategory.CLEANING]: "cleaning",
  [ServiceCategory.PLUMBING]: "plumbing",
  [ServiceCategory.ELECTRICAL]: "electrical",
  [ServiceCategory.PEST_CONTROL]: "pest-control",
};

interface BackendCategory {
  id: string;
  name: string;
  slug: string;
}

interface HomeProps {
  onNavigate: (path: string) => void;
  user: User | Provider | null;
}

export const Home: React.FC<HomeProps> = ({ onNavigate, user }) => {
  const [categories, setCategories] = useState<BackendCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<BackendCategory | null>(null);
  const [heroQuery, setHeroQuery] = useState("");

  const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000";

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE}/api/categories`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        const list = json?.data ?? json;
        if (Array.isArray(list)) setCategories(list);
      })
      .catch((err) => {
        // Ignore abort errors triggered by StrictMode / unmount; log others.
        if (err?.name !== "AbortError") {
          // Silently fail — categories still display, just no modal functionality
        }
      });
    return () => controller.abort();
  }, [API_BASE]);

  const handleCategoryClick = (displayName: string) => {
    const slug = SLUG_MAP[displayName];
    const match = categories.find((c) => c.slug === slug);
    if (match) {
      setActiveCategory(match);
    }
  };

  return (
    <div className="flex flex-col min-h-[calc(100vh-100px)]">
      <section className="relative py-20 lg:py-32 overflow-visible">
        <div className="relative max-w-5xl mx-auto px-4 text-center z-10">
          <h1 className="text-5xl sm:text-7xl lg:text-8xl font-bold text-slate-900 tracking-tighter mb-8 leading-[0.95]">
            Home services, <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-teal-600 to-emerald-500">
              perfected.
            </span>
          </h1>
          <p className="max-w-2xl mx-auto text-xl text-slate-500 mb-12 leading-relaxed font-medium">
            Connect with top-rated professionals for cleaning, repairs, and
            design. Instant booking, transparent pricing.
          </p>
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              const q = heroQuery.trim();
              onNavigate(q ? `/browse-services?q=${encodeURIComponent(q)}` : "/browse-services");
            }}
            className="max-w-xl mx-auto mb-8 flex items-center gap-2 bg-white rounded-full shadow-lg border border-slate-100 pl-5 pr-2 py-2"
          >
            <Search className="h-5 w-5 text-slate-400 shrink-0" />
            <input
              type="search"
              aria-label="Search services and providers"
              placeholder="What do you need? e.g. “leaky sink”"
              value={heroQuery}
              onChange={(e) => setHeroQuery(e.target.value)}
              className="flex-1 bg-transparent text-base text-slate-800 placeholder-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              className="bg-teal-600 text-white px-5 py-2.5 rounded-full font-bold text-sm hover:bg-teal-700 transition-colors"
            >
              Search
            </button>
          </form>
          <div className="flex flex-col sm:flex-row justify-center gap-4">
            {!user ? (
              <button
                onClick={() => onNavigate("/register")}
                className="bg-slate-900 text-white px-8 py-4 rounded-full font-bold text-lg shadow-xl hover:bg-slate-800 hover:scale-105 transition-all flex items-center justify-center gap-2"
              >
                Get Started Free <ArrowRight size={20} />
              </button>
            ) : (
              <button
                onClick={() => onNavigate("/browse-services")}
                className="bg-slate-900 text-white px-8 py-4 rounded-full font-bold text-lg shadow-xl hover:bg-slate-800 hover:scale-105 transition-all flex items-center justify-center gap-2"
              >
                Browse Services <ArrowRight size={20} />
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="py-10 pb-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-bold text-slate-900 mb-12 px-2">
            Explore Categories
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {Object.values(ServiceCategory).map((service) => (
              <div
                key={service}
                onClick={() => handleCategoryClick(service)}
                className="group glass-panel rounded-[2.5rem] p-8 text-center cursor-pointer hover:bg-white/80 hover:scale-[1.02] transition-all duration-500 flex flex-col items-center justify-center h-64 relative overflow-hidden"
              >
                <div className="text-6xl mb-6 group-hover:scale-110 transition-transform duration-500 opacity-70 group-hover:opacity-100">
                  {SERVICE_ICONS[service]}
                </div>
                <h3 className="font-bold text-slate-800 text-lg tracking-tight relative z-10">
                  {service}
                </h3>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="mt-auto py-12 border-t border-slate-200/50 text-center">
        <div className="flex justify-center mb-6">
          <div className="h-10 w-10 bg-slate-900 rounded-xl flex items-center justify-center text-white font-bold">
            S
          </div>
        </div>
        <p className="text-slate-400 text-sm font-medium">
          © 2024 ServiceHub Inc. All rights reserved.
        </p>
      </footer>

      {/* Service catalog modal */}
      {activeCategory && (
        <ServiceCatalogModal
          categoryId={activeCategory.id}
          categoryName={activeCategory.name}
          categoryIcon={SERVICE_ICONS[activeCategory.name] ?? "🔧"}
          onClose={() => setActiveCategory(null)}
          user={user}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
};
