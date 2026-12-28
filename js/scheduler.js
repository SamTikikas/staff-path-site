// Pure scheduling logic: no DOM, no storage. Tested by app/tests/scheduler.test.js (node --test).
(function () {
  "use strict";

  // Gaps between reviews, chosen so a topic learned on day N comes back on N+1, N+3, N+7, N+14, N+30, N+60, N+120.
  const GAPS = [1, 2, 4, 7, 16, 30, 60];
  // You study until ~3 am, so a "study day" starts at 4 am.
  const DAY_STARTS_AT_HOUR = 4;

  const pad = (n) => String(n).padStart(2, "0");

  function localISO(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function parseISO(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function studyDate(now = new Date(), startsAt = DAY_STARTS_AT_HOUR) {
    return localISO(new Date(now.getTime() - startsAt * 3600 * 1000));
  }

  function addDays(iso, n) {
    const d = parseISO(iso);
    d.setDate(d.getDate() + n);
    return localISO(d);
  }

  // Whole days from a to b, immune to daylight-saving shifts.
  function daysBetween(a, b) {
    const [ay, am, ad] = a.split("-").map(Number);
    const [by, bm, bd] = b.split("-").map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
  }

  const plannedDate = (start, n) => addDays(start, n - 1);

  // "Shift, don't skip": today's day is the first one you haven't finished.
  function currentDayN(days, completed) {
    const next = days.find((d) => !completed[d.n]);
    return next ? next.n : days.length + 1;
  }

  function daysBehind(start, today, currentN) {
    const scheduled = daysBetween(start, today) + 1;   // the day number the calendar says
    return Math.max(0, scheduled - currentN);
  }

  // Consecutive study dates with a finished day, ending today (or yesterday, if today isn't done yet).
  function streak(completedDates, today) {
    const dates = new Set(completedDates);
    let d = dates.has(today) ? today : addDays(today, -1);
    let n = 0;
    while (dates.has(d)) { n += 1; d = addDays(d, -1); }
    return n;
  }

  // ---------------------------------------------------------------- spaced review (Leitner boxes)
  function newCard(today) {
    return { box: 0, due: addDays(today, GAPS[0]), scores: [] };
  }

  // score 3: move up a box (longer gap) · 2: same gap again · 0-1: back to tomorrow.
  function reviewCard(card, score, today) {
    let box = card.box;
    if (score >= 3) box = Math.min(box + 1, GAPS.length - 1);
    else if (score <= 1) box = 0;
    return { box, due: addDays(today, GAPS[box]), scores: [...card.scores, { date: today, score }] };
  }

  const lastScore = (c) => (c.scores.length ? c.scores[c.scores.length - 1].score : 3);

  // Due cards, weakest and most overdue first, capped so revision stays ~10 minutes.
  function dueCards(cards, today, limit = 15) {
    return Object.entries(cards)
      .filter(([, c]) => c.due <= today)
      .sort(([, a], [, b]) => lastScore(a) - lastScore(b) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))
      .slice(0, limit)
      .map(([id]) => id);
  }

  // ---------------------------------------------------------------- what each slot asks of you
  // A topic split over `of` days: part 1 = §1–5, the rest of §6–11 spread over the remaining parts.
  function sectionsForPart(part, of) {
    if (of <= 1) return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (part === 1) return [1, 2, 3, 4, 5];
    const rest = [6, 7, 8, 9, 10, 11];
    const size = Math.ceil(rest.length / (of - 1));
    const secs = rest.slice((part - 2) * size, (part - 1) * size);
    return part === of ? secs.concat(12) : secs;   // "Make it stick" closes the topic
  }

  // The five evidence-based steps, spread over the days a topic takes.
  function stepsFor(part, of) {
    if (of <= 1) return ["pretest", "explain1", "read", "explain2", "posttest"];
    if (part === 1) return ["pretest", "explain1", "read"];
    if (part === of) return ["read", "explain2", "posttest"];
    return ["read"];
  }

  // ---------------------------------------------------------------- labels
  function dayTitle(day, topics) {
    if (day.kind === "learn") {
      return day.slots.map((s) => (s.catchup ? "catch-up" : s.id + (s.of > 1 ? ` (${s.part}/${s.of})` : ""))).join(" · ");
    }
    if (day.kind === "review") {
      const bits = ["Review day"];
      if (day.case) bits.push(`design case ${day.case.id}`); else bits.push("mock interview");
      if (day.beh && day.beh.id) bits.push(day.beh.id);
      return bits.join(" · ");
    }
    return day.items[0];
  }

  function dayDetails(day, topics) {
    const name = (id) => (topics[id] ? topics[id].name : id);
    if (day.kind === "learn") {
      return day.slots.map((s) => s.catchup ? `${s.track}: catch-up / deepen a weak topic`
        : `${s.id} ${name(s.id)}${s.of > 1 ? ` (part ${s.part}/${s.of})` : ""}`);
    }
    if (day.kind === "review") {
      return ["Recall quiz on the week's topics",
        day.case ? `Design case: ${day.case.id} ${day.case.name}` : "Mixed mock interview (all three tracks)",
        day.beh && day.beh.id ? `Behavioral: ${day.beh.id} ${name(day.beh.id)}` : `Behavioral: ${day.beh ? day.beh.text : ""}`,
        "Retro"];
    }
    return day.items;
  }

  // ---------------------------------------------------------------- calendar file (.ics)
  const icsEscape = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

  // Lines longer than 75 bytes must be folded (RFC 5545); fold by characters, conservatively.
  function fold(line) {
    const out = [];
    let rest = line;
    while (rest.length > 70) { out.push(rest.slice(0, 70)); rest = " " + rest.slice(70); }
    out.push(rest);
    return out.join("\r\n");
  }

  // One event per study day from `fromDay`, at your study time, with a 10-minute reminder.
  // Times are "floating" (no time zone), so your phone shows them at your local time.
  function buildIcs({ days, topics, start, time = "20:00", fromDay = 1, minutes = 120, now = new Date() }) {
    const [hh, mm] = time.split(":").map(Number);
    const endMin = hh * 60 + mm + minutes;
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//staff-engineer-path//learning-app//EN", "CALSCALE:GREGORIAN",
      "X-WR-CALNAME:Staff engineer path"];
    const offset = fromDay - 1;      // re-planning from day N moves N to `start`
    for (const day of days) {
      if (day.n < fromDay) continue;
      const date = addDays(start, day.n - 1 - offset);
      const endDate = addDays(date, Math.floor(endMin / 1440));
      const ymd = (iso) => iso.replace(/-/g, "");
      const t = (m) => `${pad(Math.floor((m % 1440) / 60))}${pad(m % 60)}00`;
      lines.push("BEGIN:VEVENT", `UID:day-${day.n}@staff-engineer-path`, `DTSTAMP:${stamp}`,
        `DTSTART:${ymd(date)}T${pad(hh)}${pad(mm)}00`, `DTEND:${ymd(endDate)}T${t(endMin)}`,
        fold(`SUMMARY:${icsEscape(`Day ${day.n}: ${dayTitle(day, topics)}`)}`),
        fold(`DESCRIPTION:${icsEscape(dayDetails(day, topics).join("\n") + "\n\nOpen the learning app and start with revision.")}`),
        "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT10M", fold(`DESCRIPTION:${icsEscape(`Study: day ${day.n}`)}`), "END:VALARM",
        "END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
  }

  const Sched = { GAPS, localISO, parseISO, studyDate, addDays, daysBetween, plannedDate, currentDayN, daysBehind,
    streak, newCard, reviewCard, dueCards, sectionsForPart, stepsFor, dayTitle, dayDetails, buildIcs };
  if (typeof module !== "undefined" && module.exports) module.exports = Sched;
  else window.Sched = Sched;
})();
