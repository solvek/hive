/** The chart of the last day: completed pages, or the pages of one status, chosen in one click. */
import { seriesOf, SLOT_MS, SLOTS } from "../../core/trend.js";
import type { TrendChartProps } from "../contract.js";
import type { Lang } from "../i18n/dictionary.js";
import { progressWords } from "../i18n/progress.js";
import { trendWords } from "../i18n/trend.js";

const SLOTS_PER_HOUR = (60 * 60 * 1000) / SLOT_MS;
/** Percent of the plot left free above the highest and below the lowest value. */
const MARGIN = 4;

/** "1 h 30 min ago" for a half hour that is that many half hours before the present one. */
function timeAgo(lang: Lang, slots: number): string {
  const words = trendWords[lang];
  if (slots === 0) return words.now;
  const hours = Math.floor(slots / SLOTS_PER_HOUR);
  const minutes = (slots % SLOTS_PER_HOUR) * (60 / SLOTS_PER_HOUR);
  const parts = [
    hours > 0 ? `${String(hours)} ${words.hours}` : "",
    minutes > 0 ? `${String(minutes)} ${words.minutes}` : "",
    words.ago,
  ];
  return parts.filter((part) => part !== "").join(" ");
}

/** One step line, scaled to the lowest and highest value it has in the day. */
function Chart({ lang, label, values }: { lang: Lang; label: string; values: (number | null)[] }) {
  const known = values.filter((value) => value !== null);
  const min = Math.min(...known);
  const max = Math.max(...known);
  /** The distance from the top in percent; a value that never changes stands in the middle. */
  const top = (value: number): number => {
    const share = max === min ? 0.5 : (value - min) / (max - min);
    return Math.round((100 - MARGIN - (100 - 2 * MARGIN) * share) * 100) / 100;
  };

  let line = "";
  let level: number | undefined;
  values.forEach((value, index) => {
    if (value === null) return;
    const y = top(value);
    // A value holds for its half hour; the line steps where the next one differs.
    if (level === undefined) line += `M${String(index)} ${String(y)}`;
    else if (y !== level) line += `V${String(y)}`;
    line += `H${String(index + 1)}`;
    level = y;
  });
  const grid = (max === min ? [top(max)] : [top(max), top(min)])
    .map((y) => `M0 ${String(y)}H${String(SLOTS)}`)
    .join("");

  return (
    <figure class="trend-chart">
      <div class="trend-y" aria-hidden="true">
        {max === min ? (
          <span class="trend-flat">{String(max)}</span>
        ) : (
          <>
            <span class="trend-max">{String(max)}</span>
            <span class="trend-min">{String(min)}</span>
          </>
        )}
      </div>
      <div class="trend-plot">
        <svg viewBox={`0 0 ${String(SLOTS)} 100`} preserveAspectRatio="none" role="img" aria-label={`${label}: ${String(known.at(-1))}`}>
          <path class="trend-grid" d={grid} />
          <path d={line} />
        </svg>
        <div class="trend-slots" aria-hidden="true">
          {values.map((value, index) => (
            <span class={index < SLOTS / 2 ? "trend-slot" : "trend-slot late"}>
              {value !== null && (
                <>
                  <i style={`bottom:${String(100 - top(value))}%`} />
                  <span class="trend-tip">{`${timeAgo(lang, SLOTS - 1 - index)}: ${String(value)}`}</span>
                </>
              )}
            </span>
          ))}
        </div>
      </div>
      <div class="trend-x" aria-hidden="true">
        <span>{timeAgo(lang, SLOTS)}</span>
        <span>{timeAgo(lang, SLOTS / 2)}</span>
        <span>{timeAgo(lang, 0)}</span>
      </div>
    </figure>
  );
}

export function TrendChart({ view, trend }: TrendChartProps) {
  const words = trendWords[view.lang];
  const { statuses, points } = trend;
  const finals = statuses.flatMap((status, position) => (status.final ? [position] : []));
  const choices = [
    { label: progressWords[view.lang].completed, positions: finals },
    ...statuses.map((status, position) => ({ label: status.name, positions: [position] })),
  ];

  return (
    <section class="trend">
      <h2>{words.heading}</h2>
      {points.every((counts) => counts === null) ? (
        <p>{words.none}</p>
      ) : (
        <div class="trend-choices" role="radiogroup" aria-label={words.choice}>
          {choices.map((choice, index) => (
            <>
              <label>
                <input type="radio" name="trend" checked={index === 0} /> <span>{choice.label}</span>
              </label>
              <Chart lang={view.lang} label={choice.label} values={seriesOf(points, choice.positions)} />
            </>
          ))}
        </div>
      )}
    </section>
  );
}
