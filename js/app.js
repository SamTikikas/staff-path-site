// The learning app: views, progress storage and the study flow. Scheduling maths lives in scheduler.js.
(function () {
  "use strict";
  const D = window.APP_DATA;
  const S = window.Sched;
  const KEY = "staffPath.v1";
  const $app = document.getElementById("app");
  const LAST_DAY = D.days[D.days.length - 1].n;

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const today = () => S.studyDate();
  const dayByN = (n) => D.days.find((d) => d.n === n);
  const topic = (id) => D.topics[id];
  const QIDX = {};
  for (const t of Object.values(D.topics)) for (const q of t.questions) QIDX[q.id] = { ...q, topicId: t.id };
  const fmtDate = (iso) => S.parseISO(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function toast(msg) {
    const el = document.createElement("div");
    el.className = "toast"; el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2200);
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------------------------------------------------------------- progress (localStorage + backup file)
  const blank = () => ({ v: 1, startDate: null, studyTime: "20:00", completed: {}, topics: {}, ticks: {},
    cards: {}, retro: {}, mock: {}, notes: [], answers: {}, deeper: {}, checks: {} });
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      return s && s.v === 1 ? Object.assign(blank(), s) : blank();
    } catch (e) { return blank(); }
  }
  let st = load();
  function save() { localStorage.setItem(KEY, JSON.stringify(st)); }
  const T = (id) => (st.topics[id] = st.topics[id] || { read: {} });

  // ---------------------------------------------------------------- what a day contains
  // Each day is a list of slots; a slot's key is "<day>:<index>".
  function slotsOf(day) {
    const k = (i) => `${day.n}:${i}`;
    if (day.kind === "learn") {
      return day.slots.map((s, i) => s.catchup
        ? { key: k(i), kind: "catchup", track: s.track }
        : { key: k(i), kind: "topic", track: s.track, id: s.id, part: s.part, of: s.of });
    }
    if (day.kind === "review") {
      const out = [{ key: k(0), kind: "quiz", track: "H" }];
      out.push(day.case ? { key: k(1), kind: "topic", track: day.case.id[0], id: day.case.id, part: 1, of: 1, label: "Design case" }
        : { key: k(1), kind: "mock", track: "S" });
      out.push(day.beh && day.beh.id ? { key: k(2), kind: "topic", track: "H", id: day.beh.id, part: 1, of: 1, label: "Behavioral" }
        : { key: k(2), kind: "task", track: "H", text: day.beh ? day.beh.text : "Behavioral practice" });
      out.push({ key: k(3), kind: "retro", track: "H" });
      return out;
    }
    return day.items.map((text, i) => ({ key: k(i), kind: "task", track: "BSA"[i] || "B", text }));
  }

  function stepDone(id, step, part) {
    const t = st.topics[id];
    if (!t) return false;
    if (step === "read") return !!t.read[part];
    return !!(t[step] && t[step].done);
  }

  function slotDone(slot, n) {
    switch (slot.kind) {
      case "topic": return S.stepsFor(slot.part, slot.of).every((s) => stepDone(slot.id, s, slot.part));
      case "mock": return !!(st.mock[n] && st.mock[n].done);
      case "retro": return !!(st.retro[n] || "").trim();
      default: return !!st.ticks[slot.key];
    }
  }

  // Suggested minutes per step, fitted into the slot's time.
  function stepMinutes(step, slot) {
    const total = (D.tracks[slot.track] || { minutes: 30 }).minutes;
    const steps = S.stepsFor(slot.part, slot.of);
    const fixed = { pretest: 4, explain1: 2, explain2: 3, posttest: 6 };
    if (step !== "read") return fixed[step];
    return Math.max(10, total - steps.filter((s) => s !== "read").reduce((m, s) => m + fixed[s], 0));
  }

  const STEP_NAMES = { pretest: "1 · Pre-test", explain1: "2 · Explain first", read: "3 · Read", explain2: "4 · Explain again", posttest: "5 · Post-test" };

  // ---------------------------------------------------------------- lessons load on demand (works from file://)
  const lessons = {};
  const waiting = {};
  window.__lesson = (id, data) => { lessons[id] = data; (waiting[id] || []).forEach((f) => f(data)); delete waiting[id]; };
  function loadLesson(id) {
    if (lessons[id]) return Promise.resolve(lessons[id]);
    if (window.Vault) return window.Vault.lesson(id).then((l) => (lessons[id] = l));   // hosted, encrypted site
    return new Promise((resolve, reject) => {
      (waiting[id] = waiting[id] || []).push(resolve);
      const s = document.createElement("script");
      s.src = `lessons/${id}.js?v=${D.build}`;   // new build → fresh copy, not a cached one
      s.onerror = () => reject(new Error(`lessons/${id}.js not found. Run tools/build_app_data.py`));
      document.head.appendChild(s);
    });
  }
  // Files outside app/ (the .md articles, STORY-BANK.md) are next door when the app runs from disk.
  // On the hosted site they aren't uploaded, so those links open the private GitHub repo instead.
  const REPO = "https://github.com/SamTikikas/staff-engineer-path/blob/main/01-learning/";
  const LOCAL = location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const outside = (rel) => (LOCAL ? rel : REPO + rel.replace(/^(\.\.\/)+/, ""));
  // A lesson is shown as numbered blocks: first principles, the picture, then sections 1–12.
  const LABELS = { 9: "Hands-on", 10: "Interview", 11: "Remember", 12: "Make it stick" };
  function lessonBlocks(lesson) {
    const doc = new DOMParser().parseFromString(lesson.intro, "text/html");
    const heads = [...doc.body.querySelectorAll(":scope > h3")];
    const hook = heads.length && !/^\W*(first principles|start here)/i.test(heads[0].textContent) ? heads.shift().textContent : "";
    const meta = doc.body.querySelector("blockquote.callout-note");
    const intro = heads.map((h) => {
      let html = "", el = h.nextElementSibling;
      for (; el && el.tagName !== "H3"; el = el.nextElementSibling) if (el.tagName !== "HR") html += el.outerHTML;
      const first = /first principles/i.test(h.textContent);
      return { key: first ? "first" : "picture", label: first ? "Think from zero" : "See it",
        title: h.textContent.replace(/^[^A-Za-z]+/, ""), html };
    });
    const deep = lesson.sections.map((s) => ({ key: s.n, label: LABELS[s.n] || "Deep dive", title: s.title, html: s.html }));
    const blocks = intro.concat(deep);
    blocks.forEach((b, i) => (b.num = String(i + 1).padStart(2, "0")));
    return { hook, meta: meta ? meta.innerHTML : "", blocks };
  }
  function lessonHTML(lesson, sections, withIntro) {
    const { blocks } = lessonBlocks(lesson);
    const shown = blocks.filter((b) => (typeof b.key === "number" ? !sections || sections.includes(b.key) : withIntro));
    const note = (st.answers || {})[lesson.id] || "";
    // Until "Go deeper" is clicked, a beginner sees first principles, the picture and "Make it stick".
    const collapse = withIntro && !st.deeper[lesson.id];
    const deep = (b) => collapse && typeof b.key === "number" && b.key !== 12;
    const html = `<div class="lesson">${shown.map((b) => `<section id="ls-${b.num}"${deep(b) ? ' class="deep"' : ""}>
      <div class="num">${b.num} / ${b.label}</div><h2>${esc(b.title)}</h2>${b.html}
      ${b.key === 12 ? `<label for="note">Your answers (saved on this device)</label>
        <textarea id="note" data-answer="${lesson.id}" placeholder="Write it without looking">${esc(note)}</textarea>` : ""}
    </section>`).join("")}</div>`;
    return LOCAL ? html : html.replace(/href="(\.\.\/[^"]*)"/g, (m, rel) => `href="${outside(rel)}" rel="noopener"`);
  }
  // The full lesson page also gets a header and a "Lesson map" down the side.
  function lessonFrame(lesson) {
    const { hook, meta, blocks } = lessonBlocks(lesson);
    const hero = document.getElementById("hero-sub");
    if (hero) hero.textContent = hook;
    const info = document.getElementById("hero-meta");
    if (info) info.innerHTML = meta;
    const nav = document.getElementById("lesson-nav");
    const locked = (b) => document.querySelector(`.lesson.basics #ls-${b.num}.deep`) ? ' class="locked"' : "";
    if (nav) nav.innerHTML = `<small>Lesson map</small>${blocks.map((b) =>
      `<button data-jump="ls-${b.num}"${locked(b)}>${b.num} &nbsp; ${esc(b.key === "first" ? "First principles" : b.key === "picture" ? "The picture" : b.title)}</button>`).join("")}`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-jump]");
    if (!b) return;
    const to = b.dataset.jump === "task"
      ? [...document.querySelectorAll(".lesson section")].find((s) => /Hands-on/.test(s.querySelector(".num").textContent))
      : b.dataset.jump === "stick"
        ? [...document.querySelectorAll(".lesson section")].pop()
        : document.getElementById(b.dataset.jump);
    if (!to) return;
    if (to.matches(".lesson.basics .deep")) document.querySelector(".gate button").click();
    drawing.then(() => to.scrollIntoView({ behavior: "smooth" }));
  });
  document.addEventListener("input", (e) => {
    const id = e.target.dataset && e.target.dataset.answer;
    if (!id) return;
    (st.answers = st.answers || {})[id] = e.target.value;
    save();
  });
  window.addEventListener("scroll", () => {
    const links = [...document.querySelectorAll("#lesson-nav [data-jump]")];
    let on = links[0];
    for (const a of links) {
      const s = document.getElementById(a.dataset.jump);
      if (s && s.getClientRects().length && s.getBoundingClientRect().top < 140) on = a;
    }
    links.forEach((a) => a.classList.toggle("sel", a === on));
  }, { passive: true });
  function fillLesson(id, sections, withIntro) {
    loadLesson(id).then((l) => {
      const box = document.getElementById("lesson-box");
      if (!box) return;
      box.innerHTML = lessonHTML(l, sections, withIntro);
      const page = box.querySelector(".lesson");
      LessonUI.stepReveal(page);
      LessonUI.zoom(page);
      const last = page.querySelector("textarea[data-answer]");
      LessonUI.checklist(last && last.closest("section"), l.id[0] === "H", st.checks[l.id] || [], (ticked) => { st.checks[l.id] = ticked; save(); });
      LessonUI.basics(page, () => {
        st.deeper[l.id] = true;
        save();
        document.querySelectorAll("#lesson-nav .locked").forEach((b) => b.classList.remove("locked"));
        drawDiagrams(box);
      });
      if (document.getElementById("lesson-nav")) lessonFrame(l);
      drawDiagrams(box);
    }).catch((e) => { const box = document.getElementById("lesson-box"); if (box) box.textContent = e.message; });
  }

  // Mermaid (vendor/mermaid.min.js, bundled so it works offline) is loaded only when a lesson has diagrams.
  let mermaidReady = null;
  function loadMermaid() {
    if (!mermaidReady) {
      mermaidReady = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "vendor/mermaid.min.js?v=ad6c5d7fc7";
        s.onload = () => {
          window.mermaid.initialize(LessonUI.diagramConfig);
          resolve(window.mermaid);
        };
        s.onerror = () => reject(new Error("vendor/mermaid.min.js missing"));
        document.head.appendChild(s);
      });
    }
    return mermaidReady;
  }
  // Diagrams in still-hidden sections are drawn when they open: Mermaid can't measure hidden text.
  let drawing = Promise.resolve();
  function drawDiagrams(box) {
    const nodes = [...box.querySelectorAll("pre.diagram-src:not([data-processed])")].filter((n) => !n.closest(".basics .deep"));
    if (!nodes.length) return;
    drawing = loadMermaid().then((m) => m.run({ nodes, suppressErrors: true })).catch((e) => {
      nodes.forEach((n) => n.classList.add("mermaid-failed"));
      console.warn("Diagram failed:", e);
    });
  }

  // ---------------------------------------------------------------- timer for the current step
  // One countdown per step (or per question in revision); re-rendering the same step keeps its clock.
  let timer = null;
  const timerEnds = {};
  function startTimer(minutes, key) {
    clearInterval(timer);
    const id = key || location.hash;
    if (!timerEnds[id]) timerEnds[id] = Date.now() + minutes * 60000;
    const end = timerEnds[id];
    const tick = () => {
      const el = document.getElementById("timer");
      if (!el) return clearInterval(timer);
      const left = Math.round((end - Date.now()) / 1000);
      const a = Math.abs(left);
      el.textContent = `${left < 0 ? "+" : ""}${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")} ${left < 0 ? "over" : "left"}`;
      el.classList.toggle("over", left < 0);
    };
    tick(); timer = setInterval(tick, 1000);
  }

  // ---------------------------------------------------------------- views
  let ui = {};
  const views = {};

  views.start = () => `
    <h1>Start your 133-day path</h1>
    <p>Three tracks every day (backend, system design, AI), about 2 hours, with a review day every 7th day.
       Each topic follows five steps that make it stick: <b>pre-test → explain first → read → explain again → post-test</b>,
       then spaced revision on day +1, +3, +7, +14 and +30.</p>
    <div class="card">
      <label for="f-start">Start date</label>
      <input type="date" id="f-start" value="${esc(st.startDate || D.defaultStart)}">
      <label for="f-time">Daily study time (for calendar reminders)</label>
      <input type="time" id="f-time" value="${esc(st.studyTime)}">
      <p class="muted small">Your progress is saved in this browser. Export a backup from Settings now and then.</p>
      <button class="primary" data-act="saveStart">Save and continue</button>
    </div>`;

  function dayHeader(day, n, cur) {
    const planned = S.plannedDate(st.startDate, n);
    const behind = S.daysBehind(st.startDate, today(), cur);
    const done = Object.keys(st.completed).length;
    const strk = S.streak(Object.values(st.completed), today());
    return `
      <div class="row spread">
        <div>
          <h1>Day ${n} <span class="muted small">of ${LAST_DAY}</span></h1>
          <div class="muted small">Planned for ${fmtDate(planned)}${n === cur && behind ? ` · <span class="pill warn">${behind} day${behind > 1 ? "s" : ""} behind (shift, don't skip)</span>` : ""}
          ${st.completed[n] ? ` · <span class="pill good">finished ${fmtDate(st.completed[n])}</span>` : ""}</div>
        </div>
        <div class="row small">
          ${n > 1 ? `<a href="#/day/${n - 1}">← Day ${n - 1}</a>` : ""}
          ${n !== cur ? `<a href="#/">Today</a>` : ""}
          ${n < LAST_DAY ? `<a href="#/day/${n + 1}">Day ${n + 1} →</a>` : ""}
        </div>
      </div>
      <div class="row small muted" style="margin:.5rem 0"><span>🔥 Streak ${strk}</span><span>✅ ${done} day${done === 1 ? "" : "s"} done</span>
        <div class="bar" style="flex:1;min-width:120px"><span style="width:${(done / LAST_DAY) * 100}%"></span></div></div>`;
  }

  function slotCard(slot, n) {
    const done = slotDone(slot, n);
    const tr = D.tracks[slot.track] || { name: "" };
    let title, body = "", action;
    if (slot.kind === "topic") {
      const t = topic(slot.id);
      const steps = S.stepsFor(slot.part, slot.of);
      const nDone = steps.filter((s) => stepDone(slot.id, s, slot.part)).length;
      title = `${slot.label ? slot.label + ": " : ""}${slot.id} ${esc(t.name)}`;
      body = `<div class="muted small">${slot.of > 1 ? `Part ${slot.part} of ${slot.of} · ` : ""}${steps.map((s) => STEP_NAMES[s].slice(4)).join(" → ")}</div>
              <div class="small">${nDone}/${steps.length} steps</div>`;
      action = `<a class="btn ${done ? "" : "primary"}" href="#/study/${n}/${slot.key.split(":")[1]}">${done ? "Open" : nDone ? "Continue" : "Start"}</a>`;
    } else if (slot.kind === "catchup") {
      title = "Catch-up: deepen a weak topic";
      body = `<div class="muted small">This track is finished. Pick a weak topic from <a href="#/topics">Topics</a> and redo its post-test.</div>`;
      action = tickBtn(slot, done);
    } else if (slot.kind === "quiz") {
      title = "Recall quiz on the week's topics";
      body = `<div class="muted small">Mixed questions from the last 7 days plus anything due.</div>`;
      action = `<a class="btn ${done ? "" : "primary"}" href="#/quiz/${n}">${done ? "Again" : "Start"}</a>`;
    } else if (slot.kind === "mock") {
      title = "Mixed mock interview";
      body = `<div class="muted small">3 senior/staff questions, one per track, from topics you've finished. 5 minutes each.</div>`;
      action = `<a class="btn ${done ? "" : "primary"}" href="#/mock/${n}">${done ? "Again" : "Start"}</a>`;
    } else if (slot.kind === "retro") {
      title = "Retro";
      body = `<label class="small" for="retro">What worked this week? What didn't? One change for next week.</label>
              <textarea id="retro" data-bind="retro" data-n="${n}" style="min-height:4rem">${esc(st.retro[n] || "")}</textarea>`;
      action = "";
    } else {
      title = esc(slot.text);
      action = tickBtn(slot, done);
    }
    return `<div class="card slot track ${slot.track}">
      <div class="row spread"><span class="pill">${esc(tr.name || "")}${tr.minutes && slot.kind === "topic" ? ` · ${tr.minutes} min` : ""}</span>${done ? '<span class="done-mark">Done ✓</span>' : ""}</div>
      <h3>${title}</h3>${body}<div class="row" style="margin-top:.5rem">${action}</div></div>`;
  }
  const tickBtn = (slot, done) => `<button data-act="tick" data-key="${slot.key}">${done ? "Undo" : "Mark done"}</button>`;

  views.day = (nArg) => {
    if (!st.startDate) return views.start();
    const cur = S.currentDayN(D.days, st.completed);
    const n = nArg || cur;
    if (n > LAST_DAY) {
      return `<h1>All ${LAST_DAY} days done 🎉</h1><p>Time for the build phase: pick a project from PROJECT-IDEAS and keep
        doing <a href="#/review">revision</a> every day.</p>`;
    }
    const day = dayByN(n);
    const slots = slotsOf(day);
    const due = S.dueCards(st.cards, today(), 999).length;
    const allDone = slots.every((s) => slotDone(s, n));
    const kind = day.kind === "review" ? "🔁 Review day" : day.kind === "final" ? "🧭 Project design" : "";
    return `${dayHeader(day, n, cur)}
      ${kind ? `<p><b>${kind}</b></p>` : ""}
      <div class="card"><div class="row spread"><div><b>10 min · Revision</b>
        <div class="muted small">${due ? `${due} question${due > 1 ? "s" : ""} due (you'll get the weakest 15)` : Object.keys(st.cards).length ? "Nothing due today." : "Nothing due yet. It starts the day after your first post-test."}</div></div>
        ${due ? `<a class="btn primary" href="#/review">Start revision</a>` : ""}</div></div>
      ${slots.map((s) => slotCard(s, n)).join("")}
      <div class="card">
        ${st.completed[n]
          ? `<button data-act="unfinish" data-n="${n}">Re-open day ${n}</button>`
          : `<button class="primary" data-act="finish" data-n="${n}">${allDone ? `Finish day ${n}` : `Finish day ${n} anyway`}</button>
             ${allDone ? "" : `<span class="muted small"> Not everything is done. Finishing moves you to the next day; you can still come back.</span>`}`}
      </div>`;
  };

  // ---------------------------------------------------------------- study flow for one topic slot
  views.study = (n, idx) => {
    const day = dayByN(n);
    const slot = day && slotsOf(day)[idx];
    if (!slot || slot.kind !== "topic") return `<p>Nothing to study here. <a href="#/">Back</a></p>`;
    const t = topic(slot.id);
    const steps = S.stepsFor(slot.part, slot.of);
    if (!ui.step || !steps.includes(ui.step)) ui.step = steps.find((s) => !stepDone(slot.id, s, slot.part)) || steps[steps.length - 1];
    const step = ui.step;
    const head = `
      <p class="small"><a href="#/day/${n}">← Day ${n}</a></p>
      <h1>${slot.id} ${esc(t.name)}</h1>
      <div class="muted small">${esc(D.tracks[slot.track].name)}${slot.of > 1 ? ` · part ${slot.part} of ${slot.of}` : ""}${t.readMin ? ` · ~${t.readMin} min read` : ""} ·
        <a href="${esc(outside("../" + t.file))}" target="_blank" rel="noopener">open the .md file</a></div>
      <div class="stepper">${steps.map((s) => `<button data-act="step" data-step="${s}" class="${s === step ? "on" : ""} ${stepDone(slot.id, s, slot.part) ? "ok" : ""}">${STEP_NAMES[s]}</button>`).join("")}</div>
      <div class="row spread"><b>${STEP_NAMES[step]}</b><span class="timer" id="timer"></span></div>`;
    ui.after = () => startTimer(stepMinutes(step, slot), `${location.hash}|${step}`);
    return head + stepBody(step, slot, t);
  };

  function stepBody(step, slot, t) {
    const rec = T(slot.id);
    const qs = t.questions;
    if (step === "pretest") {
      const pre = rec.pretest || { answers: {} };
      const i = Math.min(ui.qi || 0, qs.length - 1);
      if (pre.done && ui.qi == null) {
        return `<div class="card"><p>Pre-test done: you guessed ${Object.values(pre.answers).filter((a) => a.trim()).length} of ${qs.length}.
          Now explain what you think the topic is, before reading.</p>
          <button class="primary" data-act="step" data-step="explain1">Next: explain first</button>
          <button data-act="redoPre">Look at my guesses</button></div>`;
      }
      return `<div class="callout-hint">Guess before you read. Wrong guesses are fine: trying first makes the real answer stick
          better when you read it. A word or two is enough; "no idea" is a valid answer.</div>
        <div class="card"><div class="muted small">Question ${i + 1} of ${qs.length}</div>
          <p class="q">${qs[i].q}</p>
          <textarea id="ans" data-bind="pre" data-q="${qs[i].id}" style="min-height:4rem" placeholder="Your guess">${esc(pre.answers[qs[i].id] || "")}</textarea>
          <div class="row" style="margin-top:.5rem">
            ${i > 0 ? `<button data-act="qi" data-d="-1">← Back</button>` : ""}
            ${i < qs.length - 1 ? `<button class="primary" data-act="qi" data-d="1">Next →</button>`
              : `<button class="primary" data-act="finishPre">Finish pre-test</button>`}
          </div></div>`;
    }
    if (step === "explain1" || step === "explain2") {
      const first = step === "explain1";
      const val = rec[step] ? rec[step].text : "";
      const prompt = first
        ? `Before reading: say out loud, for 1–2 minutes, what you think <b>${esc(t.name)}</b> is and why it exists. Then jot the gist below. Knowing almost nothing is fine.`
        : `Close the lesson. Explain <b>${esc(t.name)}</b> to a fresher in your own words, out loud, for 2–3 minutes: what it is, how it works, when it breaks, one real example. Then write the gist.`;
      return `<div class="callout-hint">${prompt}</div>
        <div class="card"><textarea data-bind="explain" data-step="${step}" placeholder="Your explanation">${esc(val)}</textarea>
          <div class="row" style="margin-top:.5rem"><button class="primary" data-act="finishExplain" data-step="${step}">Done</button></div></div>
        ${!first && rec.explain1 && rec.explain1.text ? `<div class="card"><b>Before reading you wrote:</b><p class="muted">${esc(rec.explain1.text)}</p>
          <p class="small">Compare: what can you explain now that you couldn't before?</p></div>` : ""}`;
    }
    if (step === "read") {
      const secs = S.sectionsForPart(slot.part, slot.of);
      ui.after2 = () => fillLesson(slot.id, secs, slot.part === 1);
      return `<div class="callout-hint">Read sections ${secs[0]}–${secs[secs.length - 1]}. Do the small task in §9 if it's in today's part.</div>
        <div class="card" id="lesson-box"><p class="muted">Loading the lesson…</p></div>
        <div class="row"><button class="primary" data-act="finishRead">I've read it</button></div>`;
    }
    // posttest
    const post = rec.posttest || { answers: {}, scores: {} };
    if (post.done && ui.qi == null) {
      const avg = post.avg;
      const weak = qs.filter((q) => (post.scores[q.id] || 0) < 2);
      return `<div class="card"><h2>Post-test: ${avg.toFixed(1)} / 3</h2>
        <p>${weak.length ? `${weak.length} weak question${weak.length > 1 ? "s" : ""} (score below 2). They come back tomorrow in revision.` : "Strong. Revision starts tomorrow and the gaps grow from there."}</p>
        ${weak.map((q) => `<p class="small">• ${q.q}</p>`).join("")}
        <div class="row"><a class="btn primary" href="#/day/${slot.key.split(":")[0]}">Back to the day</a>
          <button data-act="redoPost">Take it again</button></div></div>`;
    }
    const i = Math.min(ui.qi || 0, qs.length - 1);
    const q = qs[i];
    const guess = rec.pretest && rec.pretest.answers[q.id];
    return `<div class="callout-hint">Answer from memory first, then compare with the model answer and score yourself honestly.</div>
      <div class="card"><div class="muted small">Question ${i + 1} of ${qs.length}${q.level ? ` · ${q.level}` : ""}</div>
        <p class="q">${q.q}</p>
        <textarea data-bind="post" data-q="${q.id}" style="min-height:4rem" placeholder="Your answer">${esc(post.answers[q.id] || "")}</textarea>
        ${ui.reveal ? `<div class="answer">${q.a}</div>
          ${guess ? `<p class="small muted">Your pre-test guess: ${esc(guess)}</p>` : ""}
          ${scoreButtons("scorePost", q.id)}`
          : `<div class="row" style="margin-top:.5rem">${i > 0 ? `<button data-act="qi" data-d="-1">← Back</button>` : ""}
             <button class="primary" data-act="reveal">Show model answer</button></div>`}
      </div>`;
  }

  const scoreButtons = (act, id) => `<div class="scores">
    ${[["0", "Blank or wrong"], ["1", "Vague, missing key parts"], ["2", "Mostly right"], ["3", "Interview-ready"]]
      .map(([s, l]) => `<button data-act="${act}" data-id="${id}" data-s="${s}"><b>${s}</b><small>${l}</small></button>`).join("")}</div>`;

  // ---------------------------------------------------------------- revision / weekly quiz / mock
  function questionRunner({ title, hint, queueKey, onScore, onFinish, doneHTML }) {
    const queue = ui[queueKey];
    if (!queue.length) return `<h1>${title}</h1><div class="card"><p>Nothing to ask right now.</p><a class="btn" href="#/">Back to today</a></div>`;
    const i = ui.qi || 0;
    if (i >= queue.length) { if (!ui.finished) { ui.finished = true; onFinish && onFinish(); } return `<h1>${title}</h1>` + doneHTML(); }
    const q = QIDX[queue[i]];
    const t = topic(q.topicId);
    return `<h1>${title}</h1><div class="callout-hint">${hint}</div>
      <div class="card track ${t.track}"><div class="row spread"><span class="muted small">${i + 1} of ${queue.length} · ${t.id} ${esc(t.name)}${q.level ? ` · ${q.level}` : ""}</span><span class="timer" id="timer"></span></div>
        <p class="q">${q.q}</p>
        <textarea id="ans" style="min-height:4rem" placeholder="Answer from memory">${esc(ui.draft || "")}</textarea>
        ${ui.reveal ? `<div class="answer">${q.a}</div>${scoreButtons(onScore, q.id)}`
          : `<div class="row" style="margin-top:.5rem"><button class="primary" data-act="reveal">Show model answer</button></div>`}
      </div>`;
  }

  function reviewDone() {
    const ids = ui.queue || [];
    const scored = ui.scored || {};
    const vals = Object.values(scored);
    const tid = ids.length ? QIDX[ids[Math.floor(Math.random() * ids.length)]].topicId : null;
    ui.explainTopic = ui.explainTopic || tid;
    const t = ui.explainTopic && topic(ui.explainTopic);
    return `<div class="card"><h2>Done: ${vals.length} question${vals.length === 1 ? "" : "s"}${vals.length ? `, average ${(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)} / 3` : ""}</h2>
      ${t ? `<p><b>One more, in your own words:</b> explain <b>${t.id} ${esc(t.name)}</b> to a fresher in 3 sentences. Out loud is best.</p>
      <textarea data-bind="note" data-topic="${t.id}" style="min-height:4rem" placeholder="3 sentences"></textarea>` : ""}
      <div class="row" style="margin-top:.5rem"><a class="btn primary" href="#/">Back to today</a></div></div>`;
  }

  views.review = () => {
    if (!ui.queue) ui.queue = shuffle(S.dueCards(st.cards, today(), 15));
    ui.after = () => startTimer(1.5, `review|${ui.queue[ui.qi || 0]}|${today()}`);
    return questionRunner({ title: "Revision", queueKey: "queue", onScore: "scoreCard", doneHTML: reviewDone,
      hint: "Mixed topics on purpose: picking which idea applies is what interviews test. Answer, reveal, score." });
  };

  views.quiz = (n) => {
    if (!ui.queue) {
      const due = S.dueCards(st.cards, today(), 10);
      const from = S.addDays(today(), -7);
      const recent = Object.entries(st.topics).filter(([, r]) => r.posttest && r.posttest.date >= from).map(([id]) => id);
      const extra = recent.map((id) => shuffle(topic(id).questions.map((q) => q.id)).find((q) => !due.includes(q))).filter(Boolean);
      ui.queue = shuffle([...due, ...extra]).slice(0, 15);
    }
    ui.after = () => startTimer(1.5, `quiz|${ui.queue[ui.qi || 0]}|${today()}`);
    return questionRunner({ title: `Day ${n}: recall quiz`, queueKey: "queue", onScore: "scoreCard",
      hint: "This week's topics, mixed, plus anything due.", onFinish: () => { st.ticks[`${n}:0`] = true; save(); }, doneHTML: reviewDone });
  };

  views.mock = (n) => {
    if (!ui.queue) {
      const done = Object.keys(st.topics).filter((id) => st.topics[id].posttest && st.topics[id].posttest.done);
      ui.queue = "BSA".split("").map((tr) => {
        const pool = done.filter((id) => id[0] === tr).flatMap((id) => topic(id).questions.filter((q) => q.level === "senior" || q.level === "staff"));
        return pool.length ? shuffle(pool)[0].id : null;
      }).filter(Boolean);
    }
    ui.after = () => startTimer(5, `mock|${ui.queue[ui.qi || 0]}|${today()}`);
    return questionRunner({ title: `Day ${n}: mock interview`, queueKey: "queue", onScore: "scoreMock",
      hint: "Answer out loud as in a real interview: 5 minutes each. Clarify, structure, trade-offs, then summarise.",
      onFinish: () => { st.mock[n] = { done: true, scores: ui.scored || {} }; save(); },
      doneHTML: () => `<div class="card"><p>Mock done. Anything below 2 is already back in revision.</p><a class="btn primary" href="#/day/${n}">Back to day ${n}</a></div>` });
  };

  // ---------------------------------------------------------------- browse
  views.lesson = (id) => {
    const t = topic(id);
    if (!t) return `<p>No lesson ${esc(id)}. <a href="#/topics">All topics</a></p>`;
    ui.after2 = () => fillLesson(id, null, true);
    const track = D.tracks[id[0]].name;
    return `<header class="hero"><div>
        <a class="back" href="javascript:history.back()">← Back</a>
        <div class="tag">${esc(track)} &nbsp;/&nbsp; lesson ${t.id}${t.readMin ? ` &nbsp;•&nbsp; ~${t.readMin} min with practice` : ""}</div>
        <h1>${esc(t.name)}</h1><p id="hero-sub"></p><div id="hero-meta" class="meta"></div>
        <div class="jumps"><button data-jump="ls-01">Start the lesson ↓</button><button data-jump="task">Do the task ↓</button><button data-jump="stick">Make it stick ↓</button></div>
      </div></header>
      <div class="wrap"><nav id="lesson-nav"></nav><div id="lesson-box"><p class="muted">Loading…</p></div></div>`;
  };

  function topicStatus(id) {
    const r = st.topics[id];
    if (!r) return '<span class="pill">not started</span>';
    if (r.posttest && r.posttest.done) {
      const a = r.posttest.avg;
      return `<span class="pill ${a >= 2.5 ? "good" : a >= 2 ? "" : "bad"}">done · ${a.toFixed(1)}/3</span>`;
    }
    return '<span class="pill warn">in progress</span>';
  }

  views.topics = () => {
    const weak = Object.entries(st.topics).filter(([, r]) => r.posttest && r.posttest.done && r.posttest.avg < 2).map(([id]) => id);
    const rows = (pre) => Object.values(D.topics).filter((t) => t.track === pre)
      .map((t) => `<tr><td><a href="#/lesson/${t.id}">${t.id}</a></td><td>${esc(t.name)}</td><td>${topicStatus(t.id)}</td></tr>`).join("");
    return `<h1>Topics</h1>
      ${weak.length ? `<div class="card"><b>Weak topics (post-test below 2):</b> ${weak.map((id) => `<a href="#/lesson/${id}">${id}</a>`).join(" · ")}</div>` : ""}
      ${["B", "S", "A", "H"].map((p) => `<h2>${D.tracks[p].name}</h2><table class="topic-list">${rows(p)}</table>`).join("")}`;
  };

  views.settings = () => {
    const cur = S.currentDayN(D.days, st.completed);
    const cards = Object.keys(st.cards).length;
    return `<h1>Settings</h1>
      <div class="card"><label for="f-start">Start date</label><input type="date" id="f-start" value="${esc(st.startDate || D.defaultStart)}">
        <label for="f-time">Daily study time</label><input type="time" id="f-time" value="${esc(st.studyTime)}">
        <div class="row" style="margin-top:.6rem"><button class="primary" data-act="saveStart">Save</button></div></div>
      <div class="card"><h2 style="margin-top:0">Reminders</h2>
        <p class="small">A web page can't remind you while it's closed, so this gives your phone or laptop calendar one event per study day,
          titled with that day's topics, with a 10-minute alert. Import the file into Google Calendar or Outlook.</p>
        <div class="row"><button data-act="ics" data-from="1">Calendar: full plan from the start date</button>
          ${cur > 1 && cur <= LAST_DAY ? `<button data-act="ics" data-from="${cur}">Calendar: re-plan from today (day ${cur})</button>` : ""}</div>
        <p class="muted small">Re-planning? Delete the old events first; some calendars add duplicates instead of updating.</p></div>
      <div class="card"><h2 style="margin-top:0">Backup</h2>
        <p class="small">${Object.keys(st.completed).length} days finished · ${Object.keys(st.topics).length} topics touched · ${cards} revision cards.
          Progress lives in this browser only. Export a backup weekly (you can commit it to your notes repo).</p>
        <div class="row"><button data-act="export">Export backup</button>
          <label class="btn" style="margin:0;font-weight:400">Import backup<input type="file" accept="application/json" data-act-change="import" hidden></label>
          <button data-act="reset">${ui.confirmReset ? "Click again to erase everything" : "Reset all progress"}</button></div></div>`;
  };

  // ---------------------------------------------------------------- actions
  const actions = {
    saveStart() {
      const start = document.getElementById("f-start").value;
      const time = document.getElementById("f-time").value || "20:00";
      if (!start) return toast("Pick a start date");
      st.startDate = start; st.studyTime = time; save();
      toast("Saved"); location.hash = "#/";
    },
    step(el) { ui.step = el.dataset.step; ui.qi = null; ui.reveal = false; render(); },
    qi(el) { ui.qi = Math.max(0, (ui.qi || 0) + Number(el.dataset.d)); ui.reveal = false; render(); },
    redoPre() { ui.qi = 0; render(); },
    finishPre() { const r = T(cur().slot.id); r.pretest = Object.assign(r.pretest || { answers: {} }, { done: true, date: today() }); save(); ui.qi = null; ui.step = "explain1"; render(); },
    finishExplain(el) {
      const r = T(cur().slot.id); const step = el.dataset.step;
      r[step] = Object.assign(r[step] || { text: "" }, { done: true, date: today() }); save();
      const steps = S.stepsFor(cur().slot.part, cur().slot.of);
      ui.step = steps[steps.indexOf(step) + 1] || step; ui.qi = null; render();
    },
    finishRead() {
      const { slot } = cur(); T(slot.id).read[slot.part] = today(); save();
      const steps = S.stepsFor(slot.part, slot.of);
      const next = steps[steps.indexOf("read") + 1];
      if (next) { ui.step = next; ui.qi = null; render(); } else { toast("Part done. See you tomorrow for the rest."); location.hash = `#/day/${cur().n}`; }
    },
    reveal() { const a = document.getElementById("ans"); if (a) ui.draft = a.value; ui.reveal = true; render(); },
    scorePost(el) {
      const { slot } = cur(); const r = T(slot.id);
      r.posttest = r.posttest || { answers: {}, scores: {} };
      r.posttest.scores[el.dataset.id] = Number(el.dataset.s);
      const qs = topic(slot.id).questions;
      const i = ui.qi || 0;
      if (i < qs.length - 1) { ui.qi = i + 1; ui.reveal = false; save(); return render(); }
      const vals = qs.map((q) => r.posttest.scores[q.id] || 0);
      Object.assign(r.posttest, { done: true, date: today(), avg: vals.reduce((a, b) => a + b, 0) / vals.length });
      for (const q of qs) {                                   // every question enters spaced revision tomorrow
        const card = S.newCard(today());
        card.scores = [{ date: today(), score: r.posttest.scores[q.id] || 0 }];
        st.cards[q.id] = card;
      }
      save(); ui.qi = null; ui.reveal = false; render();
    },
    redoPost() { const r = T(cur().slot.id); r.posttest = { answers: {}, scores: {} }; save(); ui.qi = 0; ui.reveal = false; render(); },
    scoreCard(el) {
      const id = el.dataset.id; const s = Number(el.dataset.s);
      st.cards[id] = S.reviewCard(st.cards[id] || S.newCard(today()), s, today());
      ui.scored = Object.assign(ui.scored || {}, { [id]: s });
      save(); ui.qi = (ui.qi || 0) + 1; ui.reveal = false; ui.draft = ""; render();
    },
    scoreMock(el) {
      const id = el.dataset.id; const s = Number(el.dataset.s);
      if (s < 2) st.cards[id] = S.reviewCard(st.cards[id] || S.newCard(today()), s, today());
      ui.scored = Object.assign(ui.scored || {}, { [id]: s });
      save(); ui.qi = (ui.qi || 0) + 1; ui.reveal = false; ui.draft = ""; render();
    },
    tick(el) { const k = el.dataset.key; if (st.ticks[k]) delete st.ticks[k]; else st.ticks[k] = today(); save(); render(); },
    finish(el) { const n = Number(el.dataset.n); st.completed[n] = today(); save(); toast(`Day ${n} finished`); location.hash = "#/"; render(); },
    unfinish(el) { delete st.completed[Number(el.dataset.n)]; save(); render(); },
    ics(el) {
      const from = Number(el.dataset.from);
      const start = from === 1 ? st.startDate : today();
      download(from === 1 ? "staff-path-calendar.ics" : `staff-path-from-day-${from}.ics`,
        S.buildIcs({ days: D.days, topics: D.topics, start, time: st.studyTime, fromDay: from }), "text/calendar");
    },
    export() { download(`staff-path-backup-${today()}.json`, JSON.stringify(st, null, 2), "application/json"); },
    reset() {
      if (!ui.confirmReset) { ui.confirmReset = true; return render(); }
      localStorage.removeItem(KEY); st = blank(); ui = {}; location.hash = "#/";
    },
  };

  const binds = {
    pre(el) { const r = T(cur().slot.id); r.pretest = r.pretest || { answers: {} }; r.pretest.answers[el.dataset.q] = el.value; },
    post(el) { const r = T(cur().slot.id); r.posttest = r.posttest || { answers: {}, scores: {} }; r.posttest.answers[el.dataset.q] = el.value; },
    explain(el) { const r = T(cur().slot.id); r[el.dataset.step] = Object.assign(r[el.dataset.step] || {}, { text: el.value }); },
    retro(el) { st.retro[el.dataset.n] = el.value; },
    note(el) { const last = st.notes[st.notes.length - 1];
      if (last && last.date === today() && last.topic === el.dataset.topic) last.text = el.value;
      else st.notes.push({ date: today(), topic: el.dataset.topic, text: el.value }); },
  };

  function cur() {
    const [, , n, idx] = location.hash.split("/");
    return { n: Number(n), slot: slotsOf(dayByN(Number(n)))[Number(idx)] };
  }

  $app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); }
  });
  $app.addEventListener("input", (e) => {
    const el = e.target.closest("[data-bind]");
    if (el && binds[el.dataset.bind]) { binds[el.dataset.bind](el); save(); }
  });
  $app.addEventListener("change", (e) => {
    const el = e.target.closest("[data-act-change='import']");
    if (!el || !el.files[0]) return;
    el.files[0].text().then((txt) => {
      const data = JSON.parse(txt);
      if (!data || data.v !== 1) throw new Error("not a backup file");
      st = Object.assign(blank(), data); save(); toast("Backup imported"); render();
    }).catch((err) => toast(`Import failed: ${err.message}`));
  });

  // ---------------------------------------------------------------- router
  let lastRoute = null;
  function render() {
    const parts = (location.hash || "#/").slice(2).split("/");
    const route = location.hash;
    if (route !== lastRoute) { ui = {}; lastRoute = route; }
    let html;
    switch (parts[0]) {
      case "": html = views.day(); break;
      case "day": html = views.day(Number(parts[1])); break;
      case "study": html = views.study(Number(parts[1]), Number(parts[2])); break;
      case "review": html = views.review(); break;
      case "quiz": html = views.quiz(Number(parts[1])); break;
      case "mock": html = views.mock(Number(parts[1])); break;
      case "lesson": html = views.lesson(parts[1]); break;
      case "topics": html = views.topics(); break;
      case "settings": html = views.settings(); break;
      case "start": html = views.start(); break;
      default: html = views.day();
    }
    if (!st.startDate && !["settings", "start", "lesson", "topics"].includes(parts[0])) html = views.start();
    const after = ui.after, after2 = ui.after2;
    ui.after = ui.after2 = null;
    document.body.classList.toggle("lesson-page", parts[0] === "lesson" && !!topic(parts[1]));
    $app.innerHTML = html;
    document.querySelectorAll(".top nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === `#/${parts[0] === "day" ? "" : parts[0]}`));
    if (after) after();
    if (after2) after2();
    if (parts[0] !== "lesson") window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", render);
  render();
})();
