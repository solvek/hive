import { progress } from "../../core/progress.js";
import type { ProgressBlockProps } from "../contract.js";
import { progressWords } from "../i18n/progress.js";

/** A count with its percent, as "3 (30%)". */
function withPercent(pages: number, percent: number): string {
  return `${String(pages)} (${String(percent)}%)`;
}

/** Page counts of a project: totals, pages in work, completed pages and every status. */
export function ProgressBlock(props: ProgressBlockProps) {
  const { view, counts } = props;
  const words = progressWords[view.lang];
  const figures = progress(counts);

  return (
    <section class="progress">
      <h2>{words.heading}</h2>
      <dl>
        <div>
          <dt>{words.total}</dt>
          <dd>{String(figures.total)}</dd>
        </div>
        <div>
          <dt>{words.busy}</dt>
          <dd>{withPercent(figures.busy, figures.busyPercent)}</dd>
        </div>
        <div>
          <dt>{words.completed}</dt>
          <dd>{withPercent(figures.done, figures.donePercent)}</dd>
        </div>
      </dl>
      <progress value={figures.donePercent} max={100} aria-label={words.bar}>
        {`${String(figures.donePercent)}%`}
      </progress>
      <h3>{words.byStatus}</h3>
      <ul>
        {figures.byStatus.map((status) => (
          <li>{`${status.name}: ${withPercent(status.pages, status.percent)}`}</li>
        ))}
      </ul>
    </section>
  );
}
