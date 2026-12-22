import type { Standing } from './api.ts';
import { percent } from './copy.ts';

// The bar of "¿voy a pasar?": the fill is what the student has of what was
// graded, the dashed line is what they need in what is left. Both are shares of
// 100 so they sit on the same scale. Colors are the data ramp, never orange.
// Where the standing is unknown there is nothing true to draw, so nothing is.
export function CourseBar({ standing, label }: { standing: Standing; label: string }) {
  const have = standing.averagePct;
  const need = standing.neededPct !== null && Number.isFinite(standing.neededPct) ? standing.neededPct : null;
  if (have === null && need === null) return null;
  const fill = Math.min(100, Math.max(0, have ?? 0));
  const line = need === null ? null : Math.min(100, Math.max(0, need));
  // The caption sits left of the line, or to its right when the line is near the start.
  const captionAtEnd = line !== null && line > 30;
  // A line that crosses the end of the fill would strike the number out, so the
  // number moves to the left of the line.
  const crossed = line !== null && line > 14 && line <= fill && line > fill - 14;
  return (
    <div role="img" aria-label={label} className="flex flex-col gap-1">
      <div className="relative h-5">
        {line !== null && (
          <span
            aria-hidden
            className="text-pv-body absolute top-0 font-mono text-xs leading-5 whitespace-nowrap [font-stretch:75%]"
            style={captionAtEnd ? { right: `${100 - line}%`, paddingRight: 4 } : { left: `${line}%`, paddingLeft: 4 }}
          >
            necesitas {percent(need ?? 0)}
          </span>
        )}
      </div>
      <div className="bg-pv-d3 relative h-[18px] rounded-[4px] shadow-[inset_0_0_0_1px_var(--pv-d2)]" aria-hidden>
        {have !== null && (
          <div className="bg-pv-d1 flex h-full items-center justify-end rounded-[4px]" style={{ width: `${fill}%` }}>
            <span
              className="text-pv-sf absolute font-mono text-[11px] leading-none font-semibold [font-stretch:75%]"
              style={{ right: `calc(${100 - (crossed ? line : fill)}% + 6px)` }}
            >
              {percent(have)}
            </span>
          </div>
        )}
        {line !== null && (
          <span
            className="border-pv-ink absolute -top-5 -bottom-1 border-l-[1.5px] border-dashed"
            style={{ left: `${line}%` }}
          />
        )}
      </div>
    </div>
  );
}
