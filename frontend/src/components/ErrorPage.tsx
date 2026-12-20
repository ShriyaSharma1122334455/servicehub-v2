import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Compass } from "lucide-react";

// Two "something's not right" screens:
//   - ErrorBoundary: a bug while drawing the page. Without it React unmounts
//     everything and the user sees a blank white page with no way out.
//   - NotFoundPage: an address that doesn't exist.

const Shell: React.FC<{ icon: ReactNode; title: string; children: ReactNode }> = ({ icon, title, children }) => (
  <div className="min-h-[70vh] flex items-center justify-center px-4">
    <div className="max-w-md w-full text-center bg-white rounded-3xl border border-slate-100 shadow-sm p-10">
      <div className="mx-auto mb-5 h-14 w-14 rounded-2xl bg-slate-100 flex items-center justify-center">{icon}</div>
      <h1 className="text-2xl font-black text-slate-900 mb-2">{title}</h1>
      {children}
    </div>
  </div>
);

const goHome = () => {
  window.location.hash = "#/";
  window.location.reload();
};

type BoundaryState = { error: Error | null };

export class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Shows up in the browser console; no error-reporting service yet.
    console.error("Page crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Shell icon={<AlertTriangle className="text-amber-500" size={28} />} title="Something went wrong">
        <p className="text-slate-500 text-sm mb-6">
          This page hit a problem it couldn't recover from. Your bookings and account are safe.
          Reloading usually fixes it.
        </p>
        <div className="flex gap-3 justify-center">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700"
          >
            Reload page
          </button>
          <button
            type="button"
            onClick={goHome}
            className="px-5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            Go to home
          </button>
        </div>
        {import.meta.env.DEV && (
          <pre className="mt-6 text-left text-[11px] text-red-700 bg-red-50 rounded-xl p-3 overflow-auto max-h-40">
            {this.state.error.message}
          </pre>
        )}
      </Shell>
    );
  }
}

export const NotFoundPage: React.FC<{ onHome: () => void }> = ({ onHome }) => (
  <Shell icon={<Compass className="text-teal-600" size={28} />} title="Page not found">
    <p className="text-slate-500 text-sm mb-6">
      There's nothing at this address. It may have moved, or the link may be mistyped.
    </p>
    <button
      type="button"
      onClick={onHome}
      className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700"
    >
      Back to home
    </button>
  </Shell>
);
