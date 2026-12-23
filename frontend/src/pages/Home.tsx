import React, { useEffect, useRef, useState } from "react";
import { ServiceCategory } from "../../types";
import type { User, Provider } from "../../types";
import { BookingDemo } from "../components/BookingDemo";
import { Footer } from "../components/Footer";
import { HeroVideo } from "../components/HeroVideo";
import { PhotoButton } from "../components/PhotoButton";
import { ServiceCatalogModal } from "../components/ServiceCatalogModal";
import { SAMPLE_JOBS } from "../lib/landingJobs";
import { setPendingPhoto } from "../lib/pendingPhoto";
import { API_BASE } from "../lib/session";
import cleanersPhoto from "../assets/landing/cleaners.jpg";
import electricianPhoto from "../assets/landing/electrician.jpg";
import sinkPhoto from "../assets/landing/sink.jpg";
import sofaPhoto from "../assets/landing/sofa.jpg";
import waspsPhoto from "../assets/landing/wasps.jpg";
import workbenchPhoto from "../assets/landing/workbench.jpg";
import styles from "./Home.module.css";

const SERVICES = [
  {
    name: ServiceCategory.CLEANING,
    slug: "cleaning",
    icon: "✨",
    photo: cleanersPhoto,
    focus: "68% 50%",
    text: "Regular, deep, or the whole place before you move",
  },
  {
    name: ServiceCategory.ELECTRICAL,
    slug: "electrical",
    icon: "⚡",
    photo: electricianPhoto,
    focus: "0 40%",
    text: "Outlets, wiring, panels and light fixtures",
  },
  {
    name: ServiceCategory.PLUMBING,
    slug: "plumbing",
    icon: "🔧",
    photo: sinkPhoto,
    focus: "50% 50%",
    text: "Leaks, drains, water heaters",
  },
  {
    name: ServiceCategory.PEST_CONTROL,
    slug: "pest-control",
    icon: "🐛",
    photo: waspsPhoto,
    focus: "50% 50%",
    text: "Insects, rodents, prevention",
  },
];

interface BackendCategory {
  id: string;
  name: string;
  slug: string;
}

interface HomeProps {
  onNavigate: (path: string) => void;
  user: User | Provider | null;
  /** Section to scroll to on arrival, from links like /?section=how. */
  section?: string | null;
}

export const Home: React.FC<HomeProps> = ({ onNavigate, user, section }) => {
  const [categories, setCategories] = useState<BackendCategory[]>([]);
  const [activeCategory, setActiveCategory] = useState<BackendCategory | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [jobIndex, setJobIndex] = useState(0);
  const demo = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE}/api/categories`, { signal: controller.signal })
      .then((res) => res.json())
      .then((json) => {
        const list = json?.data ?? json;
        if (Array.isArray(list)) setCategories(list);
      })
      // API down or page left: the service photos then open the full list instead.
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView();
  }, [section]);

  const checkPhoto = (file: File) => {
    setPendingPhoto(file);
    onNavigate("/visual-damage");
  };

  const showSample = (index: number) => {
    setJobIndex(index);
    demo.current?.scrollIntoView({ behavior: "smooth" });
  };

  const openService = (slug: string) => {
    const match = categories.find((c) => c.slug === slug);
    if (match) setActiveCategory(match);
    else onNavigate("/browse-services");
  };

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.frame}>
          <HeroVideo />
          <div className={styles.heroCopy}>
            <h1>Get a clear idea of Home repair costs before booking.</h1>
            <p>
              Take a photo of what’s broken. See what it should cost, book
              someone nearby, and get a heads-up before they arrive.
            </p>
          </div>
        </div>

        <div className={styles.ask}>
          <PhotoButton onPhoto={checkPhoto} />
          <div className={styles.samples}>
            <p>Nothing broken? Try one of these</p>
            <div className={styles.thumbs}>
              {SAMPLE_JOBS.map((job, i) => (
                <button
                  key={job.name}
                  type="button"
                  className={styles.thumb}
                  onClick={() => showSample(i)}
                >
                  <img
                    src={job.photo}
                    alt=""
                    style={{ objectPosition: job.focus }}
                  />
                  <span>{job.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.try} id="how" ref={demo}>
        <div className={styles.wrap}>
          <div className={styles.tryHead}>
            <h2>From “what is that?” to fixed</h2>
            <p>
              This is the whole thing, start to finish. Click through it. The
              people and prices are examples.
            </p>
          </div>
          <BookingDemo
            key={jobIndex}
            jobIndex={jobIndex}
            onTryOwnPhoto={() => onNavigate("/visual-damage")}
          />
        </div>
      </section>

      <section className={styles.services} id="services">
        <div className={styles.wrap}>
          <h2>Whatever the house throws at you</h2>
          <form
            role="search"
            className={styles.search}
            onSubmit={(e) => {
              e.preventDefault();
              const q = query.trim();
              onNavigate(
                q
                  ? `/browse-services?q=${encodeURIComponent(q)}`
                  : "/browse-services",
              );
            }}
          >
            <input
              type="search"
              aria-label="Search services and pros"
              placeholder="Try “leaky sink”"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className={`${styles.btn} ${styles.plum}`}>
              Search
            </button>
          </form>
          <div className={styles.svcGrid}>
            {SERVICES.map((s) => (
              <button
                key={s.slug}
                type="button"
                className={styles.svc}
                onClick={() => openService(s.slug)}
              >
                <img
                  src={s.photo}
                  alt=""
                  loading="lazy"
                  style={{ objectPosition: s.focus }}
                />
                <span>
                  <strong>{s.name}</strong>
                  <small>{s.text}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Only the alerts the app really sends (backend/src/queue/handlers.js, reminders.js). */}
      <section className={styles.heads}>
        <div className={styles.wrap}>
          <div className={styles.headsTop}>
            <h2>Never miss the knock</h2>
            <p>
              Book it and get on with your day. ServiceHub reminds you the day
              before and an hour before, and you can add it to your calendar.
            </p>
          </div>
          <div className={styles.line}>
            <svg
              viewBox="0 0 1440 70"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path vectorEffect="non-scaling-stroke" d="M0 8Q720 72 1440 8" />
            </svg>
            <article className={styles.note}>
              <h3>It’s confirmed</h3>
              <p>Pat accepted your leak repair for tomorrow at 10:30.</p>
            </article>
            <article className={styles.note}>
              <h3>On the way</h3>
              <p>
                Pat should arrive around 10:20. Time to clear the space under
                the sink.
              </p>
            </article>
            <article className={styles.note}>
              <h3>All fixed</h3>
              <p>The job’s done. Tell the next person how Pat did.</p>
            </article>
          </div>
        </div>
      </section>

      <section className={styles.help}>
        <div className={styles.wrap}>
          <div>
            <h2>Not happy? Say it like you’d text it.</h2>
            <p className={styles.lead}>
              The assistant finds your booking, files the complaint and gives
              you a reference. Our support team takes it from there and tells
              you how it was settled.
            </p>
          </div>
          <div className={styles.pic}>
            <img
              src={sofaPhoto}
              alt="A woman on her sofa typing a message on her phone"
              loading="lazy"
              style={{ objectPosition: "52% 50%" }}
            />
            <ul className={styles.chat}>
              <li className={styles.me}>
                The tap’s dripping again after yesterday
              </li>
              <li>
                That’s your leak repair with Pat. I’ve filed it as{" "}
                <b>CMP-000214</b>, and support will let you know what happens
                next.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {!user && (
        <section className={styles.pros}>
          <div className={styles.wrap}>
            <div className={styles.txt}>
              <h2>Good with your hands?</h2>
              <p>
                Set your own prices and your own hours. Customers see both
                before they book, so nobody haggles at the door.
              </p>
              <button
                type="button"
                className={`${styles.btn} ${styles.butter}`}
                onClick={() => onNavigate("/register?role=provider")}
              >
                Become a pro
              </button>
            </div>
            <div className={styles.im}>
              <img
                src={workbenchPhoto}
                alt="A smiling tradesperson at a workbench"
                loading="lazy"
                style={{ objectPosition: "58% 50%" }}
              />
            </div>
          </div>
        </section>
      )}

      <Footer onNavigate={onNavigate} />

      {activeCategory && (
        <ServiceCatalogModal
          categoryId={activeCategory.id}
          categoryName={activeCategory.name}
          categoryIcon={
            SERVICES.find((s) => s.slug === activeCategory.slug)?.icon ?? "🔧"
          }
          onClose={() => setActiveCategory(null)}
          user={user}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
};
