// Shows an error from the store server or Aerrand: the message, plus the code for developers.
export default function ErrorBox({ error }) {
  if (!error) return null;
  return (
    <div className="error-box" role="alert">
      <strong>{error.message}</strong>
      {error.code && <code>{error.code}</code>}
      {error.details && Object.keys(error.details).length > 0 && (
        <pre>{JSON.stringify(error.details, null, 2)}</pre>
      )}
    </div>
  );
}
