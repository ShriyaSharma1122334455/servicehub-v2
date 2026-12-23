import React from "react";
import { Star } from "lucide-react";
import { formatDuration, formatStartingPrice, type CatalogService } from "../lib/catalog";
import { servicePhoto, type ServicePhoto } from "../lib/servicePhotos";
import styles from "../pages/Screens.module.css";

interface WorkRowProps {
  name: string;
  photo: ServicePhoto;
  rating: number | null;
  ratingCount: number;
  price: string;
  time: string;
  about: string;
  /** Button text. Leave out when there is nothing to do yet. */
  action?: string;
  /** What a screen reader says, since every row's button looks the same. */
  actionLabel?: string;
  onAction?: () => void;
  children?: React.ReactNode;
}

/** One type of work: the facts on the left, its photo and button on the right. */
export const WorkRow: React.FC<WorkRowProps> = ({
  name, photo, rating, ratingCount, price, time, about, action, actionLabel, onAction, children,
}) => (
  <li className={`${styles.work} ${action ? "" : styles.none}`}>
    <div>
      <h3>{name}</h3>
      {children}
      {rating != null && ratingCount > 0 && (
        <p className={styles.star}>
          <Star aria-hidden />
          <b>{rating.toFixed(1)}</b>
          ({ratingCount} {ratingCount === 1 ? "review" : "reviews"})
        </p>
      )}
      <p className={styles.cost}>{price} <small>· {time}</small></p>
      <p className={styles.about}>{about}</p>
    </div>
    <div className={styles.workPhoto}>
      <img src={photo.src} alt="" loading="lazy" style={{ objectPosition: photo.focus }} />
      {action && (
        <button type="button" aria-label={actionLabel} onClick={onAction} className={`${styles.btn} ${styles.butter}`}>
          {action}
        </button>
      )}
    </div>
  </li>
);

export const ServiceRow: React.FC<{ service: CatalogService; onNavigate: (path: string) => void }> = ({
  service, onNavigate,
}) => {
  const open = service.providerCount > 0;
  return (
    <WorkRow
      name={service.name}
      photo={servicePhoto(service.slug, service.category?.slug ?? "")}
      rating={service.ratingAvg}
      ratingCount={service.ratingCount}
      price={open ? formatStartingPrice(service) : "No pros yet"}
      time={`about ${formatDuration(service.durationMinutes)}`}
      about={service.description}
      action={open ? "See pros" : undefined}
      actionLabel={`See pros for ${service.name}`}
      onAction={() => onNavigate(`/book/${service.id}`)}
    />
  );
};
