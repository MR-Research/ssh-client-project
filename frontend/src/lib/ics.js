// ics.js — minimal RFC 5545 calendar-event builder for the calendar widget.
// The dashboard is read-only, so "Add to calendar" cannot write into the OS
// calendar directly (browsers can't); the portable handshake is a generated
// .ics file: opening/downloading it invokes the OS-native calendar handler
// (macOS Calendar.app, Windows Calendar/Outlook, GNOME Calendar, Google
// Calendar import…), which is the standard web equivalent of a deep link.
//
// buildIcs(events) → { filename, text }
//   events: [{ uid?, title, startEpoch (local ms), durationMin?, description?, location? }]
//
// Events are written as LOCAL FLOATING times (no Z / no TZID): the dates come
// from AD/server output without timezone info, so preserving the wall-clock
// time the operator saw is the honest representation; calendar apps place
// floating times in the viewer's zone.

const pad = n => String(n).padStart(2, '0');

/** epoch ms → "YYYYMMDDTHHMMSS" floating-local timestamp per RFC 5545. */
export function toFloatingStamp(epoch) {
  const d = new Date(epoch);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** RFC 5545 TEXT escaping (commas, semicolons, backslashes, newlines). */
export function escapeIcsText(v) {
  return String(v == null ? '' : v)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold lines > 75 octets per RFC 5545 §3.1 (continuation = single space). */
function foldLine(line) {
  if (line.length <= 73) return line;
  const out = [line.slice(0, 73)];
  let rest = line.slice(73);
  while (rest.length > 72) {
    out.push(' ' + rest.slice(0, 72));
    rest = rest.slice(72);
  }
  if (rest.length) out.push(' ' + rest);
  return out.join('\r\n');
}

/**
 * Build a VCALENDAR document for the given events. Returns
 * { filename, text, mimeType } — pass `text` to a Blob/anchor to hand it to
 * the OS calendar handler.
 */
export function buildIcs(events = []) {
  const stamp = toFloatingStamp(Date.now());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ssh-ops-dashboard//ops calendar export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH'
  ];
  events.forEach((ev, i) => {
    const start = toFloatingStamp(ev.startEpoch);
    const end = toFloatingStamp(ev.startEpoch + (ev.durationMin != null ? ev.durationMin : 60) * 60 * 1000);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${ev.uid || `ops-event-${i}-${ev.startEpoch}@ssh-ops-dashboard`}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${escapeIcsText(ev.title || 'Update password')}`,
      ev.description ? `DESCRIPTION:${escapeIcsText(ev.description)}` : null,
      ev.location ? `LOCATION:${escapeIcsText(ev.location)}` : null,
      'END:VEVENT'
    );
  });
  lines.push('END:VCALENDAR');
  const text = lines.filter(Boolean).map(foldLine).join('\r\n') + '\r\n';
  return {
    filename: 'update-password.ics',
    text,
    mimeType: 'text/calendar;charset=utf-8'
  };
}

/**
 * Trigger the OS calendar handler for one event: build a Blob .ics and click
 * a temporary anchor (download). Opening the downloaded file invokes the
 * native calendar app — the read-only dashboard's "native calendar" bridge.
 */
export function downloadIcs(event) {
  const { filename, text, mimeType } = buildIcs([event]);
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke after the download has been picked up.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}