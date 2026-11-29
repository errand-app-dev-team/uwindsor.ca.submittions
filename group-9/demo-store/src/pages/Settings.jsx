import { useEffect, useState } from "react";
import { storeApi } from "../api.js";
import ErrorBox from "../ErrorBox.jsx";

// Profile → Delivery settings. The key is sent to the store server once and never shown again.
export default function Settings() {
  const [saved, setSaved] = useState(null); // { configured, maskedKey, environment, baseUrl }
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("http://localhost:8000/v1");
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [connection, setConnection] = useState(null); // { ok: true, areas } or { ok: false, error }
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    storeApi("/settings")
      .then((s) => {
        setSaved(s);
        setBaseUrl(s.baseUrl);
      })
      .catch(setError);
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice("");
    setConnection(null);
    try {
      const result = await storeApi("/settings", { method: "POST", body: { apiKey, baseUrl } });
      setSaved(result);
      setApiKey(""); // the browser forgets the key as soon as the server has it
      setNotice("Saved.");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    setConnection(null);
    setBusy(true);
    try {
      const result = await storeApi("/test-connection", { method: "POST" });
      setConnection({ ok: true, areas: result.serviceAreas.map((a) => a.name).join(", ") });
    } catch (err) {
      setConnection({ ok: false, error: err });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings">
      <h1>Profile</h1>
      <form className="card form" onSubmit={save}>
        <h2>Delivery settings</h2>
        <p className="muted">
          Connect the store to Aerrand. Create a key in the Aerrand dashboard under API keys, then paste it here. It is saved on the
          store's server and never stays in this browser.
        </p>

        {saved?.locked && (
          <p className="ok-text">This shop is deployed: its key and API address come from the host's settings and can't be changed here.</p>
        )}
        {saved?.configured && (
          <p className="saved-key">
            Current key <code>{saved.maskedKey}</code> <span className={`env env-${saved.environment}`}>{saved.environment}</span>
          </p>
        )}

        <label>
          <span>{saved?.configured ? "Replace API key (leave empty to keep the current one)" : "Aerrand API key"}</span>
          <input
            id="api-key"
            type="password"
            autoComplete="off"
            spellCheck="false"
            placeholder="aer_test_..."
            value={apiKey}
            disabled={saved?.locked}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </label>
        <label>
          <span>API base URL</span>
          <input id="base-url" value={baseUrl} disabled={saved?.locked} onChange={(e) => setBaseUrl(e.target.value)} />
        </label>

        <h2 className="settings-sub">Address search</h2>
        <p className="muted">
          {saved?.addressSearch === "google" ? (
            <>
              Using <strong>Google Places</strong> (key <code>{saved.maskedGoogleKey}</code> from <code>demo-store/.env</code>).
            </>
          ) : (
            <>
              Using the free <strong>Photon</strong> search (OpenStreetMap). For faster, exact street addresses, put a Google Maps key in{" "}
              <code>demo-store/.env</code> as <code>GOOGLE_MAPS_API_KEY</code> and restart the store.
            </>
          )}
        </p>

        <ErrorBox error={error} />
        {notice && <p className="ok-text">{notice}</p>}

        <div className="actions">
          <button type="submit" className="btn primary" disabled={busy || saved?.locked}>
            Save
          </button>
          <button type="button" className="btn" onClick={testConnection} disabled={busy || !saved?.configured}>
            Test connection
          </button>

        </div>

        {connection?.ok && (
          <p className="connected" role="status">
            ● Connected. Aerrand delivers in: {connection.areas}.
          </p>
        )}
        {connection && !connection.ok && <ErrorBox error={connection.error} />}
      </form>
    </section>
  );
}
