// Side panel (opens next to the page, like Claude's extension; a popup in a browser without the side panel API).
// It shows what was launched (the caller's label, the reference images, the prompt) and where the job is, as steps,
// with what the extension reads in the ChatGPT tab, so a gap between the tab and the bridge is obvious. The last
// result stays until the next prompt. Tabs, history, settings and topics are folded below.
const B = 'http://127.0.0.1:3777';
if (location.search === '?popup') document.documentElement.classList.add('popup');
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
const dur = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
};
const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
};
const api = async (path, body) => {
  const r = await fetch(B + path, body !== undefined ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {});
  return r.json();
};
/** Writes the HTML only when it changed: the panel refreshes every 1.5 s and must not reload its pictures each time. */
function put(el, html) {
  if (el.__html === html) return;
  el.__html = html;
  el.innerHTML = html;
}

const ASK_STEPS = ['Envoi du prompt', 'ChatGPT réfléchit', 'Réponse en cours d’écriture', 'Réponse reçue'];
const IMG_STEPS = ['Envoi du prompt', 'ChatGPT génère l’image', 'Récupération de l’image', 'Image reçue'];
const KIND = {image: 'Image', ask: 'Question', grab: 'Récupération', capture: 'Capture'};
const LATE_MS = 5 * 60000;
const ICON = {
  image: '<svg class="ico" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.5-4 3.5 3 2.5-2 4.5 4"/></svg>',
  ask: '<svg class="ico" viewBox="0 0 24 24"><path d="M5 18.5l.8-3A7.5 7.5 0 1 1 9 18.2z"/></svg>',
  text: '<svg class="ico" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="3.5"/><path d="M7.5 10h9M7.5 14h5.5"/></svg>',
  sent: '<svg class="ico" viewBox="0 0 24 24"><path d="M20.5 3.5L10 14M20.5 3.5l-6.3 17-4.2-6.5-6.5-4.2z"/></svg>',
};

/**
 * Where the message is, to see at once where a send blocks: references seen in ChatGPT's composer (count), text
 * typed, message gone. Each one is done, current (the one being waited for) or to come.
 */
function sendTrail(r) {
  if (r.kind !== 'image' && r.kind !== 'ask') return '';
  const s = r.stage ?? {refs: 0, typed: false, sent: false};
  const done = [s.sent || s.refs >= r.refs, s.sent || s.typed, s.sent];
  const cur = done.indexOf(false);
  const item = (i, icon, text) => `<span class="${done[i] ? 'done' : i === cur ? 'cur' : ''}">${icon}${text}</span>`;
  const refs = r.refs ? `${s.sent ? r.refs : s.refs}/${r.refs}` : '0';
  return `<div class="trail">${item(0, ICON.image, refs)}${item(1, ICON.text, 'Texte')}${item(2, ICON.sent, 'Envoyé')}</div>`;
}

/** Reads the bridge step text: kind (ask / image), step index, characters read in the tab, last words read. */
function phase(step) {
  const s = step || '';
  const m = /^answer (\d+) chars via (\w+)(, ChatGPT busy)?/.exec(s);
  if (m) {
    const n = Number(m[1]);
    const peek = (/« (.*) »/.exec(s) || [])[1] || '';
    return {kind: 'ask', i: n === 0 ? 1 : 2, chars: n, peek: peek.replace(/^…\s*/, ''), busy: !!m[3]};
  }
  if (/^waiting for the answer/.test(s)) return {kind: 'ask', i: 1, chars: 0};
  if (/^answer received/.test(s)) return {kind: 'ask', i: 3};
  if (/^(download|grab)/.test(s)) return {kind: 'image', i: 2};
  if (/^generating/.test(s)) return {kind: null, i: 1};
  return {kind: null, i: 0}; // start, upload, effort, waiting uploads, navigating, requeued
}

/** The last error in plain words (quota and blocked uploads are ChatGPT limits, not bridge bugs). */
function plain(err) {
  if (/quota|limite|limit/i.test(err)) return 'Limite d’utilisation ChatGPT atteinte : les demandes reprendront quand ChatGPT acceptera de nouveau.';
  if (/file input/i.test(err)) return 'ChatGPT refuse l’envoi d’images pour l’instant (souvent la limite d’utilisation) : nouvel essai plus tard.';
  if (/cancel|annul|SIGTERM/i.test(err)) return 'Demande annulée (relancée automatiquement si un script la surveille).';
  return err;
}

/** Head of a job card: kind and topic chips, the label, the reference pictures, the prompt. */
function jobHead(j, right = '', chip = '') {
  const kind = j.kind || (j.ask ? 'ask' : 'image');
  const refs = Array.from({length: j.refs || 0}, (_, i) => `<img src="${B}/jobs/${esc(j.id)}/refs/${i}" alt="" />`).join('');
  return `<div class="chips"><span class="chip">${ICON[kind] ?? ICON.image}${KIND[kind] ?? kind}</span>${j.topic ? `<span class="chip soft">${esc(j.topic)}</span>` : ''}${chip}</div>
    <div class="title"><h2>${esc(j.label || j.topic || 'Sans nom')}</h2>${right}</div>
    ${refs ? `<div class="cap">${j.refs} référence${j.refs > 1 ? 's' : ''}</div><div class="refs">${refs}</div>` : ''}
    ${j.prompt ? `<p class="prompt"><span>${esc(j.prompt)}</span></p>` : ''}`;
}

let status = null;
let hist = null;
/** Written answers already read for the "last result" card, by file name. */
const answers = {};

async function refresh() {
  try {
    [status, hist] = await Promise.all([api('/ext/status'), api('/history')]);
  } catch {
    status = null;
  }
  render();
}

function renderNow() {
  const r = status.running;
  // idle with a last result: the "last" card says it all
  $('now').hidden = !r && !!status.last;
  if (!r) {
    put($('now'), '<div class="idle"><b>Rien en cours</b>Aucune demande pour l’instant.</div>');
    return;
  }
  const p = phase(r.step);
  const ask = p.kind === 'ask' || (p.kind === null && r.ask);
  const steps = ask ? ASK_STEPS : IMG_STEPS;
  const el = Date.now() - r.since;
  const read = ask && p.i >= 1
    ? `<div class="read">Lu dans l’onglet : <b>${p.chars ?? 0}</b> caractères${p.busy ? ' · ChatGPT travaille' : ''}${p.peek ? `<q>${esc(p.peek)}</q>` : ''}</div>`
    : '';
  const hint = ask && p.i === 1
    ? `<div class="hint">Si l’onglet ChatGPT montre déjà la réponse alors qu’ici c’est encore « ChatGPT réfléchit », la lecture a raté : dis-le à Claude.</div>`
    : '';
  put($('now'), `${jobHead(r, '<span class="time" id="clock"></span>')}
    ${sendTrail(r)}
    <ol class="steps">${steps.map((s, i) => `<li class="${i < p.i ? 'done' : i === p.i ? 'cur' : ''}">${s}</li>`).join('')}</ol>
    ${read}${hint}
    <div class="row"><button class="primary" data-goto="${status.worker ?? ''}">Voir l’onglet</button><button class="danger" data-cancel="${r.id}">Annuler</button></div>`);
  // the clock is written apart: it changes at every refresh, the card (and its pictures) must not
  $('clock').textContent = dur(el);
  $('clock').classList.toggle('late', el > LATE_MS);
}

/** The last finished job, shown while nothing runs. Its pictures are deleted by the bridge when the next prompt starts. */
function renderLast() {
  const l = status.last;
  $('last').hidden = !!status.running || !l;
  if ($('last').hidden) return;
  const ok = l.status === 'done';
  const chip = `<span class="chip ${ok ? 'done' : 'error'}">${ok ? 'Réussie' : 'Erreur'}</span>`;
  let body = '';
  if (ok && /\.(png|jpg|webp)$/.test(l.image || '')) body = `<img class="result" src="${B}/images/${esc(l.image)}" alt="" ${l.chatUrl ? `data-open="${esc(l.chatUrl)}"` : ''} />`;
  else if (ok && /\.txt$/.test(l.image || '')) {
    if (answers[l.image] === undefined) {
      answers[l.image] = '';
      fetch(`${B}/images/${l.image}`).then((r) => r.text()).then((t) => ((answers[l.image] = t), render())).catch(() => {});
    }
    body = answers[l.image] ? `<p class="answer">${esc(answers[l.image])}</p>` : '';
  } else if (!ok) body = `<div class="hint">${esc(plain(String(l.error || '')))}</div>`;
  const d = l.created ? ` · ${dur(l.ended - l.created)}` : '';
  put($('last'), `${jobHead(l, '', chip)}${body}
    <div class="row between"><span class="muted" id="ended"></span>${l.chatUrl ? `<button data-open="${esc(l.chatUrl)}">Ouvrir le chat</button>` : ''}</div>`);
  $('ended').textContent = `il y a ${ago(l.ended)}${d}${l.sends > 1 ? ` · ⚠ ${l.sends} envois` : ''}`;
}

function render() {
  const pill = $('pill');
  if (!status) {
    pill.className = 'pill ko';
    pill.textContent = 'Pont éteint';
    put($('now'), '<div class="idle"><b>Le pont ne répond pas</b>Lance <code>node bridge/server.mjs</code> (une demande <code>submit.mjs</code> le démarre aussi).</div>');
    $('now').hidden = false;
    $('last').hidden = true;
    $('foot').textContent = '';
    return;
  }
  pill.className = `pill ${status.paused ? 'ko' : status.running ? 'run' : status.worker != null ? 'ok' : 'ko'}`;
  pill.textContent = status.paused ? 'En pause' : status.running ? 'En cours' : status.worker != null ? 'Prêt' : 'Aucun onglet';
  const why = {quota: 'quota ChatGPT atteint', 'logged out': 'ChatGPT déconnecté'};
  put($('pause'), status.paused
    ? `<div class="alert"><b>En pause : ${esc(why[status.paused.reason] ?? status.paused.reason)}</b><div class="muted">${esc(status.paused.detail || '')}</div><div class="row"><button class="primary" id="resume">Reprendre</button></div></div>`
    : '');
  renderNow();
  renderLast();
  $('queue').textContent = status.waiting ? `En attente : ${status.queue.map((q) => q.label || q.topic || 'image').join(', ')}` : '';
  $('foot').textContent = status.extensionSeen ? 'Onglet de travail connecté.' : 'L’onglet de travail ne répond pas.';
  renderTabs();
  for (const b of $('effort').children) b.classList.toggle('on', b.dataset.v === (status.settings?.effort ?? 'high'));
  $('autoopen').checked = status.settings?.autoOpenTab !== false;
  $('newchat').checked = !!status.settings?.newChat;
  const topics = Object.entries(hist?.topics ?? {});
  put($('topics'), topics.length
    ? topics.slice(0, 30).map(([t, u]) => `<div class="item"><div class="t"><b>${esc(t)}</b></div><button data-open="${esc(u)}">Ouvrir</button><button class="danger" data-forget="${esc(t)}">Oublier</button></div>`).join('')
    : '<span class="muted">Aucun sujet.</span>');
  const h = hist?.history ?? [];
  put($('history'), h.length
    ? h.slice(0, 15).map((j) => {
        const d = j.created ? dur(j.ended - j.created) : '';
        const err = j.status === 'error' ? `${esc(String(j.error || '').slice(0, 80))} · ` : '';
        return `<div class="item"><div class="t"><b>${esc(j.label || j.topic || KIND[j.kind] || 'image')}</b>
          <span><span class="chip ${j.status === 'done' ? 'done' : 'error'}">${j.status === 'done' ? 'Réussie' : 'Erreur'}</span> ${err}il y a ${ago(j.ended)}${d ? ` · ${d}` : ''}</span></div>${j.chatUrl ? `<button data-open="${esc(j.chatUrl)}">Chat</button>` : ''}</div>`;
      }).join('')
    : '<span class="muted">Pas encore de demande.</span>');
}

async function renderTabs() {
  const tabs = await chrome.tabs.query({url: 'https://chatgpt.com/*'});
  put($('tabs'), tabs.length
    ? tabs.map((t) => `<div class="item ${t.id === status?.worker ? 'on' : ''}"><div class="t"><b>${t.id === status?.worker ? '★ ' : ''}${esc(t.title || 'ChatGPT')}</b><span>${esc(new URL(t.url).pathname === '/' ? 'nouvelle conversation' : new URL(t.url).pathname)}</span></div>${t.id === status?.worker ? '' : `<button data-tab="${t.id}">Choisir</button>`}<button data-goto="${t.id}">Aller</button></div>`).join('')
    : '<span class="muted">Aucun onglet ChatGPT ouvert.</span>');
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-tab],[data-goto],[data-cancel],[data-open],[data-forget],[data-v],#newtab,#untarget,#clear,#resume');
  if (!el) return;
  if (el.dataset.goto !== undefined) {
    const id = Number(el.dataset.goto);
    if (!id) return;
    const t = await chrome.tabs.get(id);
    await chrome.windows.update(t.windowId, {focused: true});
    await chrome.tabs.update(id, {active: true});
    return;
  }
  if (el.dataset.tab) await api('/worker', {tab: Number(el.dataset.tab)});
  else if (el.id === 'untarget') await api('/worker', {tab: null});
  else if (el.id === 'newtab') {
    const t = await chrome.tabs.create({url: 'https://chatgpt.com/', active: false});
    await api('/worker', {tab: t.id});
  } else if (el.dataset.cancel) await fetch(`${B}/jobs/${el.dataset.cancel}`, {method: 'DELETE'});
  else if (el.dataset.open) chrome.tabs.create({url: el.dataset.open});
  else if (el.dataset.forget) await api('/topics/forget', {topic: el.dataset.forget});
  else if (el.dataset.v) await api('/settings', {effort: el.dataset.v});
  else if (el.id === 'clear') await api('/history/clear', {});
  else if (el.id === 'resume') await api('/resume', {});
  refresh();
});
$('newchat').addEventListener('change', async (e) => {
  await api('/settings', {newChat: e.target.checked});
  refresh();
});
$('autoopen').addEventListener('change', async (e) => {
  await api('/settings', {autoOpenTab: e.target.checked});
  refresh();
});

refresh();
setInterval(refresh, 1500);
