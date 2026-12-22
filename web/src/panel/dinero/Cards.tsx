import type { ReactNode } from 'react';
import { moneyFromCents, shortDate } from '../format.ts';
import { safeUrl } from '../ahora/tasks.ts';
import { Card } from '../ui/Card.tsx';
import { MainKey, SecondaryKey } from '../ui/Keys.tsx';
import { Row, Rows } from '../ui/Row.tsx';
import { Tag } from '../ui/Tag.tsx';
import type { DineroPage, DueRow, Estimate } from './api.ts';
import { External } from './External.tsx';
import { dueCycle, dueWords, estimateLines, installmentBar, isOverdue, missingWords, orderDue, recentPayments, splitMoney, type DineroState } from './rules.ts';

// The three cards of Dinero (mock `dinero`). Every amount is integer cents from
// the API, written by moneyFromCents; nothing is added or computed here.

const MICAMPUS_KEY_CLASS = 'self-start';

/** The large figure: the currency small, the amount in mono (Cifra de tarjeta). */
function Figure({ cents, currency }: { cents: number | null; currency: string | null }) {
  const { unit, figure } = splitMoney(cents, currency);
  return (
    <p className="m-0 flex items-baseline gap-2">
      {unit && <span className="font-mono text-lg leading-6 font-semibold">{unit}</span>}
      <span className="font-mono text-[30px] leading-[34px] font-semibold lg:text-[34px] lg:leading-10">{figure}</span>
    </p>
  );
}

function PayKey({ links }: { links: DineroPage['links'] }) {
  const href = safeUrl(links.pay);
  if (!href) return null;
  return (
    <>
      <MainKey href={href} className={MICAMPUS_KEY_CLASS}>
        <External />
        Pagar en MiCampus
      </MainKey>
      <p className="text-pv-mute m-0 text-sm leading-5">
        mikampus no paga: la tecla abre la página de pago de MiCampus.
      </p>
    </>
  );
}

function Bar({ total, paid }: { total: number; paid: number }) {
  return (
    <div role="img" aria-label={`${paid} de ${total} cuotas pagadas`} className="flex gap-1">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-2 flex-1 rounded-[4px] ${i < paid ? 'bg-pv-d1' : 'bg-pv-d3 shadow-[inset_0_0_0_1px_var(--pv-d2)]'}`} />
      ))}
    </div>
  );
}

function DueRows({ rows }: { rows: DueRow[] }) {
  return (
    <Rows label="Lo que debes, por fecha">
      {orderDue(rows).map((row) => (
        <Row
          key={`${row.label}-${row.dueOn}`}
          title={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {row.label}
              {isOverdue(row) && <Tag tone="ink">vencida</Tag>}
            </span>
          }
          meta={dueWords(row)}
          trailing={<span className="font-mono text-base leading-6">{moneyFromCents(row.cents, row.currency)}</span>}
        />
      ))}
    </Rows>
  );
}

/** What is owed: the dominant element of the page. */
export function OwedCard({ page, state }: { page: DineroPage; state: DineroState }) {
  const cycle = dueCycle(page.due);
  const meta = cycle ? `ciclo ${cycle}` : undefined;

  if (state === 'gated' || state === 'unread') {
    return (
      <Card title="Lo que debes">
        <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">Todavía no leo tu cuenta de MiCampus.</p>
        <p className="text-pv-body m-0 text-base leading-6">
          {state === 'gated'
            ? 'Esta lectura se enciende después de una primera prueba en vivo. Hasta entonces no sé qué debes ni para cuándo, y no lo supongo.'
            : page.source?.paused
              ? 'Aún no se ha guardado ninguna lectura de tu cuenta.'
              : 'Aún no se ha guardado ninguna lectura de tu cuenta. Se lee con la próxima sincronización.'}
        </p>
        <p className="text-pv-body m-0 text-base leading-6">Lo que debes y lo que has pagado está en MiCampus.</p>
        <PayKey links={page.links} />
      </Card>
    );
  }

  if (state === 'nothing_due') {
    return (
      <Card title="Lo que debes">
        <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">MiCampus dice que no tienes cargos por pagar.</p>
        <p className="text-pv-body m-0 text-base leading-6">Cuando aparezca uno, lo verás aquí con su fecha.</p>
        <HistoryLink links={page.links} />
      </Card>
    );
  }

  if (state === 'unsaid') {
    return (
      <Card title="Lo que debes">
        <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">MiCampus no mostró ningún cargo.</p>
        <p className="text-pv-body m-0 text-base leading-6">
          No sé si es que no debes nada o si la página no los listó, así que no lo afirmo. Míralo en MiCampus.
        </p>
        <PayKey links={page.links} />
      </Card>
    );
  }

  const bar = installmentBar(page.due);
  return (
    <Card title="Lo que debes" meta={meta}>
      {state === 'mixed' ? (
        <>
          <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">Tienes cargos en más de una moneda.</p>
          <p className="text-pv-body m-0 text-base leading-6">No los sumo: sumar monedas distintas daría una cifra que no existe.</p>
        </>
      ) : (
        <>
          <Figure cents={page.owed?.cents ?? null} currency={page.owed?.currency ?? null} />
          <p className="text-pv-body m-0 text-base leading-6">
            {page.due.length === 1 ? '1 cargo por pagar' : `${page.due.length} cargos por pagar`}
            {bar ? `; te faltan ${bar.left} de las ${bar.total} cuotas` : ''}
          </p>
          {bar && <Bar total={bar.total} paid={bar.paid} />}
        </>
      )}
      <DueRows rows={page.due} />
      <PayKey links={page.links} />
    </Card>
  );
}

function HistoryLink({ links }: { links: DineroPage['links'] }) {
  const href = safeUrl(links.history);
  if (!href) return null;
  return (
    <SecondaryKey href={href} className={MICAMPUS_KEY_CLASS}>
      <External />
      Ver todo el historial en MiCampus
    </SecondaryKey>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-pv-body m-0 text-base leading-6">{children}</p>;
}

export function HistoryCard({ page, state }: { page: DineroPage; state: DineroState }) {
  const blind = state === 'gated' || state === 'unread';
  const rows = recentPayments(page.history);
  return (
    <Card title="Historial de pagos">
      {blind ? (
        <Quiet>Cuando lea tu cuenta, aquí ves tus últimos pagos. Mientras tanto, el historial completo está en MiCampus.</Quiet>
      ) : rows.length === 0 ? (
        <Quiet>MiCampus no lista pagos hechos.</Quiet>
      ) : (
        <Rows label="Pagos hechos, el más reciente primero">
          {rows.map((payment) => (
            <Row
              key={`${payment.postedOn}-${payment.label}`}
              title={<span className="font-normal">{payment.label}</span>}
              meta={shortDate(payment.postedOn)}
              trailing={<span className="font-mono text-base leading-6">{moneyFromCents(payment.cents, payment.currency)}</span>}
            />
          ))}
        </Rows>
      )}
      <HistoryLink links={page.links} />
    </Card>
  );
}

export function EstimateCard({ page, state }: { page: DineroPage; state: DineroState }) {
  const estimate: Estimate | null = page.nextTerm;
  const blind = state === 'gated' || state === 'unread';

  if (blind || !estimate) {
    return (
      <Card title="Próximo ciclo" meta={<Tag>estimado</Tag>}>
        <Quiet>Lo calculo cuando lea tu cuenta: sin tus cargos reales no tengo con qué estimarlo.</Quiet>
      </Card>
    );
  }
  if (!estimate.available) {
    return (
      <Card title="Próximo ciclo" meta={<Tag>estimado</Tag>}>
        <p className="text-pv-ink m-0 text-lg leading-[26px] font-semibold">Todavía no puedo estimarlo.</p>
        <Quiet>Me falta: {missingWords(estimate.missing)}.</Quiet>
      </Card>
    );
  }
  const lines = estimateLines(estimate);
  return (
    <Card title={`Próximo ciclo, ${estimate.term}`} meta={<Tag>estimado</Tag>}>
      <Figure cents={estimate.total} currency={estimate.currency} />
      {estimate.installments && (
        <p className="text-pv-body m-0 text-base leading-6">
          en {estimate.installments.count} cuotas de unos {moneyFromCents(estimate.installments.amount, estimate.currency)}
        </p>
      )}
      <Rows label="Cómo se calcula">
        {lines.map((line) => (
          <Row
            key={line.label}
            title={<span className="font-normal">{line.label}</span>}
            trailing={<span className="font-mono text-base leading-6">{moneyFromCents(line.cents, estimate.currency)}</span>}
          />
        ))}
      </Rows>
      <p className="text-pv-mute m-0 text-sm leading-5">
        Cálculo de mikampus con los créditos del pénsum para {estimate.term} y el precio por crédito de {estimate.basis.term}. Incluye los
        cargos fijos que ese ciclo lleve: MiCampus no los separa. La universidad puede cambiarlo.
      </p>
    </Card>
  );
}
