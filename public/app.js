(() => {
'use strict';
const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const DIMS = [['aff','Affection','#5ee6a8'],['trans','Transactional','#6ea8ff'],['host','Hostility','#ff7a88'],['unc','Uncertainty','#ffd36b'],['neut','Neutrality','#9aa0ae'],['trust','Trust','#2dd4bf'],['dep','Dependency','#b79cff'],['resp','Respect','#f4a6e8']];
const CTX = ['Personal','Professional','Academic','Family','Social','Online','Financial'];
const S = { me: null, people: [], rels: [], mode: 'dominant', sel: null, who: 'ia', t: { x: 0, y: 0, k: 1 } };
const svg = $('#svg'), G = $('#g');
let saveT, rating = 0;

/* ---------- helpers ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const zero = () => Object.fromEntries(DIMS.map((d) => [d[0], 0]));
const num = (x, a, b, d = 0) => { x = Number(x); return Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : d; };
const vec = (v) => { const o = zero(); for (const [k] of DIMS) o[k] = num(v && v[k], 0, 1, 0); return o; };
const P = (id) => S.people.find((p) => p.id === id);
const cur = () => S.rels.find((r) => r.id === S.sel);
const dom = (v) => { let k = 'neut', m = 0; for (const [d] of DIMS) if (v[d] > m) { m = v[d]; k = d; } return [k, m]; };
const col = (k) => DIMS.find((d) => d[0] === k)[2];
const ep = (r) => { const A = P(r.a), B = P(r.b); return { x: (A.x + B.x) / 2 + r.ox, y: (A.y + B.y) / 2 + r.oy }; };
const fmt = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.i); toast.i = setTimeout(() => t.classList.remove('on'), 2600); };
const show = (id) => { $('#auth').hidden = id !== 'auth'; $('#app').hidden = id !== 'app'; };
const dl = (name, type, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };

async function api(method, url, body) {
  const r = await fetch('/api' + url, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'darm' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && !/^\/(login|me|account)/.test(url)) show('auth'); throw new Error(j.error || 'Something went wrong'); }
  return j;
}

/* ---------- data ---------- */
function clean(d) {
  d = d && typeof d === 'object' ? d : {};
  const people = (Array.isArray(d.people) ? d.people : []).slice(0, 200).map((p) => ({ id: String(p.id || uid()).slice(0, 20), name: String(p.name || 'Unnamed').slice(0, 40), x: num(p.x, -5000, 5000), y: num(p.y, -5000, 5000) }));
  const ids = new Set(people.map((p) => p.id));
  const rels = (Array.isArray(d.rels) ? d.rels : []).slice(0, 500).filter((r) => r && ids.has(r.a) && ids.has(r.b) && r.a !== r.b).map((r) => ({
    id: String(r.id || uid()).slice(0, 20), a: r.a, b: r.b, ctx: CTX.includes(r.ctx) ? r.ctx : 'Personal',
    ox: num(r.ox, -2000, 2000), oy: num(r.oy, -2000, 2000), ia: vec(r.ia), ib: vec(r.ib), e: vec(r.e),
    snaps: (Array.isArray(r.snaps) ? r.snaps : []).slice(0, 100).map((s) => ({ id: String(s.id || uid()).slice(0, 20), t: num(s.t, 0, 9e15, Date.now()), label: String(s.label || '').slice(0, 60), ia: vec(s.ia), ib: vec(s.ib), e: vec(s.e) })),
  }));
  return { people, rels, mode: d.mode === 'composite' ? 'composite' : 'dominant' };
}
function starter() {
  const a = uid(), b = uid(), v = (o) => ({ ...zero(), ...o });
  return { people: [{ id: a, name: 'Alex', x: -190, y: -20 }, { id: b, name: 'Sam', x: 190, y: -20 }],
    rels: [{ id: uid(), a, b, ctx: 'Personal', ox: 0, oy: 50, ia: v({ aff: .85, trust: .5 }), ib: v({ trans: .7, aff: .25 }), e: v({ aff: .5, trans: .6, unc: .3 }), snaps: [] }] };
}
function load(d) { const c = clean(d); S.people = c.people; S.rels = c.rels; S.mode = c.mode; S.sel = S.rels[0] ? S.rels[0].id : null; S.who = 'ia'; }
function persist() {
  $('#sv').textContent = 'Saving…'; clearTimeout(saveT);
  saveT = setTimeout(async () => {
    try { await api('PUT', '/graph', { data: { v: 1, people: S.people, rels: S.rels, mode: S.mode } }); $('#sv').textContent = 'Saved'; }
    catch (e) { $('#sv').textContent = 'Not saved'; toast(e.message); }
  }, 700);
}
const all = () => { drawGraph(); drawLeft(); drawInsp(); };

/* ---------- graph ---------- */
function entityShape(r) {
  const [k, m] = dom(r.e), R = 15 + 13 * m;
  if (S.mode === 'composite') {
    const tot = DIMS.reduce((s, [d]) => s + r.e[d], 0);
    if (tot > 0) {
      const C = 2 * Math.PI * R; let off = 0, out = '';
      for (const [d, , c] of DIMS) { const len = (r.e[d] / tot) * C; if (len <= 0) continue; out += `<circle r="${R}" fill="none" stroke="${c}" stroke-width="9" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90)"/>`; off += len; }
      return [out + `<circle r="${R - 8}" fill="#12131a"/>`, R];
    }
  }
  return [`<circle r="${R}" fill="${col(k)}" fill-opacity="${.3 + .7 * m}"/><circle r="${R}" fill="none" stroke="${col(k)}" stroke-opacity=".9" stroke-width="1.5"/>`, R];
}
function drawGraph() {
  const w = svg.clientWidth, h = svg.clientHeight;
  G.setAttribute('transform', `translate(${w / 2 + S.t.x} ${h / 2 + S.t.y}) scale(${S.t.k})`);
  let ed = '', en = '', pe = '';
  for (const r of S.rels) {
    const A = P(r.a), B = P(r.b); if (!A || !B) continue;
    const e = ep(r);
    for (const [Q, v] of [[A, r.ia], [B, r.ib]]) { const [k, m] = dom(v); ed += `<line x1="${Q.x}" y1="${Q.y}" x2="${e.x}" y2="${e.y}" stroke="${col(k)}" stroke-opacity="${.22 + .78 * m}" stroke-width="${2 + 9 * m}" stroke-linecap="round"/>`; }
    const [shape, R] = entityShape(r), on = r.id === S.sel;
    en += `<g class="ent" data-e="${r.id}" transform="translate(${e.x} ${e.y})">${on ? `<circle class="ring" r="${R + 9}"/>` : ''}${shape}<circle r="${Math.max(R, 24)}" fill="transparent"/><text class="ctx" y="${R + 22}">${esc(r.ctx)}</text></g>`;
  }
  for (const p of S.people) pe += `<g class="node" data-p="${p.id}" transform="translate(${p.x} ${p.y})"><circle r="26"/><text class="ini" y="6">${esc([...p.name][0] || '?').toUpperCase()}</text><text class="lbl" y="49">${esc(p.name)}</text></g>`;
  G.innerHTML = ed + en + pe;
}

let drag = null;
svg.addEventListener('pointerdown', (e) => {
  const n = e.target.closest('[data-p],[data-e]');
  svg.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, moved: false, p: n && n.dataset.p, r: n && n.dataset.e };
});
svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true; drag.x = e.clientX; drag.y = e.clientY;
  if (drag.p) { const p = P(drag.p); p.x += dx / S.t.k; p.y += dy / S.t.k; }
  else if (drag.r) { const r = S.rels.find((x) => x.id === drag.r); r.ox += dx / S.t.k; r.oy += dy / S.t.k; }
  else { S.t.x += dx; S.t.y += dy; }
  drawGraph();
});
const endDrag = () => {
  if (!drag) return;
  if (drag.r && !drag.moved) { S.sel = drag.r; if (innerWidth <= 960) setView('edit'); all(); }
  else if (drag.moved && (drag.p || drag.r)) persist();
  drag = null;
};
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('wheel', (e) => { e.preventDefault(); S.t.k = num(S.t.k * Math.exp(-e.deltaY * .0015), .3, 2.5, 1); drawGraph(); }, { passive: false });
const zoom = (f) => { S.t.k = num(S.t.k * f, .3, 2.5, 1); drawGraph(); };
$('#zin').onclick = () => zoom(1.2); $('#zout').onclick = () => zoom(1 / 1.2);
const fit = () => { const n = S.people.length; S.t = { x: n ? -S.people.reduce((s, p) => s + p.x, 0) / n : 0, y: n ? -S.people.reduce((s, p) => s + p.y, 0) / n : 0, k: 1 }; drawGraph(); };
$('#zfit').onclick = fit;
addEventListener('resize', drawGraph);
$('#modeSeg').onclick = (e) => { const m = e.target.dataset.m; if (!m) return; S.mode = m; $$('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.m === m)); drawGraph(); persist(); };

/* ---------- left panel ---------- */
function drawLeft() {
  $('#people').innerHTML = S.people.map((p) => `<li><input class="ghost" data-pid="${p.id}" value="${esc(p.name)}" maxlength="40" aria-label="Person name"><button class="x" data-delp="${p.id}" aria-label="Remove ${esc(p.name)}">×</button></li>`).join('') || '<li class="empty">Add at least two people to begin.</li>';
  const opts = S.people.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  const a = $('#selA'), b = $('#selB'), av = a.value, bv = b.value;
  a.innerHTML = opts; b.innerHTML = opts;
  if (av && P(av)) a.value = av;
  if (bv && P(bv)) b.value = bv; else if (S.people[1]) b.value = S.people[1].id;
  $('#selCtx').innerHTML = CTX.map((c) => `<option>${c}</option>`).join('');
  $('#rels').innerHTML = S.rels.map((r) => `<li><button class="rel ${r.id === S.sel ? 'on' : ''}" data-sel="${r.id}"><b>${esc(P(r.a).name)} & ${esc(P(r.b).name)}</b><small>${r.ctx}</small></button></li>`).join('') || '<li class="empty">No relationships yet.</li>';
  $$('#modeSeg button').forEach((x) => x.classList.toggle('on', x.dataset.m === S.mode));
}
$('#pform').onsubmit = (e) => {
  e.preventDefault(); const n = $('#pname').value.trim(); if (!n) return;
  if (S.people.length >= 200) return toast('That is the people limit');
  S.people.push({ id: uid(), name: n.slice(0, 40), x: (Math.random() - .5) * 420, y: (Math.random() - .5) * 260 });
  $('#pname').value = ''; all(); persist();
};
$('#people').addEventListener('change', (e) => { const id = e.target.dataset.pid; if (!id) return; P(id).name = e.target.value.trim().slice(0, 40) || 'Unnamed'; all(); persist(); });
$('#people').addEventListener('click', (e) => {
  const id = e.target.dataset.delp; if (!id) return;
  if (!confirm('Remove this person and their relationships?')) return;
  S.people = S.people.filter((p) => p.id !== id); S.rels = S.rels.filter((r) => r.a !== id && r.b !== id);
  if (!cur()) S.sel = S.rels[0] ? S.rels[0].id : null;
  all(); persist();
});
$('#cform').onsubmit = (e) => {
  e.preventDefault(); const a = $('#selA').value, b = $('#selB').value;
  if (!a || !b || a === b) return toast('Pick two different people');
  const n = S.rels.filter((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a)).length;
  const r = { id: uid(), a, b, ctx: $('#selCtx').value, ox: 0, oy: n ? (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 70 : 0, ia: zero(), ib: zero(), e: zero(), snaps: [] };
  S.rels.push(r); S.sel = r.id; S.who = 'ia'; all(); persist(); if (innerWidth <= 960) setView('edit');
};
$('#rels').addEventListener('click', (e) => { const b = e.target.closest('[data-sel]'); if (!b) return; S.sel = b.dataset.sel; all(); if (innerWidth <= 960) setView('edit'); });

/* ---------- inspector ---------- */
const bar = (v) => `<span class="mb">${DIMS.filter(([d]) => v[d] > 0).map(([d, , c]) => `<i style="flex:${v[d]};background:${c}"></i>`).join('')}</span>`;
function drawInsp() {
  const r = cur(), el = $('#insp');
  if (!r) { el.innerHTML = '<p class="empty">Create a relationship, then tap its centre dot to shape it.</p>'; return; }
  const A = P(r.a).name, B = P(r.b).name, v = r[S.who];
  const names = { ia: `${A} → it`, ib: `${B} → it`, e: 'Emergent' };
  el.innerHTML = `<h3>${esc(A)} & ${esc(B)}</h3>
  <label>Context<select data-ctx>${CTX.map((c) => `<option ${c === r.ctx ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
  <div class="sw" style="margin-top:14px">${['ia', 'ib', 'e'].map((k) => `<button data-who="${k}" class="${S.who === k ? 'on' : ''}" title="${esc(names[k])}">${esc(names[k])}</button>`).join('')}</div>
  ${S.who === 'e' ? '<p class="note">Set this yourself. It is not an average of the two sides.</p>' : `<p class="note">How ${esc(S.who === 'ia' ? A : B)} shows up in this relationship, as you see it.</p>`}
  ${DIMS.map(([k, n, c]) => `<label class="sl"><span><i style="background:${c}"></i>${n}</span><output>${Math.round(v[k] * 100)}%</output><input type="range" min="0" max="100" value="${Math.round(v[k] * 100)}" data-k="${k}" aria-label="${n}"></label>`).join('')}
  <h2>Timeline</h2>
  <div class="row"><input id="snapLabel" placeholder="Label, e.g. After the trip" maxlength="60"><button class="btn primary sm" data-snap>Save</button></div>
  ${[...r.snaps].reverse().map((s) => `<div class="snap"><div><span>${esc(s.label || 'Snapshot')}<br><small>${fmt(s.t)}</small></span><span><button data-rest="${s.id}">Restore</button><button data-dels="${s.id}">Delete</button></span></div>${bar(s.e)}</div>`).join('')}
  <h2>Danger zone</h2><button class="btn danger" data-delr>Delete this relationship</button>`;
}
const insp = $('#insp');
insp.addEventListener('input', (e) => {
  const k = e.target.dataset.k; if (!k) return;
  const r = cur(); r[S.who][k] = e.target.value / 100;
  e.target.closest('.sl').querySelector('output').textContent = e.target.value + '%';
  drawGraph(); persist();
});
insp.addEventListener('change', (e) => { if (e.target.matches('[data-ctx]')) { cur().ctx = e.target.value; all(); persist(); } });
insp.addEventListener('click', (e) => {
  const r = cur(), t = e.target.closest('button'); if (!r || !t) return;
  if (t.dataset.who) { S.who = t.dataset.who; drawInsp(); }
  else if ('snap' in t.dataset) { r.snaps.push({ id: uid(), t: Date.now(), label: $('#snapLabel').value.trim().slice(0, 60), ia: { ...r.ia }, ib: { ...r.ib }, e: { ...r.e } }); drawInsp(); persist(); toast('Snapshot saved'); }
  else if (t.dataset.rest) { const s = r.snaps.find((x) => x.id === t.dataset.rest); r.ia = { ...s.ia }; r.ib = { ...s.ib }; r.e = { ...s.e }; all(); persist(); toast('Restored'); }
  else if (t.dataset.dels) { r.snaps = r.snaps.filter((x) => x.id !== t.dataset.dels); drawInsp(); persist(); }
  else if ('delr' in t.dataset) { if (!confirm('Delete this relationship?')) return; S.rels = S.rels.filter((x) => x.id !== r.id); S.sel = S.rels[0] ? S.rels[0].id : null; all(); persist(); }
});

/* ---------- mobile views ---------- */
function setView(v) { $('#app').dataset.v = v; $$('.mnav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); requestAnimationFrame(drawGraph); }
$('.mnav').onclick = (e) => { const v = e.target.dataset.v; if (v) setView(v); };

/* ---------- auth ---------- */
let mode = 'login';
$$('.tabs button').forEach((b) => b.onclick = () => {
  mode = b.dataset.mode; $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  $('#asubmit').textContent = mode === 'login' ? 'Log in' : 'Create account';
  $('#apass').autocomplete = mode === 'login' ? 'current-password' : 'new-password'; $('#aerr').textContent = '';
});
$('#aform').onsubmit = async (e) => {
  e.preventDefault(); $('#aerr').textContent = ''; $('#asubmit').disabled = true;
  try { const { user } = await api('POST', mode === 'login' ? '/login' : '/register', { email: $('#aemail').value, password: $('#apass').value }); $('#apass').value = ''; await enter(user); }
  catch (err) { $('#aerr').textContent = err.message; }
  $('#asubmit').disabled = false;
};
async function enter(user) {
  S.me = user;
  const { data } = await api('GET', '/graph');
  load(data || starter());
  $('#adminBtn').hidden = user.role !== 'admin'; $('#sv').textContent = '';
  show('app'); setView('graph'); fit(); all(); if (!data) persist();
}
async function logout() { try { await api('POST', '/logout'); } catch {} S.me = null; $('#dAcc').close(); show('auth'); }

/* ---------- dialogs ---------- */
$$('[data-close]').forEach((b) => b.onclick = () => b.closest('dialog').close());
$('#fbBtn').onclick = () => { rating = 0; $$('.rate button').forEach((b) => b.classList.remove('on')); $('#fbMsg').value = ''; $('#dFb').showModal(); };
$('.rate').onclick = (e) => { const r = e.target.dataset.r; if (!r) return; rating = +r; $$('.rate button').forEach((b) => b.classList.toggle('on', b.dataset.r === r)); };
$('#fbForm').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', '/feedback', { message: $('#fbMsg').value, rating }); $('#dFb').close(); toast('Thank you, sent'); } catch (err) { toast(err.message); } };
$('#accBtn').onclick = () => { $('#accEmail').textContent = S.me.email; $('#delPass').value = ''; $('#dAcc').showModal(); };
$('#outBtn').onclick = logout;
$('#expJson').onclick = () => dl('darm-map.json', 'application/json', JSON.stringify({ v: 1, people: S.people, rels: S.rels, mode: S.mode }, null, 2));
$('#expSvg').onclick = () => {
  if (!S.people.length) return toast('Nothing to export yet');
  const xs = S.people.map((p) => p.x), ys = S.people.map((p) => p.y), pad = 110;
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
  const css = '.node circle{fill:#1a1b22;stroke:#ffffff33;stroke-width:1.5}.ini{fill:#ececf3;font:600 16px sans-serif;text-anchor:middle}.lbl,.ctx{fill:#b9b9c8;font:500 12px sans-serif;text-anchor:middle}.ring{fill:none;stroke:#fff;stroke-opacity:.5;stroke-dasharray:3 4}';
  dl('darm-map.svg', 'image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${w}" height="${h}"><style>${css}</style><rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#0b0c10"/>${G.innerHTML}</svg>`);
};
$('#impFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { if (f.size > 1e6) throw new Error('File is too big'); const d = clean(JSON.parse(await f.text())); if (!d.people.length) throw new Error('No people found in that file'); if (!confirm('This replaces your current map. Continue?')) return; load(d); fit(); all(); persist(); $('#dAcc').close(); toast('Imported'); }
  catch (err) { toast(err.message.startsWith('Unexpected') ? 'That is not a valid map file' : err.message); }
};
$('#delBtn').onclick = async () => {
  if (!confirm('Delete your account and all maps forever?')) return;
  try { await api('DELETE', '/account', { password: $('#delPass').value }); $('#dAcc').close(); show('auth'); toast('Account deleted'); } catch (err) { toast(err.message); }
};
$('#adminBtn').onclick = async () => {
  $('#adminBody').innerHTML = '<p class="fine">Loading…</p>'; $('#dAdmin').showModal();
  try {
    const [s, f] = await Promise.all([api('GET', '/admin/stats'), api('GET', '/admin/feedback')]);
    $('#adminBody').innerHTML = `<div class="stats">${[['Users', s.users], ['New (7d)', s.new_week], ['Maps', s.maps], ['Feedback', s.feedback], ['Avg rating', s.avg_rating ?? '–']].map(([n, v]) => `<div class="stat"><b>${v}</b><span>${n}</span></div>`).join('')}</div>
    ${f.items.map((i) => `<article class="fb"><small>${i.rating ? i.rating + '/5 · ' : ''}${esc(i.email || 'unknown')} · ${fmt(i.created_at)}</small><p>${esc(i.message)}</p><button class="btn ghost sm" data-fdel="${i.id}">Delete</button></article>`).join('') || '<p class="fine">No feedback yet.</p>'}`;
  } catch (err) { $('#adminBody').innerHTML = `<p class="err">${esc(err.message)}</p>`; }
};
$('#adminBody').onclick = async (e) => { const id = e.target.dataset.fdel; if (!id) return; try { await api('DELETE', '/admin/feedback/' + id); $('#adminBtn').click(); } catch (err) { toast(err.message); } };

/* ---------- start ---------- */
(async () => { try { const { user } = await api('GET', '/me'); await enter(user); } catch { show('auth'); } })();
})();
