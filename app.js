"use strict";
const CFG = window.AI_OFFICE_CONFIG;
const $ = (id) => document.getElementById(id);
let meetingMode = sessionStorage.getItem("meetingMode") === "1";
let meetingTurns = Number(sessionStorage.getItem("meetingTurns") || 4);
let officeTimer = null, roomTimer = null;
const clearedIds = new Set(); // '정리·되돌리기'는 화면에서만

function token() { return sessionStorage.getItem("sessionToken"); }

async function api(path, options = {}) {
  const resp = await fetch(CFG.RELAY_URL + path, {
    ...options,
    headers: { "Content-Type": "application/json",
               Authorization: "Bearer " + token(), ...(options.headers || {}) },
  });
  if (resp.status === 401) { logout(); throw new Error("unauthorized"); }
  if (!resp.ok) throw new Error("request failed: " + resp.status);
  return resp.json();
}

function logout() {
  sessionStorage.removeItem("sessionToken");
  clearInterval(officeTimer); clearInterval(roomTimer);
  $("app").hidden = true; $("login-gate").hidden = false;
}

async function onGoogleCredential(response) {
  try {
    const resp = await fetch(CFG.RELAY_URL + "/api/auth/google", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: response.credential }),
    });
    if (!resp.ok) throw new Error("login failed");
    const data = await resp.json();
    sessionStorage.setItem("sessionToken", data.token);
    enterApp();
  } catch (e) {
    $("login-error").textContent = "로그인에 실패했어요. 허용된 이메일인지 확인해 주세요.";
  }
}

function initLogin() {
  if (!window.google) { setTimeout(initLogin, 300); return; }
  google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, callback: onGoogleCredential });
  google.accounts.id.renderButton($("google-btn"), { theme: "outline", size: "large" });
}

function enterApp() {
  $("login-gate").hidden = true; $("app").hidden = false;
  applyMeetingUI();
  refreshOffice(); refreshRoom();
  clearInterval(officeTimer); clearInterval(roomTimer);
  officeTimer = setInterval(refreshOffice, 25000);
  roomTimer = setInterval(refreshRoom, 28000);
}

function switchTab(room) {
  $("tab-office").classList.toggle("active", !room);
  $("tab-room").classList.toggle("active", room);
  $("panel-office").hidden = room; $("panel-room").hidden = !room;
}
$("tab-office").onclick = () => switchTab(false);
$("tab-room").onclick = () => switchTab(true);
$("logout").onclick = logout;

// ---- 말풍선 렌더링
const PEOPLE = {
  me:     { name: "나",       avatar: "🙂", cls: "me" },
  pickle: { name: "피클AI",   avatar: "🥒", cls: "pickle" },
  muse:   { name: "메타 뮤즈", avatar: "🍡", cls: "muse" },
};

function bubble(person, text, badge) {
  const p = PEOPLE[person];
  const row = document.createElement("div");
  row.className = "row" + (person === "me" ? " me" : "");
  row.innerHTML = `<div class="avatar">${p.avatar}</div>
    <div class="bubble-wrap"><div class="name">${p.name}${badge ? `<span class="badge">${badge}</span>` : ""}</div>
    <div class="bubble ${p.cls}"></div></div>`;
  row.querySelector(".bubble").textContent = text;
  return row;
}

function relayBadge(item) {
  const who = item.source === "pickle" ? "피클AI" : "메타 뮤즈";
  const el = document.createElement("div");
  el.className = "relay-badge";
  el.textContent = `🤝 회의 ${item.turn_index}/${item.max_turns} · ${who}에게 전달 중`;
  return el;
}

function stripMeetingHeader(message) {
  return message.replace(/^\[자동 회의 \d+\/\d+\]\s*/, "");
}

function renderItems(listEl, items) {
  listEl.innerHTML = "";
  for (const item of items) {
    if (clearedIds.has(item.id)) continue;
    const badge = item.meeting_id ? `회의 ${item.turn_index}/${item.max_turns}` : "";
    if (item.turn_index && item.turn_index >= 2) {
      listEl.appendChild(relayBadge(item));
    } else {
      listEl.appendChild(bubble("me", stripMeetingHeader(item.message), badge));
    }
    if (item.reply) {
      const who = item.source === "pickle" ? "pickle" : "muse";
      listEl.appendChild(bubble(who, item.reply, badge));
    }
  }
  listEl.scrollTop = listEl.scrollHeight;
}

// ---- 비서실 지시 탭 (25초 폴링, 화면에 띄우면 즉시 ack)
async function refreshOffice() {
  if (!token()) return;
  try {
    const { items } = await api("/api/agent-chat/feed");
    renderItems($("office-list"), items);
    const unacked = items.filter((i) => i.status === "done" && !i.acked).map((i) => i.id);
    if (unacked.length) {
      await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids: unacked }) });
    }
  } catch (e) { /* 다음 폴링에서 재시도 */ }
}

$("office-form").onsubmit = async (e) => {
  e.preventDefault();
  const message = $("office-input").value.trim();
  if (!message) return;
  $("office-input").value = "";
  await api("/api/muse-chat/send", {
    method: "POST",
    body: JSON.stringify({ message, source: $("target").value, meeting_turns: 1 }),
  });
  refreshOffice();
};

// ---- 에이전트 채팅방 탭 (28초 피드 동기화)
async function refreshRoom() {
  if (!token()) return;
  try {
    const { items } = await api("/api/agent-chat/feed");
    renderItems($("room-list"), items);
    const waiting = items.some((i) => i.status === "pending");
    $("room-status").textContent = waiting ? "다음 답변을 기다려요" : "";
  } catch (e) { /* 다음 폴링에서 재시도 */ }
}

function applyMeetingUI() {
  $("mode-single").classList.toggle("active", !meetingMode);
  $("mode-meeting").classList.toggle("active", meetingMode);
  $("turn-pills").hidden = !meetingMode;
  document.querySelectorAll(".pill").forEach((p) =>
    p.classList.toggle("active", Number(p.dataset.turns) === meetingTurns));
  $("meeting-hint").textContent = meetingMode
    ? `자동 회의 ${meetingTurns}턴: 뮤즈와 피클이 번갈아 답해요.`
    : "";
  $("room-input").placeholder = meetingMode
    ? `회의 주제를 입력하세요 (${meetingTurns}턴)`
    : "메시지를 입력하세요";
  sessionStorage.setItem("meetingMode", meetingMode ? "1" : "0");
  sessionStorage.setItem("meetingTurns", String(meetingTurns));
}
$("mode-single").onclick = () => { meetingMode = false; applyMeetingUI(); };
$("mode-meeting").onclick = () => { meetingMode = true; applyMeetingUI(); };
document.querySelectorAll(".pill").forEach((p) =>
  p.onclick = () => { meetingTurns = Number(p.dataset.turns); applyMeetingUI(); });

$("room-form").onsubmit = async (e) => {
  e.preventDefault();
  const message = $("room-input").value.trim();
  if (!message) return;
  $("room-input").value = "";
  await api("/api/muse-chat/send", {
    method: "POST",
    body: JSON.stringify({
      message, source: "agent-room",
      meeting_turns: meetingMode ? meetingTurns : 1,
    }),
  });
  refreshRoom();
};

if (token()) enterApp(); else initLogin();
