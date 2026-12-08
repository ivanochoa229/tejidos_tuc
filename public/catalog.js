import { $, esc, money, amount, request, toast, safe, hueFor, uploadImage, matcher, splitAddress, addressText } from '/lib.js';
import { UNITS } from '/units.js';
import { icon } from '/icons.js';

const state = {
  products: [],
  categories: [],
  category: null,
  user: null,
  cart: JSON.parse(localStorage.getItem('cart') || '[]'), // [{ id, qty }]
  delivery: 'retiro', // 'retiro' o 'envio'
  address: null, // dirección escrita para este pedido (null: la del perfil)
};

const sheet = $('#sheet');
const byId = (id) => state.products.find((p) => p.id === id);
const stepFor = (p) => UNITS[p.unit].step;
const saveCart = () => localStorage.setItem('cart', JSON.stringify(state.cart));
const perUnit = (unit) => (unit === 'u' ? '' : `<span class="unit">por ${esc(unit)}</span>`);
const priceHtml = (p, cls = '') => {
  const deal = p.price_now < p.price;
  return `<span class="price ${cls} ${deal ? 'deal' : ''}">${deal ? `<s>${money(p.price)}</s>` : ''}${money(p.price_now)}${perUnit(p.unit)}</span>`;
};
const initial = (p) => esc(p.name.trim()[0]?.toUpperCase() ?? '');

function openSheet(html) {
  sheet.innerHTML = `<button class="icon-btn close" aria-label="Cerrar">${icon('x')}</button>${html}`;
  $('.close', sheet).onclick = () => sheet.close();
  if (!sheet.open) sheet.showModal();
  document.activeElement?.blur(); // sin anillo de foco al abrir con el dedo
  sheet.scrollTop = 0;
}
sheet.addEventListener('click', (e) => e.target === sheet && sheet.close()); // tocar fuera cierra

// Confirmación con la estética de la página (en vez del confirm() del navegador). Es un diálogo
// aparte, para poder abrirse encima de la hoja sin perder lo que muestra. Devuelve true o false.
const confirmEl = document.body.appendChild(document.createElement('dialog'));
confirmEl.addEventListener('click', (e) => e.target === confirmEl && confirmEl.close());
function confirmDlg({ title, body = '', ok = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    confirmEl.innerHTML = `<button class="icon-btn dlg-close" aria-label="Cerrar">${icon('x')}</button><h2>${esc(title)}</h2>${body}
      <div class="form-actions"><button type="button" class="btn secondary" data-no>Volver</button>
        <button type="button" class="btn ${danger ? 'danger' : ''}" data-yes>${ok}</button></div>`;
    $('.dlg-close', confirmEl).onclick = $('[data-no]', confirmEl).onclick = () => confirmEl.close();
    $('[data-yes]', confirmEl).onclick = () => { result = true; confirmEl.close(); };
    confirmEl.addEventListener('close', () => resolve(result), { once: true });
    confirmEl.showModal();
    document.activeElement?.blur();
  });
}

// Campo de texto (no type="number"): con el teclado en español el celular pone coma ("1,5")
// y muchos navegadores leen ese valor como vacío en un campo numérico.
const parseQty = (v) => Math.max(0, parseFloat(String(v).trim().replace(',', '.')) || 0);
const fmtQty = (n) => String(Math.round(n * 1000) / 1000).replace('.', ',');

function stepper(value, attrs = '', cls = '') {
  return `<span class="stepper ${cls}"><button type="button" data-step="-1" aria-label="Menos" ${attrs}>${icon('minus')}</button>
    <input type="text" inputmode="decimal" autocomplete="off" value="${fmtQty(value)}" aria-label="Cantidad" ${attrs}>
    <button type="button" data-step="1" aria-label="Más" ${attrs}>${icon('plus')}</button></span>`;
}
// Conecta los botones +/− de un stepper con su input.
function wireStepper(root, step, onChange) {
  const input = $('input', root);
  root.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => {
    const v = Math.max(0, Math.round((parseQty(input.value) + step * +b.dataset.step) * 1000) / 1000);
    input.value = fmtQty(v);
    onChange(v);
  }));
  input.onchange = () => onChange(parseQty(input.value));
}

// ---------- catálogo ----------
function cardHtml(p) {
  const promo = p.promos[0];
  return `<button class="pcard ${p.available ? '' : 'off'}" data-id="${p.id}" style="--h:${hueFor(p.category ?? p.name)}">
    <div class="ph">${initial(p)}
      ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
      ${!p.available ? '<span class="badge gray">Sin stock</span>' : promo ? `<span class="badge">${esc(promo.label)}</span>` : ''}</div>
    <div class="info"><span class="name">${esc(p.name)}</span>
      <div class="bottom">${priceHtml(p)}${p.available ? `<span class="add">${icon('plus')}</span>` : ''}</div></div></button>`;
}

function drawGrid() {
  const match = matcher($('#q').value);
  const list = state.products.filter((p) => (!state.category || p.category_id === state.category) && match(p.name));
  $('#grid').innerHTML = list.map(cardHtml).join('') ||
    `<div class="empty empty-state">${icon('search')}<p><b>No encontramos productos</b></p><p>Probá con otra palabra o categoría.</p></div>`;
}

function drawChips() {
  $('#chips').innerHTML = [{ id: null, name: 'Todo' }, ...state.categories]
    .map((c) => `<button data-cat="${c.id ?? ''}" class="${state.category === c.id ? 'on' : ''}" aria-pressed="${state.category === c.id}">${esc(c.name)}</button>`).join('');
}

$('#chips').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.category = b.dataset.cat ? +b.dataset.cat : null;
  drawChips();
  drawGrid();
};
$('#q').oninput = drawGrid;
$('#q').onkeydown = (e) => e.key === 'Enter' && e.target.blur(); // cierra el teclado del celular
$('#grid').onclick = (e) => {
  const b = e.target.closest('.pcard');
  if (b) showProduct(byId(+b.dataset.id));
};
// Borde inferior en los filtros cuando quedan fijos arriba.
new IntersectionObserver(([e]) => $('#filters').classList.toggle('stuck', e.intersectionRatio < 1), { threshold: 1, rootMargin: '-1px 0px 0px 0px' })
  .observe($('#filters'));

function showProduct(p) {
  const step = stepFor(p);
  let qty = UNITS[p.unit].start;
  openSheet(`${p.image_url ? `<img class="sheet-img" src="${esc(p.image_url)}" alt="${esc(p.name)}">`
      : `<div class="sheet-ph" style="--h:${hueFor(p.category ?? p.name)}">${initial(p)}</div>`}
    ${p.category ? `<p class="eyebrow">${esc(p.category)}</p>` : ''}
    <h2 class="title">${esc(p.name)}</h2>
    ${priceHtml(p, 'lg')}
    ${p.promos.length ? `<ul class="promo-list">${p.promos.map((x) => `<li>${icon('tag')}${esc(x.label)}</li>`).join('')}</ul>` : ''}
    ${p.available
      ? `<div class="buy-row"><span class="qty-wrap" id="st">${stepper(qty)}${p.unit !== 'u' ? esc(p.unit) : ''}</span>
          <button class="btn" id="add">${icon('plus')}Agregar</button></div>`
      : `<p class="notice warn">${icon('alert')}Sin stock por ahora</p>`}`);
  if (!p.available) return;
  wireStepper($('#st', sheet), step, (v) => (qty = v));
  $('#add', sheet).onclick = () => {
    qty = parseQty($('#st input', sheet).value); // por si el change del input todavía no llegó
    if (!(qty > 0)) return toast('Indicá una cantidad', true);
    const line = state.cart.find((l) => l.id === p.id);
    line ? (line.qty = Math.round((line.qty + qty) * 1000) / 1000) : state.cart.push({ id: p.id, qty });
    saveCart();
    sheet.close();
    toast(`${p.name} agregado al pedido`);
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
  const n = state.cart.length;
  bar.innerHTML = `<span class="ic">${icon('bag')}<span class="count">${n}</span></span>
    <span class="lbl"><small>${n} ${n === 1 ? 'producto' : 'productos'}</small><b>Ver pedido</b></span>
    <span class="tot">${money(q.total)}${icon('chevron')}</span>`;
}
$('#cartBar').onclick = () => showCart();

async function showCart() {
  if (!state.cart.length) { sheet.close(); return drawCartBar(); }
  const q = await safe(() => request('POST', '/api/public/quote', { items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })) }));
  if (!q) return;
  openSheet(`<h2>Tu pedido</h2>
    ${q.items.map((it, i) => `<div class="cart-line" data-i="${i}">
      <div class="info"><b>${esc(it.name)}</b><span class="muted">${money(it.unit_price)} ${it.unit === 'u' ? 'c/u' : `por ${esc(it.unit)}`}</span>
        ${it.promo_name ? `<div class="promo">${icon('tag')}${esc(it.promo_name)} −${money(it.discount)}</div>` : ''}</div>
      <div class="amt">${money(it.gross - it.discount)}</div>
      <span class="qty-wrap">${stepper(it.qty, `data-line="${i}"`, 'sm')}${it.unit !== 'u' ? esc(it.unit) : ''}</span></div>`).join('')}
    <div class="summary">
      ${q.discount ? `<div class="kv"><span>Subtotal</span><span>${money(q.subtotal ?? q.total + q.discount)}</span></div>
        <div class="kv save"><span>Ahorrás</span><span>−${money(q.discount)}</span></div>` : ''}
      <div class="kv tot"><span>Total</span><b>${money(q.total)}</b></div>
    </div>
    ${deliveryHtml()}
    <button class="btn big" id="reserve">Reservar pedido</button>`);
  wireDelivery();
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

// Retiro en el local o envío a domicilio. La dirección se completa con la del perfil.
const shipping = () => state.delivery === 'envio';
const draftAddress = () => state.address ?? state.user?.address ?? '';
// Campo de dirección con el instructivo para copiarla de Google Maps (sin usar la API de Google).
function addressField({ label, name = '', id = '', value = '' }) {
  return `<label>${label}<textarea ${name ? `name="${name}"` : ''} ${id ? `id="${id}"` : ''} rows="3" maxlength="300"
      autocomplete="street-address" placeholder="Calle y número, barrio, ciudad. O pegá la ubicación de Google Maps.">${esc(value)}</textarea></label>
    <p class="addr-ok" hidden></p>
    <details class="maps-help"><summary>${icon('pin')}¿Cómo copio mi ubicación de Google Maps?</summary>
      <ol><li>Abrí <b>Google Maps</b> y buscá tu dirección. También podés mantener presionado sobre tu casa hasta que aparezca un pin rojo.</li>
        <li>Abajo, tocá <b>Compartir</b>. Si no lo ves, deslizá hacia arriba el cuadro con la dirección.</li>
        <li>Elegí <b>Copiar</b>.</li>
        <li>Volvé acá, mantené presionado el campo de la dirección y tocá <b>Pegar</b>.</li></ol>
      <p class="muted">Se pega la dirección con un enlace al mapa, así sabemos exactamente dónde queda.
        Si se pega solo el enlace, escribí también la calle y el número. Agregá piso, departamento o alguna referencia si hace falta.</p></details>`;
}
// Avisa cuando lo escrito trae un enlace de Google Maps. Si es solo el enlace (compartir la ubicación
// o un pin trae coordenadas, no la dirección), pide la calle y el número. onInput recibe el texto en cada cambio.
function wireAddress(textarea, onInput = () => {}) {
  const note = textarea.closest('label').nextElementSibling;
  const show = () => {
    const { text, url } = splitAddress(textarea.value);
    note.hidden = !url;
    note.classList.toggle('warn', !!url && !text);
    note.innerHTML = !url ? '' : text ? `${icon('check')}Ubicación de Google Maps agregada`
      : `${icon('alert')}<span>Ubicación agregada. Escribí también la calle y el número (y piso o timbre si hace falta).</span>`;
  };
  textarea.addEventListener('input', () => { show(); onInput(textarea.value); });
  show();
}

function deliveryHtml() {
  return `<div class="tabs delivery" role="radiogroup" aria-label="Entrega">
      <button type="button" role="radio" data-delivery="retiro" class="${shipping() ? '' : 'on'}" aria-checked="${!shipping()}">${icon('bag')}Retiro en el local</button>
      <button type="button" role="radio" data-delivery="envio" class="${shipping() ? 'on' : ''}" aria-checked="${shipping()}">${icon('truck')}Envío a domicilio</button></div>
    ${shipping()
      ? `${addressField({ label: 'Dirección de envío', id: 'address', value: draftAddress() })}
        <p class="pickup-note">${icon('truck')}<span>Pagás al recibir. El costo del envío te lo confirmamos por WhatsApp.</span></p>`
      : `<p class="pickup-note">${icon('clock')}<span>Reservás online y pagás al retirar en el local.</span></p>`}`;
}
function wireDelivery() {
  sheet.querySelectorAll('[data-delivery]').forEach((b) => (b.onclick = () => {
    state.delivery = b.dataset.delivery;
    showCart();
  }));
  const addr = $('#address', sheet);
  if (addr) wireAddress(addr, (v) => (state.address = v));
}

const fmtDate = (s) => new Date(s.replace(' ', 'T')).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
const STATUS = {
  pendiente: ['Preparando', 'pending'],
  lista: ['Lista para retirar', 'ok'], // con envío: 'Lista para enviar'
  entregada: ['Entregada', ''],
  cancelada: ['Cancelada', 'warn'],
  vencida: ['Vencida', 'warn'],
};

async function reserve() {
  const btn = $('#reserve', sheet);
  const address = shipping() ? draftAddress().trim() : null;
  if (shipping() && !splitAddress(address).text) {
    $('#address', sheet).focus();
    return toast(address ? 'Escribí también la calle y el número' : 'Indicá la dirección de envío', true);
  }
  btn.disabled = true;
  try {
    const o = await request('POST', '/api/me/orders', {
      items: state.cart.map((l) => ({ product_id: l.id, qty: l.qty })), delivery: state.delivery, address,
    });
    if (!state.user.address && o.address) state.user.address = o.address; // quedó guardada en el perfil
    state.address = null;
    state.cart = [];
    saveCart();
    drawCartBar();
    state.products = await request('GET', '/api/public/products');
    drawGrid();
    openSheet(`<div class="done"><div class="mark">${icon('check')}</div>
      <p class="eyebrow">Reserva #${o.id}</p>
      <h2>¡Listo, la reservamos!</h2>
      <p class="muted">${o.delivery === 'envio' ? 'Total a pagar al recibir, más el envío' : 'Total a pagar en el local'}</p>
      <div class="big-total">${money(o.total)}</div>
      ${o.delivery === 'envio'
        ? `<p class="pickup-note">${icon('truck')}<span>Te la enviamos a <b>${esc(addressText(o.address))}</b>. Te avisamos por WhatsApp cuando esté lista, con el costo del envío.</span></p>`
        : `<p class="pickup-note">${icon('clock')}<span>Te la guardamos hasta el <b>${esc(fmtDate(o.expires_at))}</b>. Te avisamos cuando esté lista para retirar.</span></p>`}
      <button class="btn big" id="ok">Seguir mirando</button></div>`);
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
    const envio = o.delivery === 'envio';
    return `<div class="order-card"><div class="row between"><b>Reserva #${o.id}</b>
        <span class="tag ${cls}">${envio && o.status === 'lista' ? 'Lista para enviar' : label}</span></div>
      <p class="order-delivery">${envio ? `${icon('truck')}<span>Envío a ${esc(addressText(o.address))}</span>` : `${icon('bag')}<span>Retiro en el local</span>`}</p>
      <p class="muted">${o.items.map((i) => `${esc(i.name)} ×${amount(i.qty, i.unit)}`).join(' · ')}${o.shipping ? ` · Envío ${money(o.shipping)}` : ''}</p>
      <div class="foot"><b>${money(o.total + (o.shipping ?? 0))}</b>${open ? `<span class="muted">hasta el ${esc(fmtDate(o.expires_at))}</span>` : ''}</div>
      ${open ? `<div class="order-links">${envio ? `<button class="link" data-address="${o.id}">${icon('pin')}Cambiar dirección</button>` : ''}
        <button class="link danger" data-cancel="${o.id}">Cancelar reserva</button></div>` : ''}</div>`;
  }).join('') || `<div class="empty-state">${icon('package')}<p>Todavía no hiciste reservas.</p></div>`}`;
  box.querySelectorAll('[data-address]').forEach((b) => (b.onclick = () => editOrderAddress(orders.find((o) => o.id === +b.dataset.address))));
  box.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => {
    const o = orders.find((x) => x.id === +b.dataset.cancel);
    safe(async () => {
      const yes = await confirmDlg({
        title: `¿Cancelar la reserva #${o.id}?`, ok: 'Sí, cancelar', danger: true,
        body: `<p class="muted">${o.items.map((i) => `${esc(i.name)} ×${amount(i.qty, i.unit)}`).join(' · ')}</p>
          <p class="muted">Los productos vuelven a quedar disponibles y, si querés, podés hacer una reserva nueva.</p>`,
      });
      if (!yes) return;
      await request('POST', `/api/me/orders/${o.id}/cancel`, {});
      toast('Reserva cancelada');
      state.products = await request('GET', '/api/public/products');
      drawGrid();
      drawMyOrders(box);
    });
  }));
}

// Cambiar la dirección de una reserva con envío que todavía no se entregó. No cambia la del perfil.
function editOrderAddress(o) {
  openSheet(`<h2>Dirección de la reserva #${o.id}</h2>
    <form id="addrForm">
      ${addressField({ label: 'Dirección de envío', name: 'address', value: o.address ?? '' })}
      ${o.status === 'lista' || o.shipping ? `<p class="pickup-note">${icon('alert')}<span>Si ya te avisamos el costo del envío, puede cambiar con la dirección nueva.</span></p>` : ''}
      <button class="btn big">Guardar dirección</button>
      <button type="button" class="btn secondary block" id="back">Volver</button>
    </form>`);
  const form = $('#addrForm', sheet);
  wireAddress(form.address);
  $('#back', sheet).onclick = () => showAccount();
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!splitAddress(form.address.value).text) {
      form.address.focus();
      return toast(form.address.value.trim() ? 'Escribí también la calle y el número' : 'Indicá la dirección de envío', true);
    }
    const btn = $('.btn.big', form);
    btn.disabled = true;
    safe(async () => {
      await request('PUT', `/api/me/orders/${o.id}/address`, { address: form.address.value });
      toast('Dirección actualizada');
      showAccount();
    }).finally(() => (btn.disabled = false));
  };
}

// ---------- cuenta ----------
const firstName = (u) => u.name.split(' ')[0];
// Foto de perfil, o la inicial del nombre si no tiene.
const avatarHtml = (u, cls = '') => u.avatar_url
  ? `<img class="avatar ${cls}" src="${esc(u.avatar_url)}" alt="">`
  : `<span class="avatar ${cls}">${esc(u.name.trim()[0]?.toUpperCase() ?? '')}</span>`;

function drawAccountButton() {
  $('#accountName').textContent = state.user ? firstName(state.user) : 'Ingresar';
  $('#account').classList.toggle('in', !!state.user);
  $('#accountIcon').innerHTML = state.user?.avatar_url ? avatarHtml(state.user, 'xs') : icon('user');
}
$('#account').onclick = () => showAccount();

function showAccount(message = '', tab = 'login') {
  if (state.user) {
    const u = state.user;
    openSheet(`<button class="profile" id="toProfile" aria-label="Mi perfil">${avatarHtml(u)}
        <div><h2>${esc(u.name)}</h2><p class="muted">${esc(u.email)}${u.phone ? ` · ${esc(u.phone)}` : ''}</p>
          ${u.address ? `<p class="muted">${esc(addressText(u.address))}</p>` : ''}
          <span class="link-text">${icon('edit')}Mi perfil</span></div></button>
      ${u.role === 'admin' ? `<a class="btn block" href="/">${icon('package')}Ir al panel</a>` : ''}
      <div id="accountExtra" class="orders"><p class="muted">Cargando reservas…</p></div>
      <button class="btn secondary block" id="logout">${icon('logout')}Cerrar sesión</button>`);
    $('#toProfile', sheet).onclick = showProfile;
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
  openSheet(`<h2>${isLogin ? 'Ingresá a tu cuenta' : 'Creá tu cuenta'}</h2>${message ? `<p class="notice">${icon('alert')}<span>${esc(message)}</span></p>` : ''}
    <div class="tabs" role="tablist"><button type="button" data-tab="login" class="${isLogin ? 'on' : ''}">Ingresar</button>
      <button type="button" data-tab="register" class="${isLogin ? '' : 'on'}">Crear cuenta</button></div>
    <form id="authForm">
      ${isLogin ? '' : `<label>Nombre y apellido<input name="name" autocomplete="name" required></label>
        <label>Celular <span class="muted">(para avisarte cuando esté listo)</span><input name="phone" type="tel" autocomplete="tel" inputmode="tel"></label>`}
      <label>Email<input name="email" type="email" autocomplete="${isLogin ? 'username' : 'email'}" autocapitalize="off" required></label>
      <label>Contraseña${isLogin ? '' : ' <span class="muted">(mínimo 8 caracteres)</span>'}<input name="password" type="password" minlength="${isLogin ? 1 : 8}"
        autocomplete="${isLogin ? 'current-password' : 'new-password'}" required></label>
      <button class="btn big">${isLogin ? 'Ingresar' : 'Crear cuenta'}</button>
      ${isLogin ? '<p class="muted forgot">¿Olvidaste tu contraseña? Pedila en el local y te damos una nueva.</p>' : ''}
    </form>`);
  sheet.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => showAccount(message, b.dataset.tab)));
  $('#authForm', sheet).onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      state.user = await request('POST', `/api/auth/${isLogin ? 'login' : 'register'}`, Object.fromEntries(new FormData(e.target)));
      if (state.user.role === 'admin') return location.replace('/'); // el inicio del admin es el panel
      drawAccountButton();
      toast(`¡Hola, ${firstName(state.user)}!`);
      state.cart.length ? showCart() : sheet.close();
    });
  };
}

// Mi perfil: el email, el celular, la dirección y la foto se pueden cambiar; todo es opcional salvo el email,
// que es con el que se ingresa. Cambiarlo pide la contraseña actual.
async function showProfile() {
  const settings = await safe(() => request('GET', '/api/me/settings'));
  if (!settings) return;
  const u = state.user;
  const saved = (user, msg) => {
    state.user = user;
    drawAccountButton();
    toast(msg);
    showProfile();
  };
  openSheet(`<h2>Mi perfil</h2>
    <div class="profile-photo">${avatarHtml(u, 'lg')}
      ${settings.images ? `<div class="photo-actions">
        <label class="btn secondary">${icon('camera')}${u.avatar_url ? 'Cambiar foto' : 'Agregar foto'}<input type="file" accept="image/*" id="photo" hidden></label>
        ${u.avatar_url ? `<button type="button" class="link danger" id="rmPhoto">${icon('trash')}Quitar</button>` : ''}</div>` : ''}</div>
    <form id="profileForm">
      <label>Nombre<input value="${esc(u.name)}" disabled></label>
      <label>Email<input name="email" type="email" autocomplete="email" autocapitalize="off" required value="${esc(u.email)}"></label>
      <label id="pwField" hidden>Contraseña actual <span class="muted">(para cambiar el email)</span>
        <input name="current_password" type="password" autocomplete="current-password"></label>
      <label>Celular <span class="muted">(opcional, para avisarte cuando tu pedido esté listo)</span>
        <input name="phone" type="tel" autocomplete="tel" inputmode="tel" value="${esc(u.phone ?? '')}"></label>
      ${addressField({ label: 'Dirección <span class="muted">(opcional, para los envíos a domicilio)</span>', name: 'address', value: u.address ?? '' })}
      <button class="btn big">Guardar cambios</button>
      <button type="button" class="btn secondary block" id="back">Volver</button>
    </form>`);
  const form = $('#profileForm', sheet);
  const pw = $('#pwField', sheet);
  form.email.oninput = () => {
    const changed = form.email.value.trim().toLowerCase() !== u.email;
    pw.hidden = !changed;
    form.current_password.required = changed;
  };
  wireAddress(form.address);
  $('#back', sheet).onclick = () => showAccount();
  form.onsubmit = (e) => {
    e.preventDefault();
    const btn = $('.btn.big', form);
    btn.disabled = true;
    safe(async () => saved(await request('PUT', '/api/me/profile', Object.fromEntries(new FormData(form))), 'Perfil actualizado'))
      .finally(() => (btn.disabled = false));
  };
  $('#rmPhoto', sheet)?.addEventListener('click', () =>
    safe(async () => saved(await request('DELETE', '/api/me/avatar'), 'Foto quitada')));
  $('#photo', sheet)?.addEventListener('change', (e) => safe(async () => {
    const file = e.target.files[0];
    if (!file) return;
    $('.photo-actions', sheet).innerHTML = '<p class="muted">Subiendo foto…</p>';
    try {
      saved(await uploadImage(file, (b) => request('POST', '/api/me/avatar-upload', b),
        (key) => request('PUT', '/api/me/avatar', { key }), 600), 'Foto guardada');
    } catch (err) {
      showProfile();
      throw err;
    }
  }));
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
  // Enlace directo a Mi perfil (lo usa el panel del admin).
  if (location.hash === '#perfil') {
    history.replaceState(null, '', location.pathname + location.search);
    state.user ? showProfile() : showAccount('Ingresá para ver tu perfil.');
  }
}
safe(init);
