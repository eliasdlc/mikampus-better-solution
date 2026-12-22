import type { DegreePathResponse } from '../../../../src/shared/schemas.ts';
import { segmentPercents, type CreditBreakdown } from '../../../../src/shared/panel/career.ts';
import { Card } from '../ui/Card.tsx';
import { Tag } from '../ui/Tag.tsx';
import { ReadLine } from '../notas/ReadLine.tsx';

const pct = (value: number) => `${value}\u202f%`;

const LEGEND = [
  { key: 'taken', label: 'Aprobado', swatch: 'bg-pv-d1' },
  { key: 'inProgress', label: 'En curso', swatch: 'bg-pv-d2' },
  { key: 'pending', label: 'Pendiente', swatch: 'bg-pv-d3 shadow-[inset_0_0_0_1px_var(--pv-d2)]' },
] as const;

/** `Enero de 2028` to `enero de 2028`, the way it reads inside a sentence. */
function inSentence(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

function EndEstimate({ path, cycle }: { path: DegreePathResponse | null | undefined; cycle: string | null }) {
  if (!path) return <p className="text-pv-body m-0 text-[15px] leading-[22px]">Todavía no hay una ruta para estimar cuándo terminas.</p>;
  if (!path.available || !path.graduationTerm) {
    return (
      <p className="text-pv-body m-0 text-[15px] leading-[22px]">
        No puedo estimar cuándo terminas{path.reason ? `: ${path.reason}` : '.'}
      </p>
    );
  }
  return (
    <p className="m-0 text-[17px] leading-6">
      Terminas en el ciclo <strong className="font-bold">{cycle ?? inSentence(path.graduationTerm)}</strong>, {inSentence(path.graduationTerm)}, si tomas lo que el
      pénsum pone en cada ciclo.
    </p>
  );
}

/**
 * The first card of Carrera: the official percentage, large and in mono, with
 * when it was read; the projected one smaller, as a dashed line on the segmented
 * bar; the legend; and the estimated end, always labelled "estimado".
 */
export function CareerCard({
  career,
  pensum,
  official,
  projected,
  breakdown,
  readLine,
  path,
  endCycle,
}: {
  career: string | null;
  pensum: string | null;
  official: number | null;
  projected: number | null;
  breakdown: CreditBreakdown | null;
  readLine: string;
  path: DegreePathResponse | null | undefined;
  endCycle: string | null;
}) {
  const parts = segmentPercents(breakdown);
  return (
    <Card title={career ?? 'Tu carrera'} meta={pensum ? `pénsum ${pensum}` : undefined}>
      {official !== null && breakdown ? (
        <>
          <p className="m-0 flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono text-[64px] leading-[64px] font-bold tracking-[-0.04em]">
              {official}
              <span className="ml-1 text-[28px] tracking-normal">%</span>
            </span>
            <span className="text-pv-body text-base leading-5">
              {breakdown.taken} de {breakdown.required} créditos, oficial
            </span>
          </p>
          <ReadLine text={readLine} />
          {parts && projected !== null && (
            <div className="flex flex-col gap-2">
              {/* Wide: the caption ends where the dashed line is, so it names the line it labels.
                  Phone: there is no room beside the line, so the caption carries a dashed key. */}
              <p
                className="text-pv-body m-0 hidden text-right text-sm leading-5 sm:block"
                style={{ paddingRight: `calc(${100 - projected}% + 4px)` }}
              >
                si apruebas lo que llevas, proyectado <strong className="text-pv-ink font-bold">{pct(projected)}</strong>
              </p>
              <p className="text-pv-body m-0 flex items-center gap-2 text-sm leading-5 sm:hidden">
                <span aria-hidden className="border-pv-ink w-5 shrink-0 border-t-[1.5px] border-dashed" />
                <span>
                  si apruebas lo que llevas, proyectado <strong className="text-pv-ink font-bold">{pct(projected)}</strong>
                </span>
              </p>
              <div className="relative">
                <div
                  className="flex h-7 gap-0.5"
                  role="img"
                  aria-label={`Aprobado ${breakdown.taken} créditos, en curso ${breakdown.inProgress}, pendiente ${breakdown.pending}`}
                >
                  {LEGEND.map(({ key, swatch }) =>
                    parts[key] > 0 ? (
                      <span
                        key={key}
                        className={`${swatch} flex min-w-0 items-center rounded-[4px] px-2 font-mono text-xs leading-none font-semibold ${
                          key === 'taken' ? 'text-pv-sf' : 'text-pv-ink'
                        }`}
                        style={{ flexGrow: parts[key], flexBasis: 0 }}
                      >
                        {parts[key] >= 6 && pct(parts[key])}
                      </span>
                    ) : null
                  )}
                </div>
                <span
                  aria-hidden
                  className="border-pv-ink absolute -top-2 -bottom-1 border-l-[1.5px] border-dashed"
                  style={{ left: `${projected}%` }}
                />
              </div>
              <ul className="text-pv-body m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm leading-5">
                {LEGEND.map(({ key, label, swatch }) => (
                  <li key={key} className="flex items-center gap-1.5">
                    <span aria-hidden className={`${swatch} size-3 rounded-[3px]`} />
                    {label} <span className="font-mono">{breakdown[key]} cr</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="m-0 font-mono text-[28px] leading-8 font-bold">sin dato</p>
          <p className="text-pv-body m-0 text-[15px] leading-[22px]">
            MiCampus no ha dicho cuántos créditos tienes ni cuántos pide el pénsum, así que no calculo un porcentaje.
          </p>
        </>
      )}
      <div className="shadow-[0_-1px_0_var(--pv-ln)] flex flex-col gap-2 pt-3.5">
        <span>
          <Tag>estimado</Tag>
        </span>
        <EndEstimate path={path} cycle={endCycle} />
      </div>
    </Card>
  );
}
