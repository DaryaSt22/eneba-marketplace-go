/** Shows a recoverable data-loading failure and lets the visitor retry. */
export function RequestError({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <div className="notice">
      <p role="alert">{message}</p>
      <button className="button button-secondary" type="button" onClick={retry}>
        Try again
      </button>
    </div>
  );
}
