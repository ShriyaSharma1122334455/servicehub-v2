import React, { useState, useEffect } from "react";
import { Search, Star, Clock, CalendarCheck, X } from "lucide-react";
import type { User, Provider } from "../../types";
import { API_BASE } from "../lib/session";
import { BookingModal } from "../components/BookingModal";
import {
  CATEGORY_EMOJI,
  formatDuration,
  formatNextAvailable,
  formatPrice,
  formatStartingPrice,
  toCatalogService,
  type CatalogCategory,
  type CatalogService,
  type PriceUnit,
} from "../lib/catalog";

interface BrowseServicesProps {
  user: User | Provider | null;
  token: string;
  onNavigate: (path: string) => void;
  /** Search text to start with, e.g. from the home page search bar. */
  initialQuery?: string;
}

/** One result from GET /api/search: a provider's offer for a service. */
interface Offer {
  offer_id: string;
  price_cents: number;
  duration_minutes: number;
  next_available: string | null;
  service: { id: number; name: string; slug: string; price_unit: PriceUnit };
  category: CatalogCategory;
  provider: {
    id: string;
    business_name: string;
    full_name: string;
    avatar_url: string | null;
    rating_avg: number | null;
    rating_count: number;
    is_fully_verified: boolean;
  };
}

type Sort = "" | "relevance" | "price" | "rating";

const SEARCH_DELAY_MS = 300;   // wait until typing pauses before searching

/** Same calendar day as now, in the viewer's time zone. */
const isToday = (iso: string | null) =>
  !!iso && new Date(iso).toDateString() === new Date().toDateString();

const selectClass =
  "bg-white border border-slate-200 rounded-full px-4 py-2 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900 cursor-pointer";

export const BrowseServices: React.FC<BrowseServicesProps> = ({
  user,
  token,
  onNavigate,
  initialQuery = "",
}) => {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [services, setServices] = useState<CatalogService[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);   // "Try again" loads everything once more

  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim());
  const [activeCategoryId, setActiveCategoryId] = useState<number | "all">("all");
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState("");
  const [availableToday, setAvailableToday] = useState(false);
  const [sort, setSort] = useState<Sort>("");

  const [bookingTarget, setBookingTarget] = useState<Offer | null>(null);
  const isCustomer = !!user && String(user.role).toLowerCase() === "customer";

  // Text or any filter → show bookable offers from /api/search.
  // Nothing → show the catalog of services, as before.
  const searching = !!(debouncedQuery || maxPrice || minRating || availableToday || sort);

  useEffect(() => {
    fetch(`${API_BASE}/api/categories`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.data) setCategories(data.data);
      })
      .catch((err) => console.error("Error fetching categories:", err));
  }, [attempt]);

  // Debounce: one request when the user pauses, not one per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    // A newer search cancels the one still in flight, so an older, slower
    // response can never overwrite newer results.
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (activeCategoryId !== "all") params.set("category", String(activeCategoryId));

    let url: string;
    if (searching) {
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (maxPrice) params.set("maxPrice", maxPrice);
      if (minRating) params.set("minRating", minRating);
      if (availableToday) params.set("availableToday", "true");
      if (sort) params.set("sort", sort);
      params.set("limit", "24");
      url = `${API_BASE}/api/search?${params}`;
    } else {
      params.set("limit", "100");
      url = `${API_BASE}/api/services?${params}`;
    }

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setFailed(false);
    fetch(url, { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => {
        // An error answer isn't the same as "no results".
        if (!data.success || !Array.isArray(data.data)) throw new Error(data.error ?? "Unexpected answer");
        const rows = data.data;
        if (searching) {
          setOffers(rows as Offer[]);
          setTotal(Number(data.total ?? rows.length));
        } else {
          setServices(rows.map(toCatalogService));
        }
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        console.error("Error loading results:", err);
        setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [searching, debouncedQuery, activeCategoryId, maxPrice, minRating, availableToday, sort, attempt]);

  const clearAll = () => {
    setQuery("");
    setDebouncedQuery("");
    setActiveCategoryId("all");
    setMaxPrice("");
    setMinRating("");
    setAvailableToday(false);
    setSort("");
  };

  const startBooking = (offer: Offer) => {
    if (!isCustomer || !token) {
      onNavigate("/login");
      return;
    }
    setBookingTarget(offer);
  };

  const renderSkeletons = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="animate-pulse bg-slate-100 rounded-2xl h-64"></div>
      ))}
    </div>
  );

  const renderFailed = () => (
    <div role="alert" className="flex flex-col items-center justify-center py-20 text-center glass-panel rounded-3xl">
      <p className="text-xl font-bold text-slate-800">We couldn’t load the services</p>
      <p className="text-slate-500 mt-2 max-w-sm">Check your connection, then try again.</p>
      <button
        onClick={() => setAttempt((n) => n + 1)}
        className="mt-6 px-6 py-2.5 bg-slate-900 text-white rounded-full text-sm font-bold hover:bg-slate-800 transition-colors"
      >
        Try again
      </button>
    </div>
  );

  const renderEmpty = () => (
    <div className="flex flex-col items-center justify-center py-20 text-center glass-panel rounded-3xl">
      <p className="text-xl font-bold text-slate-800">
        {searching ? "No matches" : "No services found"}
      </p>
      <p className="text-slate-500 mt-2 max-w-sm">
        {availableToday
          ? "Nobody matching has a free slot left today. Try without “Available today”."
          : "Try different words or fewer filters."}
      </p>
      <button
        onClick={clearAll}
        className="mt-6 px-6 py-2.5 bg-slate-900 text-white rounded-full text-sm font-bold hover:bg-slate-800 transition-colors"
      >
        Clear search and filters
      </button>
    </div>
  );

  const renderOffer = (offer: Offer) => {
    const today = isToday(offer.next_available);
    return (
      <div key={offer.offer_id} className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-bold uppercase tracking-wider">
            {CATEGORY_EMOJI[offer.category.slug] ?? ""} {offer.category.name}
          </span>
          {offer.provider.is_fully_verified && (
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-bold uppercase tracking-wider">
              Verified
            </span>
          )}
        </div>

        <div>
          <h3 className="text-lg font-bold text-slate-900 leading-tight">{offer.service.name}</h3>
          <button
            type="button"
            onClick={() => onNavigate(`/profile/${offer.provider.id}?type=provider`)}
            className="text-sm font-semibold text-teal-700 hover:underline"
          >
            {offer.provider.business_name}
          </button>
          <div className="flex items-center gap-1 mt-1">
            <Star size={12} className="text-amber-400 fill-amber-400" />
            <span className="text-xs font-bold text-slate-700">
              {offer.provider.rating_avg != null ? offer.provider.rating_avg.toFixed(1) : "New"}
            </span>
            {offer.provider.rating_count > 0 && (
              <span className="text-xs text-slate-400">({offer.provider.rating_count})</span>
            )}
          </div>
        </div>

        <div
          className={`inline-flex items-center gap-1.5 self-start text-xs font-semibold px-2.5 py-1 rounded-full ${
            today
              ? "bg-emerald-50 text-emerald-700 border border-emerald-100"
              : "bg-slate-50 text-slate-600 border border-slate-100"
          }`}
        >
          <CalendarCheck size={12} />
          Next available: {formatNextAvailable(offer.next_available)}
        </div>

        <div className="flex items-center justify-between pt-3 border-t border-slate-100 mt-auto">
          <span className="text-lg font-black text-slate-900">
            {formatPrice(offer.price_cents, offer.service.price_unit)}
          </span>
          <span className="inline-flex items-center gap-1 text-sm font-bold text-slate-600">
            <Clock size={13} />
            {formatDuration(offer.duration_minutes)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => startBooking(offer)}
          className="bg-slate-900 text-white rounded-full px-4 py-2 text-sm font-bold hover:bg-slate-800"
        >
          {isCustomer ? "Book" : "Sign in to book"}
        </button>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-7xl mx-auto space-y-6">

        {/* Header and search */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Browse Services</h1>
            <p className="mt-2 text-slate-500 text-sm">
              Search by service or provider — typos are fine.
            </p>
          </div>
          <div className="w-full md:w-96 relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 h-5 w-5" />
            {/* type="text", not "search": the browser's own clear button
                would sit next to ours. */}
            <input
              type="text"
              role="searchbox"
              aria-label="Search services and providers"
              placeholder="Try “drain cleaning” or “plumber”"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="glass-input w-full pl-12 pr-10 py-3 rounded-2xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Categories */}
        <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide">
          <button
            onClick={() => setActiveCategoryId("all")}
            className={`${
              activeCategoryId === "all"
                ? "bg-slate-900 text-white rounded-full px-4 py-2 text-sm font-bold"
                : "bg-slate-100 text-slate-600 rounded-full px-4 py-2 text-sm font-medium hover:bg-slate-200"
            } whitespace-nowrap shrink-0 transition-all`}
          >
            All Services
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setActiveCategoryId(cat.id)}
              className={`${
                activeCategoryId === cat.id
                  ? "bg-slate-900 text-white rounded-full px-4 py-2 text-sm font-bold"
                  : "bg-slate-100 text-slate-600 rounded-full px-4 py-2 text-sm font-medium hover:bg-slate-200"
              } whitespace-nowrap shrink-0 flex items-center gap-2 transition-all`}
            >
              {CATEGORY_EMOJI[cat.slug] && <span aria-hidden="true">{CATEGORY_EMOJI[cat.slug]}</span>}
              {cat.name}
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Maximum price" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} className={selectClass}>
            <option value="">Any price</option>
            <option value="50">Under $50</option>
            <option value="100">Under $100</option>
            <option value="200">Under $200</option>
          </select>
          <select aria-label="Minimum rating" value={minRating} onChange={(e) => setMinRating(e.target.value)} className={selectClass}>
            <option value="">Any rating</option>
            <option value="4">4★ and up</option>
            <option value="4.5">4.5★ and up</option>
          </select>
          <button
            type="button"
            aria-pressed={availableToday}
            onClick={() => setAvailableToday((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold border transition-colors ${
              availableToday
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
            }`}
          >
            <CalendarCheck size={14} />
            Available today
          </button>
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={selectClass}>
            <option value="">{debouncedQuery ? "Best match" : "Top rated"}</option>
            <option value="price">Lowest price</option>
            <option value="rating">Top rated</option>
          </select>
          {searching && !loading && !failed && (
            <span className="text-sm text-slate-500">
              {total} result{total === 1 ? "" : "s"}
              {debouncedQuery && <> for “{debouncedQuery}”</>}
            </span>
          )}
        </div>

        {/* Results */}
        {loading ? (
          renderSkeletons()
        ) : failed ? (
          renderFailed()
        ) : searching ? (
          offers.length === 0 ? renderEmpty() : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {offers.map(renderOffer)}
            </div>
          )
        ) : services.length === 0 ? (
          renderEmpty()
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {services.map((service) => (
              <div key={service.id} className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
                <div className="flex justify-between items-start">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap gap-2">
                      {service.category?.name && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-bold uppercase tracking-wider">
                          {service.category.name}
                        </span>
                      )}
                      {service.providerCount > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 text-[10px] font-bold uppercase tracking-wider">
                          {service.providerCount} {service.providerCount === 1 ? "provider" : "providers"}
                        </span>
                      )}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 leading-tight">
                      {service.name}
                    </h3>
                  </div>
                </div>

                <p className="text-sm text-slate-500 line-clamp-2">
                  {service.description}
                </p>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 mt-2">
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Price</span>
                    <span className="text-lg font-black text-slate-900">
                      {formatStartingPrice(service)}
                    </span>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Duration</span>
                    <span className="text-sm font-bold text-slate-700">
                      {formatDuration(service.durationMinutes)}
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => onNavigate(`/book/${service.id}`)}
                  className="bg-slate-900 text-white rounded-full px-4 py-2 text-sm font-bold hover:bg-slate-800 mt-auto"
                >
                  See providers
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {bookingTarget && token && (
        <BookingModal
          providerId={bookingTarget.provider.id}
          providerName={bookingTarget.provider.business_name}
          serviceId={String(bookingTarget.service.id)}
          serviceName={bookingTarget.service.name}
          servicePrice={bookingTarget.price_cents / 100}
          token={token}
          onClose={() => setBookingTarget(null)}
          onSuccess={(bookingId) => {
            setBookingTarget(null);
            onNavigate(`/booking-confirmation/${bookingId}`);
          }}
        />
      )}
    </div>
  );
};
