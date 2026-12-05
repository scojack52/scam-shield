const state = {
  health: null,
  token: sessionStorage.getItem("scam-shield-token") || "",
  calls: [],
  allowlist: [],
  examples: [],
  selected: null,
  active: null,
  draftFrom: "+15555550101",
  draftText: "",
  error: "",
};

const app = document.querySelector("#app");

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children) if (child != null) node.append(child);
  return node;
}

async function api(path, options = {}) {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    state.health = { ...(state.health || {}), authRequired: true };
    render();
    throw new Error("auth");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function route() {
  const hash = location.hash.replace(/^#/, "") || "/calls";
  if (hash.startsWith("/calls/")) return { name: "detail", id: decodeURIComponent(hash.slice("/calls/".length)) };
  if (hash.startsWith("/allow")) return { name: "allow" };
  if (hash.startsWith("/try")) return { name: "try" };
  return { name: "calls" };
}

function verdictOf(call) {
  if (call.outcome === "allowlisted_connected") return { key: "allow", label: "Allowlisted" };
  if (call.classification?.verdict === "likely_scam") return { key: "likely_scam", label: "Likely scam" };
  if (call.classification?.verdict === "legit") return { key: "legit", label: "Likely legitimate" };
  if (call.classification?.verdict === "unclear") return { key: "unclear", label: "Unclear" };
  return { key: "unclear", label: "In progress" };
}

function when(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function shell(content) {
  const current = route().name;
  const link = (hash, label, name) =>
    el("a", { href: hash, text: label, ...(current === name ? { "aria-current": "page" } : {}) });
  const grok = state.health?.grok;
  app.replaceChildren(
    el("div", { class: "app" }, [
      el("aside", { class: "rail" }, [
        el("div", { class: "brand" }, [
          shield(),
          el("div", {}, [el("h1", { text: "Scam Shield" }), el("p", { text: "Screen the unknown calls" })]),
        ]),
        el("nav", {}, [link("#/calls", "Call log", "calls"), link("#/try", "Try a call", "try"), link("#/allow", "Allowlist", "allow")]),
        el("div", { class: "status" }, [
          el("strong", { text: grok ? "Grok is screening" : "Offline rules" }),
          document.createTextNode(
            grok
              ? `${state.health.textModel} · ${state.health.screeningMode === "voice" ? "Grok Voice on phone calls" : "Twilio speech on phone calls"}`
              : "Set XAI_API_KEY to screen with Grok. This mode is for trying the flow.",
          ),
        ]),
      ]),
      el("main", { class: "main" }, [content]),
    ]),
  );
}

function shield() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "36");
  svg.setAttribute("height", "36");
  svg.setAttribute("viewBox", "0 0 32 32");
  svg.setAttribute("aria-hidden", "true");
  const outer = document.createElementNS("http://www.w3.org/2000/svg", "path");
  outer.setAttribute("fill", "#f4efe6");
  outer.setAttribute("d", "M16 2 5 7v8c0 7 4.6 11.6 11 13 6.4-1.4 11-6 11-13V7z");
  const inner = document.createElementNS("http://www.w3.org/2000/svg", "path");
  inner.setAttribute("fill", "#1c2e27");
  inner.setAttribute("d", "M16 8.2 10.5 10.6V16c0 3.6 2.2 6.1 5.5 7 3.3-.9 5.5-3.4 5.5-7v-5.4z");
  svg.append(outer, inner);
  return svg;
}

function banner() {
  if (!state.health) return null;
  if (state.health.locked) {
    return el("div", { class: "banner", text: "This server is reachable beyond localhost and DASHBOARD_TOKEN is not set, so the log stays locked." });
  }
  if (!state.health.grok) {
    return el("div", {
      class: "banner",
      text: "Running without Grok. Calls are classified by the built-in rules so you can try the product. Add XAI_API_KEY and restart to screen with Grok.",
    });
  }
  return el("div", { class: "banner good", text: `Screening with ${state.health.textModel}. Phone calls use ${state.health.screeningMode === "voice" ? "Grok Voice" : "Twilio speech recognition plus Grok"}.` });
}

function callsView() {
  const items = state.calls.length
    ? state.calls.map((call) => {
        const verdict = verdictOf(call);
        return el("a", { class: `card call ${verdict.key}`, href: `#/calls/${encodeURIComponent(call.id)}` }, [
          el("i"),
          el("div", {}, [
            el("strong", { text: call.contactName || call.fromNumber }),
            el("span", { text: `${when(call.startedAt)} · ${call.classification?.purpose || outcomeText(call)}` }),
          ]),
          el("em", { class: `pill ${verdict.key}`, text: verdict.label }),
        ]);
      })
    : [el("div", { class: "card empty", text: "No calls yet. Try a sample from “Try a call”, or wait for Twilio to deliver one." })];
  return el("section", {}, [
    el("p", { class: "kicker", text: "Caregiver" }),
    el("h2", { text: "Call log" }),
    el("p", { class: "lede", text: "Every screened call lands here with the verdict, the reasons, and the transcript. Allowlisted people are logged and not screened." }),
    banner(),
    state.error ? el("div", { class: "banner", text: state.error }) : null,
    el("div", { class: "list" }, items),
  ]);
}

function detailView(call, notifications) {
  const verdict = verdictOf(call);
  const bubbles = call.transcript.map((turn) =>
    el("div", { class: `bubble ${turn.role}` }, [el("small", { text: turn.role }), document.createTextNode(turn.text)]),
  );
  const notes = (notifications || []).filter((note) => note.channel === "outbox");
  return el("section", { class: "detail" }, [
    el("p", { class: "kicker" }, [el("a", { href: "#/calls", text: "Call log" })]),
    el("h2", { text: call.contactName || call.fromNumber }),
    el("div", { class: "row" }, [
      el("em", { class: `pill ${verdict.key}`, text: verdict.label }),
      call.classification?.urgentReview ? el("em", { class: "pill urgent", text: "Review now" }) : null,
      call.alert ? el("em", { class: "pill likely_scam", text: "Alert sent" }) : null,
    ]),
    el("div", { class: "meta" }, [
      el("span", { text: when(call.startedAt) }),
      el("span", { text: outcomeText(call) }),
      call.classification ? el("span", { text: `Confidence ${Math.round(call.classification.confidence * 100)}%` }) : null,
    ]),
    el("article", { class: "panel", style: "padding:16px" }, [
      el("strong", { text: "Why" }),
      el("ul", { class: "reasons" }, (call.classification?.reasons || ["No reasons recorded."]).map((reason) => el("li", { text: reason }))),
      call.message ? el("p", {}, [el("strong", { text: "Message left: " }), document.createTextNode(call.message)]) : null,
    ]),
    el("article", { class: "panel transcript" }, bubbles.length ? bubbles : [el("p", { text: "No transcript." })]),
    notes.length
      ? el("article", { class: "panel", style: "padding:16px" }, [
          el("strong", { text: "What the caregiver receives" }),
          ...notes.map((note) => el("pre", { style: "white-space:pre-wrap;font:inherit" }, [document.createTextNode(`${note.subject}\n\n${note.body}`)])),
        ])
      : null,
  ]);
}

function tryView() {
  const samples = el("div", { class: "samples" });
  for (const example of state.examples) {
    const pressed = state.draftText === example.script.join("\n") && state.draftFrom === example.from;
    samples.append(
      el("button", {
        type: "button",
        text: example.title,
        "aria-pressed": pressed ? "true" : "false",
        onclick: () => {
          state.draftFrom = example.from;
          state.draftText = example.script.join("\n");
          state.active = null;
          render();
        },
      }),
    );
  }
  const form = el("form", {
    class: "panel",
    style: "padding:16px",
    onsubmit: async (event) => {
      event.preventDefault();
      state.error = "";
      const lines = state.draftText.split("\n").map((line) => line.trim()).filter(Boolean);
      try {
        state.active = await api("/api/dev/calls", {
          method: "POST",
          body: JSON.stringify({ from: state.draftFrom, lines }),
        });
        render();
      } catch (error) {
        state.error = error.message;
        render();
      }
    },
  }, [
    el("div", { class: "row" }, [
      el("label", { text: "Caller number" }, [el("input", { name: "from", value: state.draftFrom, autocomplete: "off", oninput: (event) => { state.draftFrom = event.target.value; } })]),
    ]),
    el("label", { text: "What the caller says. One line per turn." }, [
      el("textarea", { text: state.draftText, oninput: (event) => { state.draftText = event.target.value; } }),
    ]),
    el("div", { class: "row", style: "margin-top:12px" }, [el("button", { class: "primary", type: "submit", text: "Run this call" })]),
  ]);
  return el("section", {}, [
    el("p", { class: "kicker", text: "Dev mode" }),
    el("h2", { text: "Try a call" }),
    el("p", { class: "lede", text: "No phone number required. Pick a sample or type what an unknown caller would say. The screener answers, classifies, and files the same summary a caregiver would get." }),
    banner(),
    state.error ? el("div", { class: "banner", text: state.error }) : null,
    samples,
    form,
    state.active ? activeCall(state.active) : null,
  ]);
}

function activeCall(view) {
  const call = view.call;
  const verdict = verdictOf(call);
  const controls = [];
  if (call.phase === "offering_choice") {
    controls.push(
      el("button", { class: "primary", type: "button", text: "Connect", onclick: () => act("choice", { choice: "connect" }) }),
      el("button", { class: "ghost", type: "button", text: "Leave a message", onclick: () => act("choice", { choice: "message" }) }),
    );
  } else if (call.phase === "taking_message") {
    const input = el("input", { name: "message", placeholder: "The message to pass along" });
    controls.push(
      input,
      el("button", {
        class: "primary",
        type: "button",
        text: "Save message",
        onclick: () => act("message", { text: input.value }),
      }),
    );
  } else if (call.phase === "screening") {
    const input = el("input", { name: "say", placeholder: "Caller says…" });
    controls.push(
      input,
      el("button", { class: "primary", type: "button", text: "Send", onclick: () => act("say", { text: input.value }) }),
    );
  }
  if (!view.done && call.phase !== "ended") {
    controls.push(el("button", { class: "ghost", type: "button", text: "Hang up", onclick: () => act("hangup", {}) }));
  }
  return el("article", { class: "panel", style: "padding:16px;margin-top:16px" }, [
    el("div", { class: "row" }, [el("strong", { text: "This call" }), el("em", { class: `pill ${verdict.key}`, text: verdict.label })]),
    el("div", { class: "transcript" }, call.transcript.map((turn) => el("div", { class: `bubble ${turn.role}` }, [el("small", { text: turn.role }), document.createTextNode(turn.text)]))),
    call.outcome === "allowlisted_connected"
      ? el("p", { text: "This number is on the allowlist, so a real deployment would ring the protected phone without screening." })
      : null,
    call.outcome === "connected"
      ? el("p", { text: "A real deployment would dial the protected phone now. The caregiver still gets a summary." })
      : null,
    el("div", { class: "row" }, controls),
    view.done ? el("p", {}, [el("a", { href: `#/calls/${encodeURIComponent(call.id)}`, text: "Open in the call log" })]) : null,
  ]);
}

async function act(action, body) {
  if (!state.active) return;
  try {
    state.active = await api(`/api/dev/calls/${encodeURIComponent(state.active.call.id)}/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    state.error = "";
    render();
  } catch (error) {
    state.error = error.message;
    render();
  }
}

function allowView() {
  const form = el("form", {
    class: "row",
    style: "margin:12px 0 18px",
    onsubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      try {
        await api("/api/allowlist", {
          method: "POST",
          body: JSON.stringify({ name: data.get("name"), phone: data.get("phone"), note: data.get("note") }),
        });
        event.target.reset();
        state.allowlist = (await api("/api/allowlist")).allowlist;
        state.error = "";
        render();
      } catch (error) {
        state.error = error.message;
        render();
      }
    },
  }, [
    el("input", { name: "name", placeholder: "Name", required: "true", "aria-label": "Name" }),
    el("input", { name: "phone", placeholder: "+1 555 555 0100", required: "true", "aria-label": "Phone" }),
    el("input", { name: "note", placeholder: "Note", "aria-label": "Note" }),
    el("button", { class: "primary", type: "submit", text: "Add" }),
  ]);
  const rows = state.allowlist.map((entry) =>
    el("tr", {}, [
      el("td", { text: entry.name }),
      el("td", { text: entry.phone }),
      el("td", { text: entry.note }),
      el("td", {}, [
        el("button", {
          class: "ghost",
          type: "button",
          text: "Remove",
          onclick: async () => {
            await api(`/api/allowlist/${encodeURIComponent(entry.id)}`, { method: "DELETE" });
            state.allowlist = (await api("/api/allowlist")).allowlist;
            render();
          },
        }),
      ]),
    ]),
  );
  return el("section", {}, [
    el("p", { class: "kicker", text: "Known contacts" }),
    el("h2", { text: "Allowlist" }),
    el("p", { class: "lede", text: "These numbers ring straight through. Use it for family, doctors, and neighbors. Everyone else is screened. Sample numbers use the 555 prefix." }),
    state.error ? el("div", { class: "banner", text: state.error }) : null,
    form,
    el("table", { class: "allow-table" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Name" }), el("th", { text: "Number" }), el("th", { text: "Note" }), el("th", { text: "" })])]),
      el("tbody", {}, rows.length ? rows : [el("tr", {}, [el("td", { colspan: "4", text: "Nobody yet." })])]),
    ]),
  ]);
}

function loginView() {
  const form = el("form", {
    class: "card",
    onsubmit: (event) => {
      event.preventDefault();
      state.token = new FormData(event.target).get("token")?.toString() || "";
      sessionStorage.setItem("scam-shield-token", state.token);
      boot();
    },
  }, [
    el("h2", { text: "Scam Shield" }),
    el("p", { class: "lede", text: "Enter the dashboard token from the server configuration." }),
    el("label", { text: "Token" }, [el("input", { name: "token", type: "password", required: "true", autocomplete: "current-password" })]),
    el("div", { class: "row", style: "margin-top:12px" }, [el("button", { class: "primary", type: "submit", text: "Unlock" })]),
    state.error ? el("p", { text: state.error }) : null,
  ]);
  app.replaceChildren(el("div", { class: "login" }, [form]));
}

function outcomeText(call) {
  const labels = {
    allowlisted_connected: "Connected without screening",
    connected: "Connected",
    message_taken: "Message taken",
    scam_ended: "Ended as a likely scam",
    caller_hung_up: "Caller hung up",
    incomplete: "Incomplete",
  };
  return labels[call.outcome] || "Screening";
}

async function render() {
  if (state.health?.authRequired && !state.token) {
    loginView();
    return;
  }
  const current = route();
  if (current.name === "detail") {
    try {
      const data = await api(`/api/calls/${encodeURIComponent(current.id)}`);
      shell(detailView(data.call, data.notifications));
    } catch (error) {
      shell(el("p", { text: error.message === "auth" ? "Sign in required." : "That call is not in the log." }));
    }
    return;
  }
  if (current.name === "allow") {
    shell(allowView());
    return;
  }
  if (current.name === "try") {
    shell(tryView());
    return;
  }
  shell(callsView());
}

async function boot() {
  try {
    state.health = await api("/api/health");
    if (state.health.authRequired && !state.token) {
      render();
      return;
    }
    const [calls, allow, examples] = await Promise.all([api("/api/calls"), api("/api/allowlist"), api("/api/examples")]);
    state.calls = calls.calls;
    state.allowlist = allow.allowlist;
    state.examples = examples.examples;
    if (!state.draftText && state.examples[0]) {
      state.draftFrom = state.examples[0].from;
      state.draftText = state.examples[0].script.join("\n");
    }
    state.error = "";
    await render();
  } catch (error) {
    if (error.message !== "auth") state.error = error.message;
    await render();
  }
}

window.addEventListener("hashchange", () => {
  boot();
});
boot();
