import type { CopyFieldProps } from "../contract.js";
import { copyWords } from "../i18n/copy.js";

/** A value with a button that copies it (the client script reads data-copy). */
export function CopyField(props: CopyFieldProps) {
  const { view, value } = props;
  const words = copyWords[view.lang];
  return (
    <p class="copy">
      <code>{value}</code>
      <button type="button" data-copy={value} data-copied={words.copied} aria-live="polite">
        {words.copy}
      </button>
    </p>
  );
}
