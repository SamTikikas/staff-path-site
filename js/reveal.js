// Think-first behaviour for lesson pages. Used by the app and inlined by tools/export_lesson.py.
window.LessonUI = {
  // Diagram colours, shared by the app and the exported single-file lesson.
  diagramConfig: {
    startOnLoad: false, theme: "base", securityLevel: "strict",
    sequence: { mirrorActors: false, wrap: true },
    themeVariables: {
      primaryColor: "#e6f4ed", primaryBorderColor: "#006b5c", primaryTextColor: "#162e30", lineColor: "#516666",
      secondaryColor: "#fff5e4", tertiaryColor: "#fbfaf5", noteBkgColor: "#fff5e4", noteBorderColor: "#c47d27",
      fontFamily: "system-ui, sans-serif",
    },
  },
  // Tap a diagram to see it at full size (it scrolls sideways); tap again to fit the page.
  zoom(root) {
    root.addEventListener("click", (e) => {
      const box = e.target.closest(".diagram");
      const svg = box && box.querySelector("svg");
      if (!svg) return;
      // Only width changes: the style attribute also carries the diagram's colours.
      if (box.classList.toggle("zoom")) {
        box.dataset.fit = svg.style.maxWidth;
        svg.style.width = `${Math.round(svg.viewBox.baseVal.width * 1.15)}px`;
        svg.style.maxWidth = "none";
      } else {
        svg.style.width = "";
        svg.style.maxWidth = box.dataset.fit;
      }
    });
  },
  // "Is this topic finished?" under the last section. saved is a list of ticked positions.
  checklist(section, behavioral, saved, onChange) {
    if (!section) return;
    const items = behavioral
      ? ["I can say why interviewers ask this", "I have a real story of my own for it", "I can tell it in about 2 minutes, saying “I”, with a number", "I can answer the follow-up questions"]
      : ["I can explain it to someone who has never programmed", "I can give its precise technical definition", "I can say why it exists",
        "I can draw how it works inside", "I can build a basic version on my own", "I can make it fail and explain why",
        "I can compare other solutions and their trade-offs", "I can apply it to a problem I haven't seen"];
    const box = document.createElement("div");
    box.className = "finished";
    box.innerHTML = "<h3>Is this topic finished?</h3>" + items.map((text, i) =>
      `<label><input type="checkbox" data-i="${i}"${saved.includes(i) ? " checked" : ""}> <span>${text}</span></label>`).join("");
    box.addEventListener("change", () => onChange([...box.querySelectorAll("input:checked")].map((c) => Number(c.dataset.i))));
    section.appendChild(box);
  },
  // The "What if…?" steps open one click at a time; the answer after them stays hidden until the last one.
  stepReveal(root) {
    const lead = [...root.querySelectorAll("p")].find((p) => /^Now you invent the fix/.test(p.textContent));
    const list = lead && lead.nextElementSibling;
    if (!list || !/^(UL|OL)$/.test(list.tagName)) return;
    const steps = [...list.children];
    const rest = [];
    for (let el = list.nextElementSibling; el; el = el.nextElementSibling) rest.push(el);
    steps.concat(rest).forEach((el) => (el.hidden = true));
    const hint = document.createElement("p");
    hint.className = "think";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "reveal";
    let shown = 0;
    const label = () => {
      hint.textContent = shown ? "What would you try next? Say it, then check." : "Say your own fix out loud first. Then open one step.";
      btn.textContent = shown < steps.length ? `Show step ${shown + 1} of ${steps.length}` : "Show what you invented";
    };
    btn.onclick = () => {
      if (shown < steps.length) { steps[shown++].hidden = false; label(); return; }
      rest.forEach((el) => (el.hidden = false));
      hint.remove();
      btn.remove();
    };
    label();
    list.after(hint, btn);
  },
  // Sections marked "deep" wait behind a "Go deeper" button, so a beginner first sees only the basics.
  basics(root, onOpen) {
    const first = root.querySelector("section.deep");
    if (!first) return;
    root.classList.add("basics");
    const gate = document.createElement("div");
    gate.className = "gate";
    gate.innerHTML = '<p>That is the whole idea. Say it once in your own words, without looking. Then go deeper.</p>' +
      '<button type="button" class="reveal">Go deeper ↓</button>';
    gate.querySelector("button").onclick = () => {
      root.classList.remove("basics");
      gate.remove();
      onOpen();
    };
    first.before(gate);
  },
};
