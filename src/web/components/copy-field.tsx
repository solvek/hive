import type { CopyFieldProps } from "../contract.js";
import { copyWords } from "../i18n/copy.js";

/**
 * A value with an icon button that copies it (the client script reads data-copy). The button shows a
 * check mark and the status beside it says so once the value is copied.
 */
export function CopyField(props: CopyFieldProps) {
  const { view, value } = props;
  const words = copyWords[view.lang];
  return (
    <p class="copy">
      <code>{value}</code>
      <button type="button" data-copy={value} data-copied={words.copied} aria-label={words.copy} title={words.copy}>
        <svg class="icon-copy" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <svg class="icon-done" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </button>
      <span class="copied" role="status" />
    </p>
  );
}
