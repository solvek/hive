import type { ConfirmButtonProps } from "../contract.js";

/** A POST form whose submit asks the question first (the client script reads data-confirm). */
export function ConfirmButton(props: ConfirmButtonProps) {
  const { action, label, question } = props;
  return (
    <form method="post" action={action} data-confirm={question}>
      <button type="submit">{label}</button>
    </form>
  );
}
