// Where an agenda item takes place (0156): a name, an address and a map link.
// Pure, shared by the couple's agenda form and the tests.

export interface AgendaPlace {
  location: string;
  address: string;
  mapUrl: string;
}

export interface VenueInfo {
  name: string;
  address: string | null;
  /** The halls booked for the event. */
  rooms: string[];
  /** 0157: the address / map link of the first booked hall that has one; they win over the venue's own address. */
  roomAddress?: string | null;
  roomMapUrl?: string | null;
}

export const NO_PLACE: AgendaPlace = { location: "", address: "", mapUrl: "" };

/** The restaurant as a place: its name (with the hall), its address, and a Google Maps link to it. */
export function venuePlace(venue: VenueInfo): AgendaPlace {
  const address = venue.roomAddress?.trim() || venue.address?.trim() || "";
  const roomMap = venue.roomMapUrl?.trim();
  const location = venue.rooms.length > 0 ? `${venue.name} – ${venue.rooms.join(", ")}` : venue.name;
  const query = [venue.name, address].filter(Boolean).join(", ");
  const search = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  return { location, address, mapUrl: roomMap && /^https?:\/\//i.test(roomMap) ? roomMap : search };
}

export type PlaceMode = "none" | "venue" | "custom";

/** Which choice an existing place corresponds to: nothing, the restaurant, or somewhere else. */
export function placeMode(place: AgendaPlace, venue: VenueInfo): PlaceMode {
  if (!place.location.trim() && !place.address.trim() && !place.mapUrl.trim()) return "none";
  const venueName = venue.name.trim().toLowerCase();
  return venueName && place.location.trim().toLowerCase().startsWith(venueName) ? "venue" : "custom";
}

export type MapLinkStatus = "empty" | "ok" | "not-maps" | "invalid";

/**
 * Checks a pasted map link: an http(s) URL on a Google Maps host
 * (google.com/maps, maps.app.goo.gl, goo.gl/maps, maps.google.*). It only
 * advises — anything else is still saved, so existing data keeps working.
 */
export function mapLinkStatus(raw: string): MapLinkStatus {
  const value = raw.trim();
  if (!value) return "empty";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "invalid";
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  const isGoogle = host === "google.com" || /^(www\.)?google\.[a-z.]+$/.test(host);
  if (isGoogle && (path === "/maps" || path.startsWith("/maps/"))) return "ok";
  if (/^maps\.google\.[a-z.]+$/.test(host)) return "ok";
  if (host === "maps.app.goo.gl") return "ok";
  if (host === "goo.gl" && path.startsWith("/maps")) return "ok";
  return "not-maps";
}

/** The soft warning under the map link field; null when there is nothing to say. */
export function mapLinkWarning(raw: string): string | null {
  const status = mapLinkStatus(raw);
  if (status === "invalid") return "Ова не изгледа како веб-линк. Залепете го целиот линк што започнува со https://.";
  if (status === "not-maps") return "Ова не изгледа како линк од Google Maps. Може да го зачувате, но гостите можеби нема да ја најдат локацијата лесно.";
  return null;
}
