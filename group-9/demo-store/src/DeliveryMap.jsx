import { useEffect, useState } from "react";
import { storeApi } from "./api.js";
import GoogleDeliveryMap from "./GoogleDeliveryMap.jsx";
import OsmDeliveryMap from "./OsmDeliveryMap.jsx";

// The live delivery map: Google Maps when the store has a Google Maps key (Profile), otherwise
// OpenStreetMap. If Google refuses the key, it switches to OpenStreetMap by itself.
export default function DeliveryMap({ data }) {
  const [mapsKey, setMapsKey] = useState(undefined); // undefined = still asking the store server

  useEffect(() => {
    storeApi("/maps-config")
      .then((config) => setMapsKey(config.googleMapsKey || null))
      .catch(() => setMapsKey(null));
  }, []);

  if (mapsKey === undefined) return <div className="dm dm-loading" />;
  if (mapsKey) return <GoogleDeliveryMap data={data} mapsKey={mapsKey} onFail={() => setMapsKey(null)} />;
  return <OsmDeliveryMap data={data} />;
}
