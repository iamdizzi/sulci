// Sulci website demos. No dependencies, no network, no storage.
(() => {
  "use strict";
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // ---------- Ink pad: strokes, tools and shape snapping ----------
  const TOOLS = {
    pen: { width: 3.2, alpha: 1, color: () => cssVar("--text") },
    pencil: { width: 2.2, alpha: 0.72, color: () => cssVar("--text-2") },
    highlighter: { width: 18, alpha: 0.38, color: () => "#F2C200", blend: "multiply" },
    eraser: { width: 26, alpha: 1, color: () => "#000", blend: "destination-out" },
  };
  const HOLD_MS = 480;

  class InkPad {
    constructor(canvas, { onFirstStroke, onSnap } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.strokes = [];
      this.tool = "pen";
      this.current = null;
      this.onFirstStroke = onFirstStroke;
      this.onSnap = onSnap;
      new ResizeObserver(() => this.resize()).observe(canvas);
      canvas.addEventListener("pointerdown", (e) => this.down(e));
      canvas.addEventListener("pointermove", (e) => this.move(e));
      canvas.addEventListener("click", () => this.setWriting(true));
      document.addEventListener("pointerdown", (e) => { if (!canvas.closest(".card-app, .tablet").contains(e.target)) this.setWriting(false); });
      ["pointerup", "pointercancel", "pointerleave"].forEach((t) => canvas.addEventListener(t, () => this.up()));
    }
    resize() {
      const r = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.redraw();
    }
    point(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    // With a finger, the page scrolls until the pad is tapped; then it writes
    // until you touch somewhere else. A mouse or Apple Pencil writes at once.
    setWriting(on) { this.canvas.classList.toggle("is-writing", on); }
    down(e) {
      if (e.button !== undefined && e.button > 0) return;
      if (e.pointerType === "touch" && !this.canvas.classList.contains("is-writing")) return;
      this.setWriting(true);
      e.preventDefault();
      if (this.canvas.tabIndex >= 0) this.canvas.focus({ preventScroll: true });
      this.canvas.setPointerCapture?.(e.pointerId);
      if (!this.strokes.length && this.onFirstStroke) this.onFirstStroke();
      this.current = { tool: this.tool, points: [this.point(e)] };
      this.strokes.push(this.current);
      this.armHold();
    }
    move(e) {
      if (!this.current || this.current.shape) return;
      const p = this.point(e);
      const last = this.current.points[this.current.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) return;
      this.current.points.push(p);
      if (Math.hypot(p.x - last.x, p.y - last.y) > 2.5) this.armHold();
      this.redraw();
    }
    up() {
      clearTimeout(this.holdTimer);
      this.current = null;
    }
    armHold() {
      clearTimeout(this.holdTimer);
      this.holdTimer = setTimeout(() => this.trySnap(), HOLD_MS);
    }
    trySnap() {
      const s = this.current;
      if (!s || s.shape || s.tool === "eraser" || s.points.length < 6) return;
      const shape = fitShape(s.points);
      if (!shape) return;
      s.shape = shape;
      this.redraw();
      this.onSnap?.(shape.type);
    }
    undo() { this.strokes.pop(); this.redraw(); }
    clear() { this.strokes = []; this.redraw(); }
    setTool(tool) { this.tool = tool; }
    redraw() {
      const { ctx, canvas } = this;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
      for (const s of this.strokes) this.paint(s);
    }
    paint(s) {
      const t = TOOLS[s.tool];
      const { ctx } = this;
      ctx.save();
      ctx.globalCompositeOperation = t.blend || "source-over";
      ctx.globalAlpha = t.alpha;
      ctx.strokeStyle = t.color();
      ctx.lineWidth = t.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (s.shape) traceShape(ctx, s.shape);
      else tracePath(ctx, s.points);
      ctx.stroke();
      ctx.restore();
    }
  }

  function tracePath(ctx, pts) {
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) { ctx.lineTo(pts[0].x + 0.1, pts[0].y); return; }
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const end = pts[pts.length - 1];
    ctx.lineTo(end.x, end.y);
  }

  function traceShape(ctx, sh) {
    if (sh.type === "line") { ctx.moveTo(sh.x1, sh.y1); ctx.lineTo(sh.x2, sh.y2); }
    else if (sh.type === "rectangle") { ctx.rect(sh.cx - sh.a, sh.cy - sh.b, sh.a * 2, sh.b * 2); }
    else { ctx.ellipse(sh.cx, sh.cy, sh.a, sh.b, 0, 0, Math.PI * 2); }
  }

  // Line if the stroke is nearly straight; for a closed stroke, the better of
  // an ellipse or rectangle fitted to its bounds. Nothing if neither fits.
  function fitShape(pts) {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const first = pts[0], last = pts[pts.length - 1];
    const chord = Math.hypot(last.x - first.x, last.y - first.y);
    if (len > 30 && chord / len > 0.92) return { type: "line", x1: first.x, y1: first.y, x2: last.x, y2: last.y };
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const a = (maxX - minX) / 2, b = (maxY - minY) / 2;
    if (a < 12 || b < 12 || chord > 0.3 * Math.max(a, b) * 2) return null;
    const cx = minX + a, cy = minY + b;
    let eErr = 0, rErr = 0;
    for (const p of pts) {
      const dx = (p.x - cx) / a, dy = (p.y - cy) / b;
      eErr += Math.abs(Math.hypot(dx, dy) - 1);
      rErr += Math.abs(Math.max(Math.abs(dx), Math.abs(dy)) - 1);
    }
    eErr /= pts.length; rErr /= pts.length;
    if (Math.min(eErr, rErr) > 0.2) return null;
    return { type: rErr < eErr ? "rectangle" : "ellipse", cx, cy, a, b };
  }

  const steady = (fn) => (reduceMotion.matches ? fn() : requestAnimationFrame(fn));

  // ---------- Hero: a three-card review ----------
  const HERO_CARDS = [
    { prompt: "Write “mountain” in Japanese", answer: '<span lang="ja">山</span>', note: "やま, yama", when: ["1m", "6m", "10m", "4d"], counts: [1, 1, 1] },
    { prompt: 'Simplify: <span class="math">x</span>³ · <span class="math">x</span>⁴', answer: '<span class="math">x</span>⁷', note: "Add the exponents: 3 + 4 = 7.", when: ["1m", "8m", "1d", "3d"], counts: [0, 1, 1] },
    { prompt: "Normal resting heart rate for an adult?", answer: "60 to 100", note: "beats per minute", when: ["10m", "1d", "3d", "8d"], counts: [0, 0, 1] },
  ];
  const RATE_NAMES = ["Again", "Hard", "Good", "Easy"];
  const LONG = { m: "minute", d: "day" };
  const spell = (w) => { const n = parseInt(w, 10); const u = LONG[w.slice(-1)]; return `${n} ${u}${n === 1 ? "" : "s"}`; };

  function hero() {
    const root = $("#hero-demo");
    if (!root) return;
    const el = {
      prompt: $("#hero-prompt"), answer: $("#hero-answer"), main: $("#hero-answer-main"), note: $("#hero-answer-note"),
      hint: $("#hero-hint"), show: $("#hero-show"), ratings: $("#hero-ratings"), done: $("#hero-done"),
      counts: $("#hero-counts"), counter: $("#hero-counter"), progress: $("#hero-progress"),
      live: $("#hero-live"), toast: $("#hero-toast"), canvas: $("#hero-canvas"),
    };
    const steps = $$(".steps .step");
    let index = 0, revealed = false, busy = false, first = true, toastTimer;

    const toast = (text) => {
      el.toast.textContent = text;
      el.toast.classList.add("is-shown");
      el.live.textContent = text;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.toast.classList.remove("is-shown"), 1600);
    };
    const setStep = (name) => {
      let passed = true;
      for (const s of steps) {
        const current = s.dataset.step === name;
        if (current) passed = false;
        s.classList.toggle("is-current", current);
        s.classList.toggle("is-done", passed && !current);
      }
    };
    const pad = new InkPad(el.canvas, {
      onFirstStroke: () => el.hint.classList.add("is-gone"),
      onSnap: (type) => toast(`Snapped to ${type === "ellipse" ? "an ellipse" : `a ${type}`}`),
    });

    const load = () => {
      const card = HERO_CARDS[index];
      revealed = false;
      busy = false;
      $(".palette", root).hidden = false;
      el.counts.hidden = false;
      if (!first) el.live.textContent = `Card ${index + 1} of ${HERO_CARDS.length}.`;
      el.prompt.innerHTML = card.prompt;
      if (!first) el.live.textContent += ` ${el.prompt.textContent}`;
      first = false;
      el.main.innerHTML = card.answer;
      el.note.textContent = card.note;
      el.answer.hidden = true;
      el.ratings.hidden = true;
      el.done.hidden = true;
      el.show.hidden = false;
      el.counts.innerHTML = `<span class="c-new">${card.counts[0]} New</span><span class="c-learn">${card.counts[1]} Learning</span><span class="c-review">${card.counts[2]} Review</span>`;
      el.counter.textContent = `${index + 1} / ${HERO_CARDS.length}`;
      el.progress.style.width = `${(index / HERO_CARDS.length) * 100}%`;
      $$(".rate-when", el.ratings).forEach((w, i) => { w.textContent = card.when[i]; });
      $$(".rate", el.ratings).forEach((b, i) => b.setAttribute("aria-label", `${RATE_NAMES[i]}, next in ${spell(card.when[i])}`));
      pad.clear();
      el.hint.classList.remove("is-gone");
      setStep("write");
    };
    const reveal = () => {
      if (busy || revealed || !el.done.hidden) return;
      revealed = true;
      el.answer.hidden = false;
      el.show.hidden = true;
      el.ratings.hidden = false;
      el.hint.classList.add("is-gone");
      setStep("reveal");
      el.live.textContent = `Answer: ${el.main.textContent}. ${el.note.textContent} Rate it from 1 to 4.`;
      $(".rate[data-rate='2']", el.ratings).focus({ preventScroll: true });
      el.ratings.scrollIntoView({ block: "nearest", behavior: reduceMotion.matches ? "auto" : "smooth" });
    };
    const rate = (r) => {
      if (!revealed) return;
      revealed = false;
      busy = true;
      const when = HERO_CARDS[index].when[r];
      setStep("remember");
      toast(`${RATE_NAMES[r]}. See you in ${spell(when)}.`);
      el.ratings.hidden = true;
      setTimeout(() => {
        index += 1;
        if (index < HERO_CARDS.length) { load(); el.canvas.focus({ preventScroll: true }); }
        else {
          el.progress.style.width = "100%";
          el.answer.hidden = true;
          el.prompt.textContent = "";
          pad.clear();
          $(".palette", root).hidden = true;
          el.counts.hidden = true;
          el.done.hidden = false;
          $("#hero-again").focus({ preventScroll: true });
        }
      }, reduceMotion.matches ? 300 : 900);
    };

    el.show.addEventListener("click", reveal);
    $$(".rate", el.ratings).forEach((b) => b.addEventListener("click", () => rate(+b.dataset.rate)));
    $("#hero-again").addEventListener("click", () => { index = 0; load(); el.canvas.focus({ preventScroll: true }); });
    $("#hero-undo").addEventListener("click", () => pad.undo());
    $("#hero-clear").addEventListener("click", () => { pad.clear(); el.hint.classList.remove("is-gone"); });
    $$(".tool", root).forEach((b) => b.addEventListener("click", () => {
      $$(".tool", root).forEach((o) => { o.classList.toggle("is-active", o === b); o.setAttribute("aria-pressed", String(o === b)); });
      pad.setTool(b.dataset.tool);
    }));
    root.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " && e.target === el.canvas) { e.preventDefault(); reveal(); }
      else if (/^[1-4]$/.test(e.key) && revealed) { e.preventDefault(); rate(+e.key - 1); }
    });
    window.sulciRepaint = [...(window.sulciRepaint || []), () => pad.redraw()];
    load();
  }

  // ---------- Create from Source: approve or leave out three prepared drafts ----------
  function source() {
    const root = $("#source-demo");
    if (!root) return;
    const add = $("#source-add"), live = $("#source-live"), drafts = $$(".draft", root);
    const WORDS = { ready: "Ready to approve", approved: "Approved", excluded: "Excluded" };
    const cards = (n) => `${n} ${n === 1 ? "card" : "cards"}`;
    let added = false;
    const passage = (d) => $(`[data-from="${d.dataset.draft}"]`, root);
    const sync = () => {
      const n = drafts.filter((d) => d.dataset.state === "approved").length;
      add.disabled = !added && n === 0;
      add.textContent = added ? "Start over" : n ? `Add ${cards(n)}` : "Approve a card to add it";
    };
    const set = (d, state) => {
      d.dataset.state = state;
      $("[data-status]", d).textContent = WORDS[state];
      passage(d).dataset.state = state;
      $("[data-act='approve']", d).setAttribute("aria-pressed", String(state === "approved"));
      $("[data-act='exclude']", d).setAttribute("aria-pressed", String(state === "excluded"));
    };
    drafts.forEach((d) => {
      set(d, "ready");
      // Show which sentence a draft came from.
      const point = (on) => passage(d).classList.toggle("is-source", on);
      d.addEventListener("pointerenter", () => point(true));
      d.addEventListener("pointerleave", () => point(false));
      d.addEventListener("focusin", () => point(true));
      d.addEventListener("focusout", () => point(false));
      $$("button", d).forEach((b) => b.addEventListener("click", () => {
        const want = b.dataset.act === "approve" ? "approved" : "excluded";
        set(d, d.dataset.state === want ? "ready" : want);
        sync();
        const n = drafts.filter((x) => x.dataset.state === "approved").length;
        live.textContent = `${WORDS[d.dataset.state]}: ${$(".draft-front", d).textContent} ${n} of 3 approved.`;
      }));
    });
    add.addEventListener("click", () => {
      if (added) {
        added = false;
        drafts.forEach((d) => { d.hidden = false; set(d, "ready"); });
        live.textContent = "Three drafts to check.";
      } else {
        const n = drafts.filter((d) => d.dataset.state === "approved").length;
        added = true;
        drafts.forEach((d) => { d.hidden = d.dataset.state !== "approved"; $("[data-status]", d).textContent = "Added to Biology"; });
        live.textContent = `${cards(n)} added to Biology. The other drafts were not added.`;
      }
      root.classList.toggle("is-added", added);
      sync();
      $(".drafts", root).scrollIntoView({ block: "nearest", behavior: reduceMotion.matches ? "auto" : "smooth" });
      if (!added) $("[data-act='approve']", drafts[0]).focus({ preventScroll: true });
    });
    sync();
  }

  // ---------- Tape ----------
  function tape() {
    const root = $("#tape-demo");
    if (!root) return;
    const strips = $$(".tape", root);
    // A covered answer is hidden from screen readers too, so the peek works the same way for everyone.
    const sync = (b) => b.previousElementSibling.setAttribute("aria-hidden", String(b.getAttribute("aria-pressed") !== "true"));
    strips.forEach((b) => {
      sync(b);
      b.addEventListener("click", () => {
        b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
        sync(b);
      });
    });
    $("#tape-reset").addEventListener("click", () => strips.forEach((b) => { b.setAttribute("aria-pressed", "false"); sync(b); }));
  }

  // ---------- Mac + companion pad ----------
  const DESK_CARDS = [
    { prompt: "川", answer: "かわ, kawa: river" },
    { prompt: "火", answer: "ひ, hi: fire" },
    { prompt: "木", answer: "き, ki: tree" },
  ];
  function desk() {
    const root = $("#desk-demo");
    if (!root) return;
    const prompt = $("#desk-prompt"), answer = $("#desk-answer"), text = $("#desk-answer-text"), status = $("#desk-status");
    const show = $("#desk-show"), ratings = $("#desk-ratings"), hint = $("#desk-hint"), live = $("#desk-live");
    const pad = new InkPad($("#desk-canvas"), { onFirstStroke: () => { hint.classList.add("is-gone"); status.textContent = "Writing on iPad…"; } });
    let i = 0;
    const load = () => {
      prompt.textContent = DESK_CARDS[i].prompt;
      answer.hidden = true;
      ratings.hidden = true;
      show.hidden = false;
      status.textContent = "Waiting for your answer on iPad";
      hint.classList.remove("is-gone");
      pad.clear();
    };
    show.addEventListener("click", () => {
      text.textContent = DESK_CARDS[i].answer;
      answer.hidden = false;
      show.hidden = true;
      ratings.hidden = false;
      status.textContent = "Rate it on iPad";
      live.textContent = `The Mac shows the answer: ${DESK_CARDS[i].answer}`;
      $(".rate[data-rate='2']", ratings).focus({ preventScroll: true });
    });
    $$(".rate", ratings).forEach((b) => b.addEventListener("click", () => {
      status.textContent = `${RATE_NAMES[+b.dataset.rate]}. Next card…`;
      live.textContent = `Rated ${RATE_NAMES[+b.dataset.rate]} from the iPad.`;
      ratings.hidden = true;
      setTimeout(() => { i = (i + 1) % DESK_CARDS.length; load(); live.textContent = `Next card: ${DESK_CARDS[i].prompt}`; show.focus({ preventScroll: true }); }, reduceMotion.matches ? 300 : 800);
    }));
    window.sulciRepaint = [...(window.sulciRepaint || []), () => pad.redraw()];
    load();
  }

  // ---------- Watch ----------
  const WATCH_CARDS = [
    { prompt: "Slope between (1, 2) and (3, 8)", answer: "3" },
    { prompt: "7 × 8", answer: "56" },
    { prompt: "√144", answer: "12" },
  ];
  function watch() {
    const root = $("#watch-demo");
    if (!root) return;
    const prompt = $("#watch-prompt"), answer = $("#watch-answer"), show = $("#watch-show"), rates = $("#watch-rates"), live = $("#watch-live");
    let i = 0, rated = -1000;
    const load = () => { prompt.textContent = WATCH_CARDS[i].prompt; answer.hidden = true; rates.hidden = true; show.hidden = false; };
    show.addEventListener("click", () => {
      if (performance.now() - rated < 300) return; // the second half of a double tap
      answer.textContent = WATCH_CARDS[i].answer;
      answer.hidden = false; show.hidden = true; rates.hidden = false;
      live.textContent = `Answer: ${WATCH_CARDS[i].answer}`;
      $("[data-rate='2']", rates).focus({ preventScroll: true });
    });
    $$("button", rates).forEach((b) => b.addEventListener("click", () => {
      i = (i + 1) % WATCH_CARDS.length; load();
      rated = performance.now();
      live.textContent = `Rated ${RATE_NAMES[+b.dataset.rate]}. Next card: ${WATCH_CARDS[i].prompt}`; show.focus({ preventScroll: true });
    }));
    load();
  }

  // ---------- Themes: Sulci's own palette tokens ----------
  // [background, surface, elevated, text, text2, accent, accentSoft, onAccent, rule]
  const THEMES = {
    Minimal: { light: "FBFAF8 FFFFFF FDFDFC 1B1F28 636975 2653D8 E1E7FA FFFFFF D7D2C9", dark: "131211 201D19 2E2923 E6E9F2 9A9EA9 8EA9FF 2E3345 0E0F14 3B352F" },
    Aurora: { light: "FAF7FE FFFFFF FDFCFF 201D27 6A6773 6936AF EAE3F4 FFFFFF D4CEDC", dark: "121018 1E1B26 2A2634 ECE7F0 A19CA6 CB90FE 3B2C4B 110E13 363342" },
    Forest: { light: "F6FAF3 FFFFFF FBFDFA 19221B 616C63 28673D E1EAE4 FFFFFF CCD4C6", dark: "0F1411 18201B 222D26 E4ECE5 98A199 7FCB92 283C2D 0C110D 2E3A33" },
    Ocean: { light: "F4FBFA FFFFFF FBFDFD 152125 5C6C70 026B7F DCEAED FFFFFF C6D6D4", dark: "0D1716 142422 1E312F E1ECED 95A3A4 4BD3DD 1B4042 0A1111 2A3D3B" },
    Sepia: { light: "F4ECD8 FAF3E0 FFFAEC 3E2C1B 736150 7A5C40 EFDDC0 FFFFFF CFC5AA", dark: "1A1612 28211A 362D24 F8E6D3 AC9F90 D9B48A 44392C 120F0B 433A30" },
    Sakura: { light: "FFF6F8 FFFFFF FFFBFC 271C1F 736468 B8326A F5E2EA FFFFFF DDCCD0", dark: "1A1215 281C21 36272D F1E6EA A79A9F F58DB8 4A2D39 130E10 43343A" },
    Sunset: { light: "FFF7F0 FFFFFF FFFCF9 271C19 746561 C2410C FAEEE9 FFFFFF DCCEC2", dark: "1A130F 281E18 362921 F0E7E2 A79C95 FF9143 4C2F1A 130E0B 43362E" },
    Matcha: { light: "F3F5E8 FFFFFF FAFBF6 1F2017 67695C 697403 F2F2E8 FFFFFF CCCEBB", dark: "13160F 1E2218 292F22 E9EAE1 A0A196 D2D75A 3D4020 0F100B 363C2E" },
    Ink: { light: "E4E4E0 EFEFEC F7F7F5 141414 575754 1F1F1F D1D1CB F7F7F5 C0C0BA", dark: "151514 1E1E1C 282826 E5E3DC 9D9B94 E5E3DC 3B3A37 151514 383734" },
  };
  const SLOTS = ["--bg", "--surface", "--elevated", "--text", "--text-2", "--accent", "--accent-soft", "--on-accent", "--rule"];
  const RATING = {
    light: { "--again": "#C62828", "--hard": "#A14A00", "--good": "#1F6B26", "--easy": "#1565C0", "--new": "#1A5FB4", "--learn": "#9C4C00", "--review": "#2A6B2E" },
    dark: { "--again": "#FF8A80", "--hard": "#FFB566", "--good": "#81C995", "--easy": "#7EB6FF", "--new": "#7EB2FF", "--learn": "#FFB566", "--review": "#86D68F" },
  };

  function themes() {
    const box = $("#swatches");
    if (!box) return;
    const root = document.documentElement;
    let theme = "Minimal";
    let mode = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    let touched = false;

    const apply = () => {
      const scheme = mode === "light" ? "light" : "dark";
      const values = THEMES[theme][scheme].split(" ").map((h) => `#${h}`);
      if (mode === "black") { values[0] = "#000000"; values[1] = "#0E0E10"; values[2] = "#1A1A1D"; values[8] = "#2A2A2E"; }
      SLOTS.forEach((s, i) => root.style.setProperty(s, values[i]));
      Object.entries(RATING[scheme]).forEach(([k, v]) => root.style.setProperty(k, v));
      root.style.setProperty("--shadow", scheme === "light"
        ? "0 1px 2px rgba(27,31,40,.06), 0 12px 32px -12px rgba(27,31,40,.18)"
        : "0 1px 2px rgba(0,0,0,.4), 0 16px 40px -16px rgba(0,0,0,.7)");
      root.style.setProperty("--tint", mode === "black" ? "#000000" : "");
      root.style.colorScheme = scheme;
      $$("meta[name='theme-color']").forEach((m) => m.setAttribute("content", values[0]));
      $$(".swatch", box).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.theme === theme)));
      $$("#modes input").forEach((r) => { r.checked = r.value === mode; });
      (window.sulciRepaint || []).forEach((f) => f());
    };

    for (const [name, t] of Object.entries(THEMES)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.dataset.theme = name;
      const [bg] = t.light.split(" ");
      const accent = t.light.split(" ")[5];
      b.innerHTML = `<span class="swatch-chip" style="background: linear-gradient(135deg, #${bg} 0 50%, #${accent} 50% 100%)"></span>${name}`;
      b.addEventListener("click", () => { theme = name; touched = true; apply(); });
      box.append(b);
    }
    $$("#modes input").forEach((r) => r.addEventListener("change", () => { mode = r.value; touched = true; apply(); }));
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => { if (!touched) { mode = e.matches ? "dark" : "light"; apply(); } });
    apply();
  }

  // A link to a question opens it.
  function openTarget() {
    const t = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    if (t && t.tagName === "DETAILS") { t.open = true; t.scrollIntoView(); }
  }
  addEventListener("hashchange", openTarget);
  openTarget();

  steady(() => { themes(); hero(); source(); tape(); desk(); watch(); });
})();
