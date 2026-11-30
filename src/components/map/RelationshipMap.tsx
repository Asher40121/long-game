"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/components/store";
import { targetHref, type Insight } from "@/components/useInsights";
import { TOUCH_TYPES } from "@/components/target/RelationshipTab";
import { FitScore, HealthDot, formatDate, relative, stageLabel } from "@/components/ui";
import { addDays, daysBetween } from "@/lib/health/health";

type SortKey = "length" | "last" | "fit";
const QUIET_GAP = 60;
/** Days shown after today, so upcoming founder key dates are visible. */
const FUTURE_DAYS = 150;
const MIN_SPAN_DAYS = 365 * 3;

export type MapRow = {
  insight: Insight;
  first: string | null;
  last: string | null;
  spanDays: number;
  /** The current silence since the last touch, if it's 60+ days on a tracked relationship. */
  silence: { from: string; to: string } | null;
};

/** Builds the rows the map draws. Pure, so it can be tested. */
export function buildRows(insights: Insight[], today: string): MapRow[] {
  return insights.map((insight) => {
    const dates = insight.target.touchpoints.map((t) => t.date).filter((d) => d <= today).sort();
    const first = dates[0] ?? null;
    const last = dates.at(-1) ?? null;
    const tracked = !["identified", "researching", "passed"].includes(insight.target.stage);
    const silence = last && tracked && daysBetween(last, today) >= QUIET_GAP ? { from: last, to: today } : null;
    return { insight, first, last, spanDays: first ? daysBetween(first, today) : 0, silence };
  });
}

export function RelationshipMap({ insights, limit, compact = false }: { insights: Insight[]; limit?: number; compact?: boolean }) {
  const { today } = useStore();
  const [sort, setSort] = useState<SortKey>("length");
  const [showPassed, setShowPassed] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  // On narrow screens, start scrolled to today so recent activity (and silences) are visible first.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  // The card is positioned against the window, so hide it whenever anything scrolls.
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [tip]);
  const allRows = useMemo(() => buildRows(insights, today), [insights, today]);
  const passedCount = allRows.filter((r) => r.insight.target.stage === "passed").length;
  const rows = useMemo(() => {
    const r = allRows.filter((x) => showPassed || x.insight.target.stage !== "passed");
    r.sort((a, b) =>
      sort === "length" ? b.spanDays - a.spanDays : sort === "fit" ? b.insight.fit.score - a.insight.fit.score : (b.last ?? "").localeCompare(a.last ?? ""),
    );
    return limit ? r.slice(0, limit) : r;
  }, [allRows, showPassed, sort, limit]);

  const earliest = allRows.reduce((m, r) => (r.first && r.first < m ? r.first : m), today);
  const start = daysBetween(earliest, today) > MIN_SPAN_DAYS ? addDays(earliest, -30) : addDays(today, -MIN_SPAN_DAYS);
  const end = addDays(today, FUTURE_DAYS);
  const total = daysBetween(start, end);
  const pct = (d: string) => (Math.min(Math.max(daysBetween(start, d), 0), total) / total) * 100;
  const x = (d: string) => `${pct(d)}%`;
  const years: string[] = [];
  for (let y = +start.slice(0, 4) + 1; y <= +end.slice(0, 4); y++) years.push(`${y}-01-01`);
  // Hide year labels that would collide with the "Today" label.
  const yearLabels = years.filter((y) => Math.abs(pct(y) - pct(today)) > 5);

  return (
    <div data-story="map">
      {!compact && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted">Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="rounded-lg border border-line bg-surface px-2 py-1.5">
              <option value="length">Relationship length</option>
              <option value="last">Most recent touch</option>
              <option value="fit">Fit score</option>
            </select>
          </label>
          {passedCount > 0 && (
            <label className="flex items-center gap-2 text-muted">
              <input type="checkbox" checked={showPassed} onChange={(e) => setShowPassed(e.target.checked)} className="accent-[var(--accent)]" />
              Show passed ({passedCount})
            </label>
          )}
          <Legend />
        </div>
      )}

      <div ref={scroller} className="overflow-x-auto rounded-xl border border-line bg-surface">
        <div className="min-w-[680px]">
          {/* Year axis */}
          <div className="flex border-b border-line text-xs text-faint">
            <div className="sticky left-0 z-10 w-40 shrink-0 bg-surface px-3 py-2 sm:w-64 sm:px-4">Founder · company</div>
            <div className="relative mx-4 flex-1">
              {yearLabels.map((y) => (
                <span key={y} className="absolute top-2 -translate-x-1/2 tabular-nums" style={{ left: x(y) }}>{y.slice(0, 4)}</span>
              ))}
              <span className="absolute top-2 -translate-x-1/2 font-semibold text-accent" style={{ left: x(today) }}>Today</span>
            </div>
          </div>

          <ul>
            {rows.map((r) => (
              <Row key={r.insight.target.id} row={r} x={x} years={years} today={today} end={end} compact={compact} onTip={setTip} />
            ))}
          </ul>
        </div>
      </div>
      {compact && <Legend className="mt-3" />}
      {tip && <TipCard tip={tip} />}
    </div>
  );
}

function Row({
  row,
  x,
  years,
  today,
  end,
  compact,
  onTip,
}: {
  row: MapRow;
  x: (d: string) => string;
  years: string[];
  today: string;
  end: string;
  compact: boolean;
  onTip: (tip: Tip | null) => void;
}) {
  /** Hover (or tap) handlers that show a card for one mark on the timeline. */
  const tipFor = (content: Omit<Tip, "rect">) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => onTip({ ...content, rect: e.currentTarget.getBoundingClientRect() }),
    onPointerLeave: () => onTip(null),
  });
  const who = `${row.insight.target.founder.name} · ${row.insight.target.name}`;
  const { insight, first, silence, spanDays } = row;
  const t = insight.target;
  const passed = t.stage === "passed";
  const upcoming = t.founder.keyDates.filter((k) => k.date > today && k.date <= end);
  const summary = `${t.name}, ${t.founder.name}. ${t.touchpoints.length} touchpoints${first ? ` over ${relative(spanDays).replace(" ago", "")}` : ""}. ${insight.health.label}.`;

  return (
    <li className={`group flex border-b border-line last:border-0 ${passed ? "opacity-55" : ""}`}>
      <Link
        href={targetHref(t.id)}
        aria-label={summary}
        className="sticky left-0 z-10 flex w-40 shrink-0 items-center gap-2 bg-surface px-3 py-2.5 group-hover:bg-surface-2 sm:w-64 sm:gap-2.5 sm:px-4"
      >
        <HealthDot status={insight.health.status} label={insight.health.label} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{t.founder.name}</span>
          <span className="block truncate text-xs text-muted">
            {t.name} · {stageLabel(t.stage)}
          </span>
        </span>
        {!compact && <span className="ml-auto hidden pl-1 sm:inline"><FitScore score={insight.fit.score} /></span>}
      </Link>

      <div className="relative flex-1 group-hover:bg-surface-2/50" aria-hidden>
       <div className="absolute inset-y-0 left-4 right-4">
        {years.map((y) => <span key={y} className="absolute inset-y-0 w-px bg-line" style={{ left: x(y) }} />)}
        <span className="absolute inset-y-0 w-px bg-accent/50" style={{ left: x(today) }} />

        {/* The relationship's span */}
        {first && (
          <span
            className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-accent/25"
            style={{ left: x(first), width: `calc(${x(today)} - ${x(first)})` }}
          />
        )}
        {/* The current silence */}
        {silence && (
          <span
            {...tipFor({
              kicker: insight.health.status === "gone-quiet" ? "Gone quiet" : "Getting quiet",
              title: `${daysBetween(silence.from, silence.to)} days without contact`,
              body: `Last touch ${formatDate(silence.from)}. ${insight.health.label}.`,
              who,
            })}
            className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full ${insight.health.status === "gone-quiet" ? "bg-bad/60" : "bg-warn/50"}`}
            style={{ left: x(silence.from), width: `calc(${x(silence.to)} - ${x(silence.from)})` }}
          />
        )}
        {/* Touchpoints: a 16px hover area around each 10px dot */}
        {t.touchpoints.filter((tp) => tp.date <= today).map((tp) => (
          <span
            key={tp.id}
            {...tipFor({
              kicker: `${TOUCH_TYPES[tp.type].icon} ${TOUCH_TYPES[tp.type].label}`,
              title: formatDate(tp.date),
              meta: daysBetween(tp.date, today) === 0 ? "today" : relative(daysBetween(tp.date, today)),
              body: tp.summary,
              who,
            })}
            className="group/dot absolute top-1/2 flex size-4 -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center"
            style={{ left: x(tp.date) }}
          >
            <span className="size-2.5 rounded-full border-2 border-surface bg-accent transition-transform group-hover/dot:scale-150" />
          </span>
        ))}
        {/* Upcoming founder key dates */}
        {upcoming.map((k) => (
          <span
            key={`${k.date}-${k.label}`}
            {...tipFor({ kicker: "◇ Upcoming key date", title: formatDate(k.date), meta: `in ${daysBetween(today, k.date)} days`, body: k.label, who })}
            className="group/dot absolute top-1/2 flex size-4 -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center"
            style={{ left: x(k.date) }}
          >
            <span className="size-2.5 rotate-45 border-[1.5px] border-accent bg-surface transition-transform group-hover/dot:scale-150" />
          </span>
        ))}
       </div>
      </div>
    </li>
  );
}

/** What the hover card shows, and where the hovered mark is on screen. */
type Tip = { kicker: string; title: string; meta?: string; body?: string; who: string; rect: DOMRect };

const CARD_W = 288;

/**
 * The hover card for a timeline mark. Fixed to the window so the map's scroll area can't clip it; opens above the mark
 * when there's room, otherwise below, and stays on screen horizontally. Visual only: the same details are on each
 * company's Relationship tab, which keyboard and screen-reader users reach through the row link.
 */
function TipCard({ tip }: { tip: Tip }) {
  const { rect } = tip;
  const left = Math.min(Math.max(rect.left + rect.width / 2 - CARD_W / 2, 8), window.innerWidth - CARD_W - 8);
  const above = rect.top > 200;
  const pos = above ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 };
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed z-50 rounded-xl border border-line bg-surface-2 p-3 text-left shadow-2xl"
      style={{ left, width: CARD_W, ...pos }}
    >
      <p className="text-xs font-medium text-accent">{tip.kicker}</p>
      <p className="mt-0.5 text-sm font-semibold">
        {tip.title}
        {tip.meta && <span className="font-normal text-muted"> · {tip.meta}</span>}
      </p>
      {tip.body && <p className="mt-1.5 text-sm leading-snug">{tip.body}</p>}
      <p className="mt-2 truncate border-t border-line pt-2 text-xs text-muted">{tip.who}</p>
    </div>
  );
}

function Legend({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted sm:ml-auto ${className}`}>
      <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full bg-accent" /> Touchpoint</li>
      <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rotate-45 border-[1.5px] border-accent" /> Upcoming key date</li>
      <li className="flex items-center gap-1.5"><span aria-hidden className="h-1.5 w-5 rounded-full bg-bad/60" /> Gone quiet (60+ days)</li>
    </ul>
  );
}
