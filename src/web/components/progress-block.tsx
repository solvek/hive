import { progress } from "../../core/progress.js";
import type { ProgressBlockProps } from "../contract.js";
import { progressWords } from "../i18n/progress.js";

/** A row of the figures: its label, the pages and, where it says something, the share of all pages. */
function Row(props: { label: string; pages: number; percent?: number }) {
  return (
    <tr>
      <th scope="row">{props.label}</th>
      <td class="num">{String(props.pages)}</td>
      <td class="num">{props.percent === undefined ? "" : `${String(props.percent)}%`}</td>
    </tr>
  );
}

/** The share of completed pages. It stands right under the title of what it describes. */
export function ProgressBar(props: ProgressBlockProps) {
  const { view, counts } = props;
  const percent = progress(counts).donePercent;
  return (
    <progress value={percent} max={100} aria-label={progressWords[view.lang].bar}>
      {`${String(percent)}%`}
    </progress>
  );
}

/** Page counts of a project: totals, pages in work, completed pages and every status. */
export function ProgressBlock(props: ProgressBlockProps) {
  const { view, counts } = props;
  const words = progressWords[view.lang];
  const figures = progress(counts);

  return (
    <section class="progress">
      <h2>{words.heading}</h2>
      <table class="figures">
        <tbody>
          <Row label={words.total} pages={figures.total} />
          <Row label={words.busy} pages={figures.busy} percent={figures.busyPercent} />
          <Row label={words.completed} pages={figures.done} percent={figures.donePercent} />
        </tbody>
      </table>
      <h3>{words.byStatus}</h3>
      <table class="figures">
        <thead>
          <tr>
            <th scope="col">{words.status}</th>
            <th scope="col" class="num">
              {words.pages}
            </th>
            <th scope="col" class="num">
              %
            </th>
          </tr>
        </thead>
        <tbody>
          {figures.byStatus.map((status) => (
            <Row label={status.name} pages={status.pages} percent={status.percent} />
          ))}
        </tbody>
      </table>
    </section>
  );
}
