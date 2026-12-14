"use client";

import { useState } from "react";
import { OptionalBadge } from "@/components/couple/steps/OptionalBadge";
import { MapLinkHelp } from "@/components/couple/steps/MapLinkHelp";
import "@/components/couple/steps/steps.css";
import { NO_PLACE, mapLinkWarning, placeMode, venuePlace, type AgendaPlace, type PlaceMode, type VenueInfo } from "@/lib/couple/agenda-place";

/**
 * "Каде?" for an agenda item: nothing, the restaurant (name, hall, address
 * and map link filled in automatically) or another place typed by hand.
 */
export function AgendaPlaceFields({
  idPrefix,
  venue,
  value,
  onChange,
}: {
  idPrefix: string;
  venue: VenueInfo;
  value: AgendaPlace;
  onChange: (place: AgendaPlace) => void;
}) {
  const [mode, setMode] = useState<PlaceMode>(() => placeMode(value, venue));

  function choose(next: PlaceMode) {
    setMode(next);
    if (next === "none") onChange(NO_PLACE);
    else if (next === "venue") onChange(venuePlace(venue));
    else if (placeMode(value, venue) === "venue") onChange(NO_PLACE); // don't carry the restaurant's text into "another place"
  }

  const mapWarning = mapLinkWarning(value.mapUrl);

  return (
    <>
      <div>
        <label className="lab-s" htmlFor={`${idPrefix}-where`}>
          Каде <OptionalBadge />
        </label>
        <select id={`${idPrefix}-where`} aria-label="Каде (опционално)" className="fld" value={mode} onChange={(e) => choose(e.target.value as PlaceMode)}>
          <option value="none">Без место</option>
          <option value="venue">Во ресторанот — {venue.name}</option>
          <option value="custom">Друго место</option>
        </select>
      </div>
      {mode === "venue" ? (
        <p className="agenda-place-auto">
          {value.location}
          {value.address ? ` · ${value.address}` : ""}
        </p>
      ) : null}
      {mode === "custom" ? (
        <>
          <div>
            <label className="lab-s" htmlFor={`${idPrefix}-place`}>
              Назив на местото
            </label>
            <input
              id={`${idPrefix}-place`}
              className="fld"
              placeholder="пр. Црква Св. Климент Охридски"
              value={value.location}
              onChange={(e) => onChange({ ...value, location: e.target.value })}
              maxLength={200}
            />
          </div>
          <div>
            <label className="lab-s" htmlFor={`${idPrefix}-address`}>
              Адреса
            </label>
            <input id={`${idPrefix}-address`} className="fld" placeholder="Улица, град..." value={value.address} onChange={(e) => onChange({ ...value, address: e.target.value })} maxLength={500} />
          </div>
          <div>
            <label className="lab-s" htmlFor={`${idPrefix}-map`}>
              Линк до мапа <OptionalBadge />
            </label>
            <div className="st-field-row">
              <input id={`${idPrefix}-map`} aria-label="Линк до мапа (Google Maps)" className="fld" placeholder="https://maps.app.goo.gl/..." value={value.mapUrl} onChange={(e) => onChange({ ...value, mapUrl: e.target.value })} maxLength={2000} />
              <MapLinkHelp />
            </div>
            <p className="agenda-hint">Линкот мора да почнува со https:// — без тоа не се зачувува.</p>
            {mapWarning ? (
              <p className="st-warn" role="status">
                {mapWarning}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </>
  );
}
