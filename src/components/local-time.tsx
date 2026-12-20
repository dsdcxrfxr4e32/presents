"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};
const format = (iso: string, withTime: boolean, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone })
    .format(new Date(iso));

/** A date in the reader's own time zone. The server renders UTC; the browser swaps in local time. */
export function LocalTime({ iso, withTime = true, className = "" }: { iso: string; withTime?: boolean; className?: string }) {
  const text = useSyncExternalStore(noop, () => format(iso, withTime), () => format(iso, withTime, "UTC"));
  return <time dateTime={iso} className={`num ${className}`}>{text}</time>;
}
