import React from "react";
import { Minus, Plus } from "lucide-react";
import styles from "./Booking.module.css";
import type { JobAnswers, JobDetail, JobQuestion } from "../lib/jobDetails";

// ─── The questions, as form fields ───────────────────────────────────────────

interface JobDetailsFieldsProps {
  questions: JobQuestion[];
  answers: JobAnswers;
  onChange: (answers: JobAnswers) => void;
  errors?: Record<string, string>;
}

export const JobDetailsFields: React.FC<JobDetailsFieldsProps> = ({ questions, answers, onChange, errors = {} }) => {
  const set = (key: string, value: string | number) => onChange({ ...answers, [key]: value });

  return (
    <div>
      {questions.map((q) => {
        const id = `job-${q.key}`;
        return (
          <div key={q.key} className={styles.question}>
            <p id={id}>{q.label}</p>

            {q.type === "count" ? (
              (() => {
                const n = Number(answers[q.key] ?? q.default);
                return (
                  <div className={styles.count} role="group" aria-labelledby={id}>
                    <button
                      type="button"
                      aria-label={`Fewer: ${q.label}`}
                      disabled={n <= q.min}
                      onClick={() => set(q.key, n - 1)}
                    >
                      <Minus size={20} />
                    </button>
                    <b aria-live="polite">{n}</b>
                    <button
                      type="button"
                      aria-label={`More: ${q.label}`}
                      disabled={n >= q.max}
                      onClick={() => set(q.key, n + 1)}
                    >
                      <Plus size={20} />
                    </button>
                  </div>
                );
              })()
            ) : (
              <div className={styles.options} role="radiogroup" aria-labelledby={id}>
                {q.options.map((o) => {
                  const selected = (answers[q.key] ?? q.default) === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => set(q.key, o.value)}
                      className={styles.option}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            )}

            {errors[q.key] && <p role="alert" style={{ marginTop: 6, color: "#8f1d1d", fontWeight: 600 }}>{errors[q.key]}</p>}
          </div>
        );
      })}
    </div>
  );
};

// ─── A booking's answers, read-only ──────────────────────────────────────────

export const JobDetailsList: React.FC<{ details?: JobDetail[] | null; className?: string }> = ({ details, className = "" }) => {
  if (!details?.length) return null;
  return (
    <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs ${className}`}>
      {details.map((d) => (
        <React.Fragment key={d.key}>
          <dt className="text-slate-500">{d.label}</dt>
          <dd className="font-semibold text-slate-800">{d.display}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
};
