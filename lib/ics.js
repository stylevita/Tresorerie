// Rappels pour le Calendrier de l'iPhone (format iCalendar .ics).
// Événement « journée entière » le jour de l'échéance, avec une alerte la veille à 9 h.

const pad = n => String(n).padStart(2, '0');
const dateVal = d => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
const stamp = () => { const d = new Date(); return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z'; };
const text = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Lignes de 75 octets maximum (repli RFC 5545)
function fold(line) {
  const bytes = new TextEncoder().encode(line); if (bytes.length <= 75) return line;
  const out = []; let cur = '', len = 0;
  for (const ch of line) { const l = new TextEncoder().encode(ch).length; if (len + l > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; } cur += ch; len += l; }
  out.push(cur); return out.join('\r\n ');
}

// ev: { uid, date (Date), title, description, rrule? }
function vevent(ev) {
  const end = new Date(ev.date); end.setDate(end.getDate() + 1);
  return [
    'BEGIN:VEVENT',
    'UID:' + ev.uid + '@tresorerie-perso',
    'DTSTAMP:' + stamp(),
    'DTSTART;VALUE=DATE:' + dateVal(ev.date),
    'DTEND;VALUE=DATE:' + dateVal(end),
    ev.rrule ? 'RRULE:' + ev.rrule : null,
    'SUMMARY:' + text(ev.title),
    ev.description ? 'DESCRIPTION:' + text(ev.description) : null,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15H', 'DESCRIPTION:' + text(ev.title), 'END:VALARM', // veille à 9 h
    'END:VEVENT'
  ].filter(Boolean);
}
export function buildIcs(events) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tresorerie Perso//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...events.flatMap(vevent), 'END:VCALENDAR'];
  return lines.map(fold).join('\r\n') + '\r\n';
}

// Règle de répétition d'un récurrent. Pour les jours 29 à 31, « le dernier jour existant parmi 28..jour »
// reproduit le calcul de l'appli (31 → 30 avril, 28 ou 29 février).
export function rruleFor(r) {
  const until = r.fin ? ';UNTIL=' + dateVal(r.fin) : '';
  return rruleBase(r) + until;
}
function rruleBase(r) {
  if (r.freq === 'hebdo') return 'FREQ=WEEKLY';
  const freq = r.freq === 'annuel' ? 'FREQ=YEARLY' : 'FREQ=MONTHLY' + (r.freq === 'trimestriel' ? ';INTERVAL=3' : '');
  const month = r.freq === 'annuel' ? ';BYMONTH=' + (r.start.getMonth() + 1) : '';
  if (r.jour <= 28) return freq + month + ';BYMONTHDAY=' + r.jour;
  const days = []; for (let d = 28; d <= r.jour; d++) days.push(d);
  return freq + month + ';BYMONTHDAY=' + days.join(',') + ';BYSETPOS=-1';
}
