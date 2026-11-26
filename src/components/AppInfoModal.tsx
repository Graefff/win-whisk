import { CheckCircle2, Circle, Compass, History, X } from 'lucide-react';
import { useEffect } from 'react';
import { CHANGELOG_ENTRIES, ROADMAP_SECTIONS } from '../data/appInfo';

interface AppInfoModalProps {
  tab: 'changelog' | 'roadmap';
  currentVersion: string;
  onTabChange: (tab: 'changelog' | 'roadmap') => void;
  onClose: () => void;
}

export function AppInfoModal({
  tab,
  currentVersion,
  onTabChange,
  onClose,
}: AppInfoModalProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={tab === 'changelog' ? 'Changelog' : 'Roadmap'}
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onTabChange('changelog')}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                tab === 'changelog'
                  ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/30'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
            >
              <History className="h-4 w-4" />
              Changelog
            </button>
            <button
              type="button"
              onClick={() => onTabChange('roadmap')}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                tab === 'roadmap'
                  ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/30'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'
              }`}
            >
              <Compass className="h-4 w-4" />
              Roadmap
            </button>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-400">
              v{currentVersion}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {tab === 'changelog' ? (
            CHANGELOG_ENTRIES.map((entry) => (
              <section
                key={entry.version}
                className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-sm font-semibold text-indigo-300">
                    v{entry.version}
                  </h3>
                  <span className="text-xs text-zinc-500">{entry.date}</span>
                </div>
                <ul className="mt-2.5 space-y-1.5 text-sm text-zinc-300">
                  {entry.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          ) : (
            ROADMAP_SECTIONS.map((section) => (
              <section
                key={section.title}
                className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  {section.title}
                </h3>
                <ul className="mt-3 space-y-2.5 text-sm text-zinc-300">
                  {section.items.map((item) => (
                    <li key={item.text} className="flex items-start gap-2.5">
                      {item.done ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Circle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                      )}
                      <span className={item.done ? 'text-zinc-300' : 'text-zinc-200'}>
                        {item.text}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
