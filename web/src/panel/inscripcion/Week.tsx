import type { Meeting } from '../../../../src/shared/schemas.ts';
import { meetingsOverlap } from '../../../../src/shared/meetings.ts';
import { WEEK_LABELS, shortName, weekDays, weekHours, weekText } from './copy.ts';

// The week of the plan (DESIGN.md, Inscripción): five days that read at 390,
// the short name in a 12 px block, hours in mono, and only the hours in use.
// A clash is the hatch, the ink border and the word "Choca", never color alone.
// The grid is a picture; the same week goes to a screen reader as text.

export type WeekItem = {
  id: string;
  title: string;
  meetings: readonly Meeting[];
  /** plan: in the plan; new: the section being tried; was: where the current one was. */
  kind?: 'plan' | 'new' | 'was';
};

const HOUR_PX = 28;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hourLabel = (h: number) => String(h % 12 === 0 ? 12 : h % 12);

const HATCH = {
  backgroundImage:
    'repeating-linear-gradient(135deg, color-mix(in oklab, var(--pv-mute) 38%, transparent) 0 2px, transparent 2px 7px)',
};

export function Week({ items, label = 'Tu semana' }: { items: readonly WeekItem[]; label?: string }) {
  const hours = weekHours(items);
  if (!hours) return null;
  const days = weekDays(items);
  const span = (hours.to - hours.from) * HOUR_PX;
  const top = (hhmm: string) => ((minutes(hhmm) - hours.from * 60) / 60) * HOUR_PX;
  const marks = Array.from({ length: (hours.to - hours.from) / 2 + 1 }, (_, i) => hours.from + i * 2);

  // Clashes among what would be the week (not the dashed "was").
  const live = items.filter((item) => item.kind !== 'was');
  const clashes: { day: string; start: string; end: string }[] = [];
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      for (const a of live[i].meetings) {
        for (const b of live[j].meetings) {
          if (!meetingsOverlap(a, b)) continue;
          for (const day of a.days.filter((d) => b.days.includes(d))) {
            clashes.push({ day, start: a.start! > b.start! ? a.start! : b.start!, end: a.end! < b.end! ? a.end! : b.end! });
          }
        }
      }
    }
  }

  return (
    <figure className="m-0 flex flex-col gap-2">
      <p className="sr-only" style={{ whiteSpace: 'pre-line' }}>
        {`${label}. ${weekText(live)}`}
      </p>
      <div aria-hidden className="grid gap-x-1 lg:gap-x-1.5" style={{ gridTemplateColumns: `22px repeat(${days.length}, minmax(0, 1fr))` }}>
        <span />
        {days.map((day) => (
          <span key={day} className="text-pv-body pb-2 text-[13px] leading-4 font-semibold">
            {WEEK_LABELS[day]}
          </span>
        ))}
        <div className="relative" style={{ height: span }}>
          {marks.map((h) => (
            <span key={h} className="text-pv-body absolute left-0 -translate-y-1/2 font-mono text-xs" style={{ top: (h - hours.from) * HOUR_PX + 6 }}>
              {h < hours.to ? hourLabel(h) : ''}
            </span>
          ))}
        </div>
        {days.map((day) => (
          <div key={day} className="relative" style={{ height: span }}>
            {marks.map((h) => (
              <span key={h} className="absolute inset-x-0 h-px shadow-[0_-1px_0_var(--pv-ln)]" style={{ top: (h - hours.from) * HOUR_PX }} />
            ))}
            {items.flatMap((item) =>
              item.meetings
                .filter((m) => m.start && m.end && m.days.includes(day))
                .map((m, i) => {
                  const kind = item.kind ?? 'plan';
                  const tone =
                    kind === 'new'
                      ? 'bg-pv-ink text-pv-sf'
                      : kind === 'was'
                        ? 'text-pv-body bg-transparent shadow-[inset_0_0_0_1px_var(--pv-mute)] [outline:1px_dashed_var(--pv-mute)] [outline-offset:-1px]'
                        : 'bg-pv-sf2 text-pv-ink';
                  return (
                    <span
                      key={`${item.id}-${i}`}
                      className={`absolute inset-x-0 overflow-hidden rounded-[var(--pv-r-block)] px-1 py-1 text-xs leading-4 font-semibold break-words ${days.length > 5 ? 'max-lg:px-0.5 max-lg:tracking-tight' : ''} lg:px-1.5 ${tone}`}
                      style={{ top: top(m.start!) + 1, height: top(m.end!) - top(m.start!) - 2 }}
                    >
                      {shortName(item.title)}
                    </span>
                  );
                })
            )}
            {clashes
              .filter((c) => c.day === day)
              .map((c, i) => (
                <span
                  key={`clash-${i}`}
                  className="bg-pv-sf absolute inset-x-0 rounded-[var(--pv-r-block)] p-1 shadow-[inset_0_0_0_2px_var(--pv-ink)]"
                  style={{ ...HATCH, top: top(c.start) + 1, height: top(c.end) - top(c.start) - 2 }}
                >
                  <span className="bg-pv-ink text-pv-sf rounded-[3px] px-1 text-xs leading-4 font-semibold">Choca</span>
                </span>
              ))}
          </div>
        ))}
      </div>
    </figure>
  );
}
