import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { User, Provider } from "../../types";
import { toCatalogService, type CatalogService } from "../lib/catalog";
import { apiUrl } from "../lib/session";
import { ServiceRow } from "./ServiceRow";
import styles from "../pages/Screens.module.css";

interface ServiceCatalogModalProps {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  onClose: () => void;
  user: User | Provider | null;
  onNavigate: (path: string) => void;
}

/** The services of one category, opened from the landing page. */
export const ServiceCatalogModal: React.FC<ServiceCatalogModalProps> = ({
  categoryId, categoryName, onClose, onNavigate,
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [services, setServices] = useState<CatalogService[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const url = apiUrl("/api/services");
    url.searchParams.set("category", categoryId);
    fetch(url.toString(), { signal: controller.signal })
      .then((res) => res.json())
      .then((data) => {
        if (!data.success || !Array.isArray(data.data)) throw new Error(data.error ?? "Unexpected answer");
        setServices(data.data.map(toCatalogService));
      })
      .catch((err) => {
        if (err?.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [categoryId]);

  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-label={categoryName}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      // The dimmed area belongs to the dialog itself, its content doesn't.
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <header>
        <h2>{categoryName}</h2>
        <button type="button" onClick={onClose} className={styles.close} aria-label="Close"><X size={22} /></button>
      </header>
      {failed ? (
        <p role="alert" className={styles.error}>We couldn’t load the services. Close this and try again.</p>
      ) : services === null ? (
        <div aria-label="Loading">{[1, 2, 3].map((i) => <div key={i} className={styles.bone} />)}</div>
      ) : services.length === 0 ? (
        <p className={styles.notice}>No services here yet.</p>
      ) : (
        <ul className={styles.works}>
          {services.map((service) => (
            <ServiceRow key={service.id} service={service} onNavigate={(path) => { onClose(); onNavigate(path); }} />
          ))}
        </ul>
      )}
    </dialog>
  );
};
