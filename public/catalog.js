import { $, esc, money, amount, request, toast, safe, colorFor } from '/lib.js';
import { UNITS } from '/units.js';

const state = {
  products: [],
  categories: [],
  category: null,
  user: null,
  cart: JSON.parse(localStorage.getItem('cart') || '[]'), // [{ id, qty }]
};

const sheet = $('#sheet');
const byId = (id) => state.products.find((p) => p.id === id);
const stepFor = (p) => UNITS[p.unit].step;
const saveCart = () => localStorage.setItem('cart', JSON.stringify(state.cart));

function openSheet(html) {
  sheet.innerHTML = `<button class="close" aria-label="Cerrar">×</button>${html}`;
  $('.close', sheet).onclick = () => sheet.close();
  if (!sheet.open) sheet.showModal();
}
sheet.addEventListener('click', (e) => e.target === sheet && sheet.close()); // tocar fuera cierra

function stepper(value, step, attrs = '') {
  return `<span class="stepper"><button type="button" data-step="-1" ${attrs}>−</button>
    <input type="number" inputmode="decimal" min="0" step="any" value="${value}" ${attrs}>
    <button type="button" data-step="1" ${attrs}>+</button></span>`;
}
// Conecta los botones +/− de un stepper con su input.
function wireStepper(root, step, onChange) {
  const input = $('input', root);
  root.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
    const v = Math.max(0, Math.round((parseFloat(input.value || 0) + step * +b.dataset.step) * 1000) / 1000);
    input.value = v;
    onChange(v);
  }));
  input.onchange = () => onChange(Math.max(0, parseFloat(input.value) || 0));
}

// ---------- catálogo ----------
function cardHtml(p) {
  const promo = p.promos[0];
  return `<button class="pcard ${p.available ? '' : 'off'}" data-id="${p.id}">
    <div class="ph" style="background:${colorFor(p.category ?? p.name)}">${esc(p.name[0]?.toUpperCase())}
      ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
      ${!p.available ? '<span class="badge gray">Sin stock</span>' : promo ? `<span class="badge">${esc(promo.label)}</span>` : ''}</div>
    <div class="info"><span class="name">${esc(p.name)}</span>
      <span class="price">${p.price_now < p.price ? `<s>${money(p.price)}</s>` : ''}${money(p.price_now)}</span>
      ${p.unit !== 'u' ? `<span class="muted">por ${esc(p.unit)}</span>` : ''}</div></button>`;
}

function drawGrid() {
  const t = $('#q').value.trim().toLowerCase();
  const list = state.products.filter((p) =>
    (!state.category || p.category_id === state.category) && (!t || p.name.toLowerCase().includes(t)));
  $('#grid').innerHTML = list.map(cardHtml).join('') || '<p class="empty">No encontramos productos.</p>';
}

function drawChips() {
  $('#chips').innerHTML = [{ id: null, name: 'Todo' }, ...state.categories]
    .map((c) => `<button data-cat="${c.id ?? ''}" class="${state.category === c.id ? 'on' : ''}">${esc(c.name)}</button>`).join('');
}

$('#chips').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.category = b.dataset.cat ? +b.dataset.cat : null;
  drawChips();
  drawGrid();
};
$('#q').oninput = drawGrid;
$('#grid').onclick = (e) => {
  const b = e.target.closest('.pcard');
  if (b) showProduct(byId(+b.dataset.id));
};

function showProduct(p) {
  const step = stepFor(p);
  let qty = UNITS[p.unit].start;
  openSheet(`${p.image_url ? `<img class="sheet-img" src="${esc(p.image_url)}" alt="${esc(p.name)}">` : ''}
    <h2>${esc(p.name)}</h2>
    <div class="muted">${esc(p.category ?? '')}</div>
    <p class="price" style="font-size:1.4rem">${p.price_now < p.price ? `<s>${money(p.price)}</s>` : ''}${money(p.price_now)}
      ${p.unit !== 'u' ? `<span class="muted">por ${esc(p.unit)}</span>` : ''}</p>
    ${p.promos.length ? `<ul class="promo-list">${p.promos.map((x) => `<li>🏷 ${esc(x.label)}</li>`).join('')}</ul>` : ''}
    ${p.available
      ? `<div class="row between" style="margin-top:1rem"><span id="st">${stepper(qty, step)}${p.unit !== 'u' ? ` ${p.unit}` : ''}</span>
          <button class="btn" id="add">Agregar</button></div>`
      : '<p class="tag warn">Sin stock por ahora</p>'}`);
  if (!p.available) return;
  wireStepper($('#st', sheet), step, (v) => (qty = v));
  $('#add', sheet).onclick = () => {
    if (!(qty > 0)) return;
    const line = state.cart.find((l) => l.id === p.id);
    line ? (line.qty = Math.round((line.qty + qty) * 1000) / 1000) : state.cart.push({ id: p.id, qty });
    saveCart();
    sheet.close();
    toast(`${p.name} agregado`);
    drawCartBar();
  };
}

// ---------- carrito ----------
async function drawCartBar() {
  const bar = $('#cartBar');
  if (!state.cart.length) { bar.hidden = true; return; }
  const q = await safe(() => request('POST', '/api/public/quote', { items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })) }));
  if (!q) return;
  bar.hidden = false;
  bar.innerHTML = `<span>🛒 Ver pedido (${state.cart.length})</span><span>${money(q.total)}</span>`;
}
$('#cartBar').onclick = () => showCart();

async function showCart() {
  if (!state.cart.length) { sheet.close(); return drawCartBar(); }
  const q = await safe(() => request('POST', '/api/public/quote', { items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })) }));
  if (!q) return;
  openSheet(`<h2>Tu pedido</h2>
    ${q.items.map((it, i) => `<div class="cart-line" data-i="${i}">
      <div><b>${esc(it.name)}</b><div class="muted">${money(it.unit_price)} ${it.unit === 'u' ? 'c/u' : `por ${it.unit}`}</div>
        ${it.promo_name ? `<div class="promo">🏷 ${esc(it.promo_name)} −${money(it.discount)}</div>` : ''}</div>
      <div style="text-align:right">${stepper(it.qty, stepFor(byId(it.product_id)), `data-line="${i}"`)}${it.unit !== 'u' ? ` ${it.unit}` : ''}
        <div><b>${money(it.gross - it.discount)}</b></div></div></div>`).join('')}
    ${q.discount ? `<p class="muted" style="text-align:right">Ahorrás ${money(q.discount)}</p>` : ''}
    <div class="total">${money(q.total)}</div>
    <p class="muted">Reservás online y pagás al retirar en el local.</p>
    <button class="btn big" id="reserve">Reservar</button>`);
  sheet.querySelectorAll('.cart-line').forEach((el) => {
    const i = +el.dataset.i;
    wireStepper($('.stepper', el), stepFor(byId(state.cart[i].id)), (v) => {
      v > 0 ? (state.cart[i].qty = v) : state.cart.splice(i, 1);
      saveCart();
      drawCartBar();
      showCart();
    });
  });
  $('#reserve', sheet).onclick = () => (state.user ? reserve() : showAccount('Para reservar, ingresá o creá tu cuenta.'));
}

const fmtDate = (s) => new Date(s.replace(' ', 'T')).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
const STATUS = {
  pendiente: ['Pendiente: la estamos preparando', ''],
  lista: ['¡Lista para retirar!', 'ok'],
  entregada: ['Entregada', ''],
  cancelada: ['Cancelada', 'warn'],
  vencida: ['Vencida', 'warn'],
};

async function reserve() {
  const btn = $('#reserve', sheet);
  btn.disabled = true;
  try {
    const o = await request('POST', '/api/me/orders', { items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })) });
    state.cart = [];
    saveCart();
    drawCartBar();
    state.products = await request('GET', '/api/public/products');
    drawGrid();
    openSheet(`<h2>¡Reserva #${o.id} confirmada! 🎉</h2>
      <p>Total a pagar en el local: <b>${money(o.total)}</b></p>
      <p class="muted">Te la guardamos hasta el <b>${esc(fmtDate(o.expires_at))}</b>. Te avisamos cuando esté lista para retirar.</p>
      <button class="btn big" id="ok">Seguir mirando</button>`);
    $('#ok', sheet).onclick = () => sheet.close();
  } catch (e) {
    btn.disabled = false;
    if (e.status === 401) { state.user = null; drawAccountButton(); return showAccount('Tu sesión se cerró. Ingresá de nuevo para reservar.'); }
    toast(e.message, true);
  }
}

async function drawMyOrders(box) {
  const orders = await safe(() => request('GET', '/api/me/orders'));
  if (!orders) return;
  box.innerHTML = `<h3>Mis reservas</h3>${orders.map((o) => {
    const [label, cls] = STATUS[o.status];
    const open = o.status === 'pendiente' || o.status === 'lista';
    return `<div class="card"><div class="row between"><b>#${o.id}</b><span class="tag ${cls}">${label}</span></div>
      <div class="muted">${o.items.map((i) => `${esc(i.name)} ×${amount(i.qty, i.unit)}`).join(', ')}</div>
      <div class="row between"><b>${money(o.total)}</b>${open ? `<span class="muted">hasta el ${esc(fmtDate(o.expires_at))}</span>` : ''}</div>
      ${open ? `<button class="link" data-cancel="${o.id}">Cancelar reserva</button>` : ''}</div>`;
  }).join('') || '<p class="muted">Todavía no hiciste reservas.</p>'}`;
  box.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => {
    if (!confirm('¿Cancelar esta reserva?')) return;
    safe(async () => {
      await request('POST', `/api/me/orders/${b.dataset.cancel}/cancel`, {});
      toast('Reserva cancelada');
      state.products = await request('GET', '/api/public/products');
      drawGrid();
      drawMyOrders(box);
    });
  }));
}

// ---------- cuenta ----------
function drawAccountButton() {
  $('#accountName').textContent = state.user ? state.user.name.split(' ')[0] : 'Ingresar';
}
$('#account').onclick = () => showAccount();

function showAccount(message = '', tab = 'login') {
  if (state.user) {
    openSheet(`<h2>Hola, ${esc(state.user.name)}</h2><p class="muted">${esc(state.user.email)}</p>
      <div id="accountExtra"><p class="muted">Cargando reservas…</p></div>
      <button class="btn secondary" id="logout" style="width:100%">Cerrar sesión</button>`);
    drawMyOrders($('#accountExtra', sheet));
    $('#logout', sheet).onclick = () => safe(async () => {
      await request('POST', '/api/auth/logout', {});
      state.user = null;
      drawAccountButton();
      sheet.close();
      toast('Sesión cerrada');
    });
    return;
  }
  const isLogin = tab === 'login';
  openSheet(`<h2>Mi cuenta</h2>${message ? `<p class="tag">${esc(message)}</p>` : ''}
    <div class="tabs"><button data-tab="login" class="${isLogin ? 'on' : ''}">Ingresar</button>
      <button data-tab="register" class="${isLogin ? '' : 'on'}">Crear cuenta</button></div>
    <form id="authForm">
      ${isLogin ? '' : `<label>Nombre y apellido<input name="name" autocomplete="name" required></label>
        <label>Celular (para avisarte cuando esté listo)<input name="phone" type="tel" autocomplete="tel" inputmode="tel"></label>`}
      <label>Email<input name="email" type="email" autocomplete="${isLogin ? 'username' : 'email'}" required></label>
      <label>Contraseña${isLogin ? '' : ' (mínimo 8 caracteres)'}<input name="password" type="password" minlength="${isLogin ? 1 : 8}"
        autocomplete="${isLogin ? 'current-password' : 'new-password'}" required></label>
      <button class="btn" style="width:100%">${isLogin ? 'Ingresar' : 'Crear cuenta'}</button>
      ${isLogin ? '<p class="muted">¿Olvidaste tu contraseña? Pedila en el local y te damos una nueva.</p>' : ''}
    </form>`);
  sheet.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => showAccount(message, b.dataset.tab)));
  $('#authForm', sheet).onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      state.user = await request('POST', `/api/auth/${isLogin ? 'login' : 'register'}`, Object.fromEntries(new FormData(e.target)));
      drawAccountButton();
      toast(`¡Hola, ${state.user.name.split(' ')[0]}!`);
      state.cart.length ? showCart() : sheet.close();
    });
  };
}

// ---------- inicio ----------
async function init() {
  const [products, categories, me] = await Promise.all([
    request('GET', '/api/public/products'),
    request('GET', '/api/public/categories'),
    request('GET', '/api/auth/me'),
  ]);
  Object.assign(state, { products, categories, user: me.user });
  // Descarta del carrito guardado lo que ya no está disponible.
  state.cart = state.cart.filter((l) => byId(l.id)?.available && l.qty > 0);
  saveCart();
  drawAccountButton();
  drawChips();
  drawGrid();
  drawCartBar();
}
safe(init);
