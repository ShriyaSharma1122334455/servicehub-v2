import React, { useState, useEffect } from "react";
import { Search, X } from "lucide-react";
import type { User, Provider } from "../../types";
import { API_BASE } from "../lib/session";
import { BookingModal } from "../components/BookingModal";
import { ServiceRow, WorkRow } from "../components/ServiceRow";
import {
  formatDuration,
  formatNextAvailable,
  formatPrice,
  toCatalogService,
  type CatalogCategory,
  type CatalogService,
  type PriceUnit,
} from "../lib/catalog";
import { servicePhoto } from "../lib/servicePhotos";
import { isZip, milesAway, savedZip, saveZip } from "../lib/zip";
import styles from "./Screens.module.css";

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
  /** Only when searching near a ZIP. */
  distance_miles?: number;
  service: { id: number; name: string; slug: string; price_unit: PriceUnit };
  category: CatalogCategory;
  provider: {
    id: string;
    business_name: string;
    full_name: string;
    avatar_url: string | null;
    rating_avg: number | null;
    rating_count: number;
    is_demo: boolean;
  };
}

type Sort = "" | "relevance" | "price" | "rating";

const SEARCH_DELAY_MS = 300;   // wait until typing pauses before searching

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
  const [zip, setZip] = useState(() => savedZip() ?? "");
  const nearZip = isZip(zip) ? zip : "";
  const [zipProblem, setZipProblem] = useState<string | null>(null);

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
      if (nearZip) params.set("zip", nearZip);
      params.set("limit", "24");
      url = `${API_BASE}/api/search?${params}`;
    } else {
      params.set("limit", "100");
      url = `${API_BASE}/api/services?${params}`;
    }

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setFailed(false);
    setZipProblem(null);
    fetch(url, { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => {
        if (data.code === "ZIP_UNKNOWN") return setZipProblem(data.error);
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
  }, [searching, debouncedQuery, activeCategoryId, maxPrice, minRating, availableToday, sort, nearZip, attempt]);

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

  const message = (title: string, text: string, label: string, onClick: () => void, alert = false) => (
    <div className={styles.message} role={alert ? "alert" : undefined}>
      <h2>{title}</h2>
      <p>{text}</p>
      <button type="button" onClick={onClick} className={`${styles.btn} ${styles.plum}`}>{label}</button>
    </div>
  );

  const renderResults = () => {
    if (loading) {
      return (
        <div className={`${styles.works} ${styles.group}`} aria-label="Loading">
          {[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className={styles.bone} />)}
        </div>
      );
    }
    if (failed) {
      return message("We couldn’t load the services", "Check your connection, then try again.",
        "Try again", () => setAttempt((n) => n + 1), true);
    }
    if (zipProblem) {
      return message("Check the ZIP code", zipProblem, "Search without a ZIP", () => setZip(""), true);
    }
    if (searching && offers.length === 0 && nearZip) {
      return message(`No matches near ${nearZip}`,
        "Nobody who comes to this ZIP fits your search. Try fewer filters or look everywhere.",
        "Look everywhere", () => setZip(""));
    }
    if ((searching ? offers : services).length === 0) {
      return message("No matches",
        availableToday
          ? "Nobody matching has a free time left today. Try without “Available today”."
          : "Try different words or fewer filters.",
        "Clear search and filters", clearAll);
    }
    if (searching) {
      return (
        <section className={styles.group}>
          <h2>{total} {total === 1 ? "match" : "matches"}{debouncedQuery && <> for “{debouncedQuery}”</>}{nearZip && <> near {nearZip}</>}</h2>
          {offers.some((o) => o.provider.is_demo) && (
            <p className={styles.fine}>Profiles marked (demo) are samples to try ServiceHub with. Nobody will come to your home.</p>
          )}
          <ul className={styles.works}>
            {offers.map((offer) => (
              <WorkRow
                key={offer.offer_id}
                name={offer.service.name}
                photo={servicePhoto(offer.service.slug, offer.category.slug)}
                rating={offer.provider.rating_avg}
                ratingCount={offer.provider.rating_count}
                price={formatPrice(offer.price_cents, offer.service.price_unit)}
                time={formatDuration(offer.duration_minutes)}
                about={[
                  offer.distance_miles != null && milesAway(offer.distance_miles),
                  `Next free: ${formatNextAvailable(offer.next_available)}`,
                ].filter(Boolean).join(". ")}
                action="Book"
                actionLabel={`Book ${offer.service.name} with ${offer.provider.business_name}`}
                onAction={() => startBooking(offer)}
              >
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${offer.provider.id}?type=provider`)}
                  className={styles.link}
                >
                  {offer.provider.business_name}
                </button>
              </WorkRow>
            ))}
          </ul>
        </section>
      );
    }
    // The API returns services in category order, so each group stays together.
    const groups = new Map<string, CatalogService[]>();
    for (const service of services) {
      const name = service.category?.name ?? "Other";
      groups.set(name, [...(groups.get(name) ?? []), service]);
    }
    return [...groups].map(([name, list]) => (
      <section key={name} className={styles.group}>
        <h2>{name}</h2>
        <ul className={styles.works}>
          {list.map((service) => <ServiceRow key={service.id} service={service} onNavigate={onNavigate} />)}
        </ul>
      </section>
    ));
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>What needs doing?</h1>

      <div className={styles.search}>
        <Search size={22} aria-hidden />
        {/* type="text", not "search": the browser's own clear button
            would sit next to ours. */}
        <input
          type="text"
          role="searchbox"
          aria-label="Search services and pros"
          placeholder="Try “drain cleaning” or “plumber”"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={20} /></button>
        )}
      </div>

      <div className={styles.chips}>
        {[{ id: "all" as const, name: "Everything" }, ...categories].map((cat) => (
          <button
            key={cat.id}
            type="button"
            aria-pressed={activeCategoryId === cat.id}
            onClick={() => setActiveCategoryId(cat.id)}
            className={styles.chip}
          >
            {cat.name}
          </button>
        ))}
      </div>

      <div className={styles.chips}>
        {searching && (
          <label className={`${styles.chip} ${styles.zipChip}`}>
            Near ZIP
            <input
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={5}
              placeholder="07105"
              value={zip}
              onChange={(e) => {
                const next = e.target.value.replace(/[^0-9]/g, "");
                setZip(next);
                if (isZip(next)) saveZip(next);
              }}
            />
          </label>
        )}
        <button type="button" aria-pressed={availableToday} onClick={() => setAvailableToday((v) => !v)} className={styles.chip}>
          Available today
        </button>
        <select aria-label="Maximum price" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} className={styles.chip}>
          <option value="">Any price</option>
          <option value="50">Under $50</option>
          <option value="100">Under $100</option>
          <option value="200">Under $200</option>
        </select>
        <select aria-label="Minimum rating" value={minRating} onChange={(e) => setMinRating(e.target.value)} className={styles.chip}>
          <option value="">Any rating</option>
          <option value="4">4 stars and up</option>
          <option value="4.5">4.5 stars and up</option>
        </select>
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={styles.chip}>
          <option value="">{debouncedQuery ? "Best match" : "Sort by"}</option>
          <option value="price">Lowest price</option>
          <option value="rating">Top rated</option>
        </select>
      </div>

      {renderResults()}

      {bookingTarget && token && (
        <BookingModal
          providerId={bookingTarget.provider.id}
          providerName={bookingTarget.provider.business_name}
          serviceId={String(bookingTarget.service.id)}
          serviceName={bookingTarget.service.name}
          servicePrice={bookingTarget.price_cents / 100}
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
