import type { Child } from "hono/jsx";
import type { AttributeTableProps } from "../contract.js";
import { attributeWords } from "../i18n/attributes.js";

/** Values longer than this are collapsed until their [data-expand] button is pressed. */
const LONG_VALUE = 200;

/** A whole-word http:// or https:// URL; trailing punctuation stays outside the link. */
const URL_PATTERN = /(?<!\w)https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)]/g;

type Words = (typeof attributeWords)[keyof typeof attributeWords];

/** Splits text into plain parts and links. Hono escapes every plain part. */
export function linkify(text: string): Child[] {
  const parts: Child[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0];
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <a href={url} rel="noopener noreferrer">
        {url}
      </a>,
    );
    last = match.index + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function renderValue(text: string, words: Words): Child {
  if (text.length <= LONG_VALUE) return <div>{linkify(text)}</div>;
  // The button sits beside the box, not inside it, so it stays visible while collapsed.
  return (
    <>
      <div data-expandable>{linkify(text)}</div>
      <button type="button" data-expand aria-expanded="false">
        {words.showFull}
      </button>
    </>
  );
}

/** Name and value rows, sorted by name. */
export function AttributeTable(props: AttributeTableProps) {
  const { view, attrs } = props;
  const words = attributeWords[view.lang];
  const names = Object.keys(attrs).sort();

  if (names.length === 0) return <p>{words.empty}</p>;

  return (
    <table class="attributes">
      <thead>
        <tr>
          <th scope="col">{words.name}</th>
          <th scope="col">{words.value}</th>
        </tr>
      </thead>
      <tbody>
        {names.map((name) => {
          const value = attrs[name] ?? null;
          return (
            <tr>
              <th scope="row">{name}</th>
              <td>{value === null ? <em>{words.notAsked}</em> : renderValue(value, words)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
