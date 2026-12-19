import React from "react";
import { Minus, Plus } from "lucide-react";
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
    <div className="space-y-4">
      {questions.map((q) => {
        const id = `job-${q.key}`;
        return (
          <div key={q.key}>
            <p id={id} className="text-sm font-semibold text-slate-700 mb-1.5">{q.label}</p>

            {q.type === "count" ? (
              (() => {
                const n = Number(answers[q.key] ?? q.default);
                return (
                  <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 p-1" role="group" aria-labelledby={id}>
                    <button
                      type="button"
                      aria-label={`Fewer: ${q.label}`}
                      disabled={n <= q.min}
                      onClick={() => set(q.key, n - 1)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <Minus size={14} />
                    </button>
                    <span className="w-8 text-center text-sm font-bold text-slate-900" aria-live="polite">{n}</span>
                    <button
                      type="button"
                      aria-label={`More: ${q.label}`}
                      disabled={n >= q.max}
                      onClick={() => set(q.key, n + 1)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                );
              })()
            ) : (
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby={id}>
                {q.options.map((o) => {
                  const selected = (answers[q.key] ?? q.default) === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => set(q.key, o.value)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                        selected
                          ? "bg-teal-600 text-white border-teal-600"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-300 hover:bg-teal-50"
                      }`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            )}

            {errors[q.key] && <p role="alert" className="text-xs text-red-600 mt-1">{errors[q.key]}</p>}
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
