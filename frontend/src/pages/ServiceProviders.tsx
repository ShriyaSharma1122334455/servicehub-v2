import React, { useState, useEffect } from "react";
import {
  VerificationBadge,
  type VerificationStatusType,
} from "../components/VerificationBadge";
import { ArrowLeft, Star, DollarSign, Clock, ExternalLink, CalendarCheck } from "lucide-react";
import type { User } from "../../types";
import { BookingModal } from "../components/BookingModal";
import {
  CATEGORY_EMOJI,
  formatDuration,
  formatNextAvailable,
  formatPrice,
  formatStartingPrice,
  toCatalogService,
  type CatalogService,
} from "../lib/catalog";

interface ServiceReview {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  reviewer: { full_name: string; avatar_url: string | null } | null;
}

type ServiceDetail = CatalogService;

interface ProviderCard {
  id: string;
  businessName: string;
  ratingAvg: number;
  ratingCount: number;
  verificationStatus?: string;
  fullName?: string | null;
  avatarUrl?: string | null;
  priceCents: number | null;
  durationMinutes: number;
  customDescription?: string | null;
  /** Start of their first free slot for this job (ISO), or null. */
  nextAvailable: string | null;
}

function normalizeServiceDetail(raw: Record<string, unknown>): ServiceDetail | null {
  if (raw.id == null) return null;
  return toCatalogService(raw as Parameters<typeof toCatalogService>[0]);
}

function normalizeProviderCard(raw: Record<string, unknown>): ProviderCard {
  return {
    id: String(raw.id ?? raw._id ?? ""),
    businessName: String(raw.business_name ?? raw.businessName ?? ""),
    ratingAvg: Number(raw.rating_avg ?? raw.ratingAvg ?? 0),
    ratingCount: Number(raw.rating_count ?? raw.ratingCount ?? 0),
    fullName: (raw.full_name ?? raw.fullName) as string | null | undefined,
    avatarUrl: (raw.avatar_url ?? raw.avatarUrl) as string | null | undefined,
    priceCents: raw.price_cents == null ? null : Number(raw.price_cents),
    durationMinutes: Number(raw.duration_minutes ?? 0),
    customDescription: (raw.custom_description ?? raw.customDescription) as
      | string
      | null
      | undefined,
    nextAvailable: (raw.next_available as string | null | undefined) ?? null,
  };
}

interface ServiceProvidersProps {
  serviceId: string;
  onNavigate: (path: string) => void;
  user?: User | null;
  /** Supabase access token — required to open BookingModal */
  token?: string;
}

/** Only the top matches are listed; the API may return more. */
const MAX_PROVIDERS_SHOWN = 6;


const ProviderSkeleton: React.FC = () => (
  <div className="glass-panel rounded-2xl p-6 animate-pulse">
    <div className="flex items-center gap-4 mb-4">
      <div className="w-16 h-16 rounded-full bg-slate-200 flex-shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-4 bg-slate-200 rounded-full w-3/4" />
        <div className="h-3 bg-slate-200 rounded-full w-1/2" />
      </div>
    </div>
    <div className="space-y-2">
      <div className="h-3 bg-slate-200 rounded-full w-full" />
      <div className="h-3 bg-slate-200 rounded-full w-5/6" />
    </div>
    <div className="flex gap-2 mt-4">
      <div className="h-6 bg-slate-200 rounded-full w-20" />
      <div className="h-6 bg-slate-200 rounded-full w-16" />
    </div>
    <div className="h-9 bg-slate-200 rounded-full mt-4" />
  </div>
);

export const ServiceProviders: React.FC<ServiceProvidersProps> = ({
  serviceId,
  onNavigate,
  user = null,
  token,
}) => {
  const [service, setService] = useState<ServiceDetail | null>(null);
  const [providers, setProviders] = useState<ProviderCard[]>([]);
  const [totalProviderCount, setTotalProviderCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [bookingTarget, setBookingTarget] = useState<{
    providerId: string;
    providerName: string;
    priceCents: number | null;
  } | null>(null);

  const [serviceReviews, setServiceReviews] = useState<ServiceReview[]>([]);
  const [serviceReviewsAvg, setServiceReviewsAvg] = useState(0);
  const [serviceReviewsCount, setServiceReviewsCount] = useState(0);
  const [serviceReviewsLoading, setServiceReviewsLoading] = useState(false);

  const isCustomer =
    !!user && String(user.role).toLowerCase() === "customer";

  const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000";

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      setLoading(true);
      setError(false);
      try {
        const [svcData, provData] = await Promise.all([
          fetch(`${API_BASE}/api/services/${serviceId}`, { signal }).then((r) => r.json()),
          fetch(`${API_BASE}/api/providers/by-service/${serviceId}`, { signal }).then((r) => r.json()),
        ]);
        if (svcData.success && svcData.data) {
          const svc = normalizeServiceDetail(svcData.data as Record<string, unknown>);
          setService(svc);
          if (!svc) setError(true);
        } else {
          setService(null);
          setError(true);
        }
        if (provData.success && Array.isArray(provData.data)) {
          const all = provData.data.map((row: Record<string, unknown>) =>
            normalizeProviderCard(row),
          );
          // The list is one page; the service knows how many providers offer it in total.
          const total = Number((svcData?.data as { provider_count?: number } | undefined)?.provider_count ?? 0);
          setTotalProviderCount(Math.max(all.length, total));
          const ranked = [...all].sort((a, b) => {
            if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
            return b.ratingCount - a.ratingCount;
          });
          setProviders(ranked.slice(0, MAX_PROVIDERS_SHOWN));
        } else {
          setProviders([]);
          setTotalProviderCount(0);
        }
      } catch {
        if (!signal.aborted) setError(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    load();
    return () => controller.abort();
  }, [serviceId, API_BASE]);

  // Fetch aggregate reviews for this service (SER-82)
  useEffect(() => {
    const controller = new AbortController();
    async function loadServiceReviews() {
      setServiceReviewsLoading(true);
      try {
        const res = await fetch(
          `${API_BASE}/api/reviews/service/${serviceId}?limit=5`,
          { signal: controller.signal },
        );
        const data = await res.json();
        if (controller.signal.aborted || !data.success) return;
        const payload = data.data ?? {};
        setServiceReviews(Array.isArray(payload.reviews) ? payload.reviews : []);
        setServiceReviewsAvg(payload.avgRating ?? 0);
        setServiceReviewsCount(payload.count ?? 0);
      } catch (err) {
        // Swallow abort noise; other failures are non-fatal — section
        // just won't render.
        if ((err as { name?: string })?.name !== "AbortError") {
          // intentionally silent
        }
      } finally {
        if (!controller.signal.aborted) setServiceReviewsLoading(false);
      }
    }
    loadServiceReviews();
    return () => controller.abort();
  }, [serviceId, API_BASE]);

  const categorySlug = service?.category?.slug ?? "";
  const categoryIcon = CATEGORY_EMOJI[categorySlug] ?? "🔧";

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">

      {/* Back button */}
      <button
        onClick={() => onNavigate("/")}
        className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900 transition-colors mb-8"
      >
        <ArrowLeft size={16} />
        Back to Home
      </button>

      {/* Page header */}
      <div className="mb-10">
        {loading ? (
          <div className="animate-pulse space-y-3">
            <div className="h-8 bg-slate-200 rounded-full w-1/3" />
            <div className="h-4 bg-slate-200 rounded-full w-1/4" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <span className="text-4xl mb-3">⚠️</span>
            <p className="text-slate-700 font-semibold">Service not found</p>
            <p className="text-slate-400 text-sm mt-1">
              The service you're looking for doesn't exist or was removed.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 mb-2">
              <span className="text-4xl">{categoryIcon}</span>
              <h1 className="text-3xl font-bold text-slate-900 tracking-tight">
                {service?.name}
              </h1>
            </div>
            <p className="text-slate-500 font-medium">
              {totalProviderCount > 0 ? (
                <>
                  Showing {providers.length} of {totalProviderCount} provider
                  {totalProviderCount !== 1 ? "s" : ""}
                  {totalProviderCount > MAX_PROVIDERS_SHOWN && (
                    <span className="text-slate-400">
                      {" "}
                      (top-rated matches)
                    </span>
                  )}
                </>
              ) : (
                <>No providers available</>
              )}
              {service && totalProviderCount > 0 && (
                <span className="ml-2 text-slate-400">
                  · {formatStartingPrice(service)} · {formatDuration(service.durationMinutes)}
                </span>
              )}
            </p>
          </>
        )}
      </div>

      {/* Provider grid */}
      {loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <ProviderSkeleton key={i} />
          ))}
        </div>
      )}

      {!loading && !error && providers.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <span className="text-5xl mb-4">🔍</span>
          <p className="text-slate-700 font-semibold text-lg">No providers available yet</p>
          <p className="text-slate-400 text-sm mt-2 max-w-xs">
            No providers are currently offering this service. Check back soon!
          </p>
        </div>
      )}

      {!loading && !error && providers.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {providers.map((provider) => (
            <div
              key={provider.id}
              className="glass-panel rounded-2xl p-6 flex flex-col hover:shadow-lg hover:bg-white/90 transition-all duration-300"
            >
              {/* Avatar + name row */}
              <div className="flex items-center gap-4 mb-4">
                {provider.avatarUrl ? (
                  <img
                    src={provider.avatarUrl}
                    alt={provider.businessName}
                    className="w-16 h-16 rounded-full object-cover border-2 border-white shadow-md flex-shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-gradient-to-br from-teal-400 to-emerald-500 flex items-center justify-center text-white text-xl font-bold flex-shrink-0 shadow-md">
                    {provider.businessName.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="font-bold text-slate-900 text-base leading-snug truncate">
                    {provider.businessName}
                  </h3>
                  {provider.verificationStatus && (
                    <VerificationBadge
                      status={
                        (provider.verificationStatus as VerificationStatusType) ||
                        "unverified"
                      }
                      className="mt-0.5"
                    />
                  )}
                  {provider.fullName && (
                    <p className="text-xs text-slate-500 truncate">{provider.fullName}</p>
                  )}
                  {/* Star rating */}
                  <div className="flex items-center gap-1 mt-1">
                    <Star size={12} className="text-amber-400 fill-amber-400" />
                    <span className="text-xs font-bold text-slate-700">
                      {provider.ratingAvg > 0 ? provider.ratingAvg.toFixed(1) : "New"}
                    </span>
                    {provider.ratingCount > 0 && (
                      <span className="text-xs text-slate-400">
                        ({provider.ratingCount})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Description */}
              <p className="text-sm text-slate-500 line-clamp-2 mb-4 flex-1">
                {provider.customDescription ?? service?.description ?? ""}
              </p>

              {/* Price + duration chips */}
              <div className="flex flex-wrap gap-2 mb-4">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2.5 py-1 rounded-full">
                  <DollarSign size={11} />
                  {provider.priceCents != null
                    ? formatPrice(provider.priceCents, service?.priceUnit)
                    : "—"}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-100 px-2.5 py-1 rounded-full">
                  <Clock size={11} />
                  {formatDuration(provider.durationMinutes || service?.durationMinutes || 0)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border ${
                    provider.nextAvailable &&
                    new Date(provider.nextAvailable).toDateString() === new Date().toDateString()
                      ? "text-emerald-700 bg-emerald-50 border-emerald-100"
                      : "text-slate-600 bg-slate-50 border-slate-100"
                  }`}
                >
                  <CalendarCheck size={11} />
                  Next: {formatNextAvailable(provider.nextAvailable)}
                </span>
              </div>

              {/* Action buttons */}
              <div className="flex gap-2 mt-auto">
                <button
                  type="button"
                  onClick={() => onNavigate(`/profile/${provider.id}?type=provider`)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-50 text-slate-600 font-semibold text-sm border border-slate-100 hover:bg-slate-100 transition-colors"
                >
                  <ExternalLink size={13} />
                  View Profile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!user) {
                      onNavigate("/login");
                      return;
                    }
                    if (!isCustomer) {
                      onNavigate("/login");
                      return;
                    }
                    if (!token) {
                      onNavigate("/login");
                      return;
                    }
                    setBookingTarget({
                      providerId: provider.id,
                      providerName: provider.businessName,
                      priceCents: provider.priceCents,
                    });
                  }}
                  className={`flex-1 py-2.5 rounded-xl font-bold text-sm transition-colors shadow-md active:scale-[0.98] ${
                    isCustomer && token
                      ? "bg-teal-600 text-white hover:bg-teal-700 shadow-teal-100"
                      : "bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200 shadow-none"
                  }`}
                >
                  {isCustomer ? "Book" : "Sign in to book"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── What customers say (SER-82 service-level reviews) ── */}
      {(serviceReviewsLoading || serviceReviewsCount > 0) && (
        <div className="mt-8 pb-2">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-700 flex items-center gap-2">
              <Star size={16} className="fill-amber-400 text-amber-400" />
              What customers say
            </h2>
            {serviceReviewsCount > 0 && (
              <div className="flex items-center gap-1.5 text-sm text-slate-500">
                <span className="font-bold text-slate-800">{serviceReviewsAvg.toFixed(1)}</span>
                <div className="flex items-center gap-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      size={11}
                      className={i < Math.round(serviceReviewsAvg) ? "fill-amber-400 text-amber-400" : "fill-slate-200 text-slate-200"}
                    />
                  ))}
                </div>
                <span className="text-xs">({serviceReviewsCount} review{serviceReviewsCount !== 1 ? "s" : ""})</span>
              </div>
            )}
          </div>

          {serviceReviewsLoading && (
            <div className="flex justify-center py-6">
              <div className="h-5 w-5 border-2 border-teal-500 border-t-transparent rounded-full animate-spin" />
            </div>
          )}

          {!serviceReviewsLoading && serviceReviews.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {serviceReviews.map((review) => (
                <div key={review.id} className="glass-panel rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-700">
                      {review.reviewer?.full_name ?? "Customer"}
                    </span>
                    <div className="flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          size={11}
                          className={i < review.rating ? "fill-amber-400 text-amber-400" : "fill-slate-200 text-slate-200"}
                        />
                      ))}
                    </div>
                  </div>
                  {review.comment && (
                    <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                      {review.comment}
                    </p>
                  )}
                  <p className="text-xs text-slate-400">
                    {new Date(review.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {bookingTarget && service && token && (
        <BookingModal
          providerId={bookingTarget.providerId}
          providerName={bookingTarget.providerName}
          serviceId={String(service.id)}
          serviceName={service.name}
          servicePrice={(bookingTarget.priceCents ?? service.minPriceCents ?? 0) / 100}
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
