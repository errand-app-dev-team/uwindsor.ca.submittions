import { useEffect, useRef, useState } from "react";
import { storeApi } from "./api.js";
import ErrorBox from "./ErrorBox.jsx";

const WAIT_MS = 250; // search once the customer stops typing for this long

const newSession = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

// An address search box (used for both pickup and drop-off). Calls onPick({ label, lat, lng })
// when the customer picks a suggestion, or onPick(null) when they start typing again.
// `id` must be different for each box on the page.
//
// Suggestions come from Google Places when the store has a Google Maps key, otherwise from Photon.
// A Google suggestion has no coordinates yet: they're fetched when it's picked.
export default function AddressSearch({ id, label, placeholder, picked, onPick }) {
  const [query, setQuery] = useState(picked ? picked.label : "");
  const [suggestions, setSuggestions] = useState([]);
  const [provider, setProvider] = useState(null); // "google" or "photon"
  const [active, setActive] = useState(-1); // highlighted suggestion (arrow keys)
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [noResults, setNoResults] = useState(false); // the last search found nothing
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState(null);
  // One Google "session" per address typed: all its suggestions plus the pick are billed as one search.
  const session = useRef(newSession());

  // Search shortly after the last keystroke. Typing again cancels the waiting search.
  useEffect(() => {
    setNoResults(false);
    setSearching(false);
    if (picked || query.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      setSearching(true);
      storeApi(`/addresses?q=${encodeURIComponent(query.trim())}&session=${session.current}`)
        .then((result) => {
          if (!current) return;
          setSuggestions(result.addresses);
          setProvider(result.provider ?? null);
          setActive(result.addresses.length ? 0 : -1);
          setNoResults(result.addresses.length === 0);
        })
        .catch((err) => current && setError(err))
        .finally(() => current && setSearching(false));
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, picked]);

  function type(text) {
    setQuery(text);
    setError(null);
    if (picked) onPick(null); // changing the text means a new search
  }

  async function choose(address) {
    setSuggestions([]);
    setError(null);
    let full = address;
    if (address.lat === undefined && address.id) {
      // A Google suggestion: get its exact address and coordinates.
      setQuery(address.label);
      setChoosing(true);
      try {
        full = await storeApi(`/addresses/place/${encodeURIComponent(address.id)}?session=${session.current}`);
      } catch (err) {
        setError(err);
        return;
      } finally {
        setChoosing(false);
      }
    }
    session.current = newSession(); // the next address is a new search
    setQuery(full.label);
    onPick({ label: full.label, lat: full.lat, lng: full.lng });
  }

  function keys(event) {
    if (!suggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(suggestions[active]);
    } else if (event.key === "Escape") {
      setSuggestions([]);
    }
  }

  function useMyLocation() {
    setError(null);
    if (!navigator.geolocation) {
      setError({ message: "This browser can't share your location. Type your address instead." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude.toFixed(6);
        const lng = position.coords.longitude.toFixed(6);
        let label = `My location (${lat}, ${lng})`;
        try {
          // Turn the coordinates into a street address, if the address service knows one.
          const result = await storeApi(`/addresses/reverse?lat=${lat}&lng=${lng}`);
          if (result.addresses[0]) label = result.addresses[0].label;
        } catch {
          // Keep the coordinates as the label; the delivery still works.
        }
        setLocating(false);
        choose({ label, lat, lng });
      },
      () => {
        setLocating(false);
        setError({ message: "We couldn't get your location. Allow location access, or type your address." });
      },
      { timeout: 10000 },
    );
  }

  const listId = `${id}-suggestions`;

  return (
    <div className="address-search">
      <label htmlFor={id}>{label}</label>
      <div className="address-row">
        <input
          id={id}
          type="search"
          autoComplete="off"
          placeholder={placeholder}
          value={query}
          onChange={(e) => type(e.target.value)}
          onKeyDown={keys}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={active >= 0 && suggestions.length ? `${listId}-${active}` : undefined}
        />
        <button type="button" className="btn" onClick={useMyLocation} disabled={locating}>
          {locating ? "Locating…" : "📍 Use my current location"}
        </button>
      </div>

      {(searching || choosing) && <p className="muted small searching">{choosing ? "Getting the exact address…" : "Searching…"}</p>}
      {suggestions.length > 0 && (
        <ul id={listId} className="suggestions" role="listbox">
          {suggestions.map((address, i) => (
            <li key={address.id ?? address.label} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
              <button type="button" tabIndex={-1} className={i === active ? "on" : ""} onMouseEnter={() => setActive(i)} onClick={() => choose(address)}>
                {address.label}
              </button>
            </li>
          ))}
          {provider === "google" && <li className="powered">powered by Google</li>}
        </ul>
      )}
      {noResults && <p className="muted small">No matches. Keep typing, or add the city.</p>}
      {picked && <p className="picked small">✓ {picked.label}</p>}
      <ErrorBox error={error} />
    </div>
  );
}
