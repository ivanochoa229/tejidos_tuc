import { $, esc, money, qtyFmt, amount, request, toast, safe } from '/lib.js';
import { UNITS, compatible, convert, convertPrice } from '/units.js';

// ---------- utilidades ----------
const toCents = (v) => Math.round(parseFloat(String(v).replace(',', '.')) * 100) || 0;
const fromCents = (c) => (c / 100).toFixed(2);
const unitOptions = (units, selected, text = (u) => u) =>
  units.map((u) => `<option value="${u}" ${u === selected ? 'selected' : ''}>${text(u)}</option>`).join('');
const todayStr = () => new Date().toLocaleDateString('sv-SE');

async function api(method, path, body, base = '/api/admin') {
  try {
    return await request(method, base + path, body);
  } catch (e) {
    if (e.status === 401 && base === '/api/admin') { showLogin(); throw new Error('Iniciá sesión'); }
    throw e;
  }
}
const get = (p) => api('GET', p);

const dlg = $('#dlg');
// Al cerrar, se vacía para que no queden elementos duplicados (p. ej. el carrito).
dlg.addEventListener('close', () => (dlg.innerHTML = ''));
function openForm(title, html, onSubmit) {
  dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${html}
    <div class="row between"><button type="button" class="btn secondary" id="cancel">Cancelar</button><button class="btn">Guardar</button></div></form>`;
  $('#cancel', dlg).onclick = () => dlg.close();
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try { await onSubmit(data); dlg.close(); } catch (err) { toast(err.message, true); }
  };
  dlg.showModal();
}

// ---------- navegación ----------
const views = {
  venta: viewVenta, reservas: viewReservas, productos: viewProductos, historial: viewHistorial,
  mas: viewMas, promos: viewPromos, clientes: viewClientes,
};
// Secciones que viven dentro de "Más" en la barra de pestañas.
const TAB_OF = { promos: 'mas', clientes: 'mas' };
let current = 'venta';
function go(v) {
  current = v;
  const tab = TAB_OF[v] ?? v;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === tab));
  $('#main').onclick = null;
  window.scrollTo(0, 0);
  safe(() => views[v]());
  refreshBadge();
}
$('#nav').onclick = (e) => {
  const b = e.target.closest('[data-view]');
  if (b) go(b.dataset.view);
};
// Cantidad de reservas pendientes en la pestaña.
async function refreshBadge() {
  const c = await get('/orders/counts').catch(() => ({}));
  const n = c.pendiente ?? 0;
  $('#pendingBadge').textContent = n ? n : '';
  $('#pendingBadge').hidden = !n;
}

// ---------- sesión ----------
function showLogin(message = '') {
  $('#nav').hidden = true;
  $('#main').innerHTML = `<form class="card" id="login" style="max-width:380px;margin:2rem auto">
    <h2>Ingresar al panel</h2>${message ? `<p class="tag warn">${esc(message)}</p>` : ''}
    <label>Email<input name="email" type="email" autocomplete="username" required></label>
    <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn" style="width:100%">Ingresar</button></form>`;
  $('#login').onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      const u = await api('POST', '/login', Object.fromEntries(new FormData(e.target)), '/api/auth');
      if (u.role !== 'admin') { await api('POST', '/logout', {}, '/api/auth'); return showLogin('Esa cuenta no tiene acceso al panel.'); }
      start();
    });
  };
}
async function logout() {
  await api('POST', '/logout', {}, '/api/auth');
  showLogin();
}

function viewMas() {
  $('#main').innerHTML = `<h2>Más</h2><div class="menu">
    <button data-go="promos">🏷 Promociones</button>
    <button data-go="clientes">👥 Clientes</button>
    <a href="/" target="_blank" rel="noopener">🛍 Ver catálogo</a>
    <button id="logout">🚪 Cerrar sesión</button></div>`;
  $('#main').onclick = (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.go) go(b.dataset.go);
    if (b?.id === 'logout') safe(logout);
  };
}

async function start() {
  const { user } = await api('GET', '/me', null, '/api/auth');
  if (user?.role !== 'admin') return showLogin(user ? 'Esa cuenta no tiene acceso al panel.' : '');
  $('#nav').hidden = false;
  go(current);
}

// ---------- VENDER ----------
const cart = []; // { product, qty (en la unidad del producto), unit (en la que se muestra) }
const PAYMENTS = ['efectivo', 'transferencia', 'tarjeta', 'mercado pago'];
const sale = { payment_method: 'efectivo', customer: '' }; // se conserva al redibujar el carrito

async function viewVenta() {
  const products = await get('/products');
  $('#main').innerHTML = `<div class="grid two">
    <section><input type="search" id="q" class="sticky-search" placeholder="Buscar producto…">
      <div class="products-pick" id="pick"></div></section>
    <section class="card pos-cart"><h2>Venta actual</h2><div data-cart></div></section></div>
    <button class="pos-bar" id="posBar" hidden></button>`;
  const pick = $('#pick');
  const draw = () => {
    const t = $('#q').value.toLowerCase();
    const list = products.filter((p) => !t || p.name.toLowerCase().includes(t));
    pick.innerHTML = list.map((p) => `<button data-id="${p.id}"><b>${esc(p.name)}</b>
      <span class="muted">${money(p.price)} · stock ${qtyFmt(p.stock)} ${esc(p.unit)}</span></button>`).join('') || '<p class="muted">Sin resultados</p>';
  };
  $('#q').oninput = draw; draw();
  pick.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const product = products.find((p) => p.id === +b.dataset.id);
    const line = cart.find((l) => l.product.id === product.id);
    const { start } = UNITS[product.unit];
    line ? line.qty += start : cart.push({ product, qty: start, unit: product.unit });
    b.classList.add('added');
    setTimeout(() => b.classList.remove('added'), 300);
    drawCart();
  };
  // En el celular el carrito se abre como hoja inferior desde la barra con el total.
  $('#posBar').onclick = () => {
    dlg.innerHTML = `<div class="row between"><h2>Venta actual</h2><button class="link" id="closeCart">Seguir agregando</button></div><div data-cart></div>`;
    $('#closeCart', dlg).onclick = () => dlg.close();
    dlg.showModal();
    drawCart();
  };
  drawCart();
}

async function drawCart() {
  const boxes = document.querySelectorAll('[data-cart]');
  const bar = $('#posBar');
  if (!cart.length) {
    boxes.forEach((b) => (b.innerHTML = '<p class="muted">Tocá un producto para agregarlo.</p>'));
    if (bar) bar.hidden = true;
    if (dlg.open && $('[data-cart]', dlg)) dlg.close();
    return;
  }
  let q;
  try { q = await api('POST', '/sales/quote', { items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })) }); }
  catch (e) { return toast(e.message, true); }
  if (bar) {
    bar.hidden = false;
    bar.innerHTML = `<span>🧾 ${cart.length} ${cart.length === 1 ? 'producto' : 'productos'} · <b>${money(q.total)}</b></span><span>Cobrar ›</span>`;
  }
  boxes.forEach((box) => renderCart(box, q));
}

function renderCart(box, q) {
  box.innerHTML = `${q.items.map((it, i) => `<div class="cart-row">
      <div class="grow">${esc(it.name)}${it.promo_name ? `<div class="promo">🏷 ${esc(it.promo_name)} −${money(it.discount)}</div>` : ''}
        <div class="muted">${money(it.unit_price)} ${it.unit === 'u' ? 'c/u' : `por ${it.unit}`}</div></div>
      <input class="qty" type="number" inputmode="decimal" min="0.001" step="any" value="${convert(cart[i].qty, it.unit, cart[i].unit)}" data-i="${i}" aria-label="Cantidad">
      ${compatible(it.unit).length > 1 ? `<select data-unit="${i}" aria-label="Unidad">${unitOptions(compatible(it.unit), cart[i].unit)}</select>` : ''}
      <b class="n">${money(it.gross - it.discount)}</b>
      <button class="link" data-rm="${i}" aria-label="Quitar">✕</button></div>`).join('')}
    <div class="muted" style="text-align:right">Subtotal ${money(q.subtotal)} · Descuentos −${money(q.discount)}</div>
    <div class="total">${money(q.total)}</div>
    <label>Medio de pago<select class="pay">${PAYMENTS.map((p) => `<option ${p === sale.payment_method ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label>Cliente (opcional)<input class="cust" value="${esc(sale.customer)}"></label>
    <button class="btn big sell">Cobrar ${money(q.total)}</button>
    <button class="link clear">Vaciar</button>`;
  box.querySelectorAll('.qty').forEach((inp) => (inp.onchange = () => {
    const v = parseFloat(inp.value);
    const line = cart[+inp.dataset.i];
    if (v > 0) line.qty = convert(v, line.unit, line.product.unit);
    drawCart();
  }));
  // Cambiar de unidad (g/kg, cm/m) no cambia la cantidad vendida, solo cómo se escribe.
  box.querySelectorAll('[data-unit]').forEach((sel) => (sel.onchange = () => {
    cart[+sel.dataset.unit].unit = sel.value;
    drawCart();
  }));
  box.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { cart.splice(+b.dataset.rm, 1); drawCart(); }));
  $('.pay', box).onchange = (e) => (sale.payment_method = e.target.value);
  $('.cust', box).oninput = (e) => (sale.customer = e.target.value);
  $('.clear', box).onclick = () => { cart.length = 0; drawCart(); };
  $('.sell', box).onclick = (e) => safe(async () => {
    e.target.disabled = true;
    try {
      const s = await api('POST', '/sales', { items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })), ...sale });
      cart.length = 0;
      sale.customer = '';
      if (dlg.open) dlg.close();
      toast(`Venta #${s.id} registrada: ${money(s.total)}`);
      viewVenta();
    } finally { e.target.disabled = false; }
  });
}

// ---------- PRODUCTOS ----------
async function viewProductos() {
  const [products, cats] = await Promise.all([get('/products?all=1'), get('/categories')]);
  $('#main').innerHTML = `<div class="row between"><h2>Productos</h2>
    <div class="row"><button class="btn secondary" id="cats">Categorías</button><button class="btn" id="new">+ Nuevo</button></div></div>
    <input type="search" id="q" placeholder="Buscar…" style="margin-bottom:.8rem">
    <div class="card table-wrap"><table class="cards"><thead><tr><th>Producto</th><th>Categoría</th><th class="n">Costo</th><th class="n">Precio</th><th class="n">Stock</th><th></th></tr></thead>
    <tbody id="rows"></tbody></table></div>`;
  const draw = () => {
    const t = $('#q').value.toLowerCase();
    $('#rows').innerHTML = products.filter((p) => !t || p.name.toLowerCase().includes(t)).map((p) => `<tr style="${p.active ? '' : 'opacity:.5'}">
      <td><div class="row" style="flex-wrap:nowrap">${p.image_url ? `<img class="thumb" src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
        <div><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="tag">inactivo</span>'}</div></div></td>
      <td data-label="Categoría">${esc(p.category ?? '—')}</td>
      <td class="n" data-label="Costo">${money(p.cost)}</td><td class="n" data-label="Precio">${money(p.price)}</td>
      <td class="n" data-label="Stock"><span class="tag ${p.stock <= p.min_stock ? 'warn' : 'ok'}">${qtyFmt(p.stock)} ${esc(p.unit)}</span></td>
      <td class="n actions"><button class="link" data-stock="${p.id}">+stock</button><button class="link" data-photo="${p.id}">foto</button><button class="link" data-edit="${p.id}">editar</button></td></tr>`).join('');
  };
  $('#q').oninput = draw; draw();
  $('#new').onclick = () => productForm(null, cats);
  $('#cats').onclick = () => categoriesDialog();
  $('#rows').onclick = (e) => {
    const d = e.target.dataset;
    const id = +(d.edit || d.stock || d.photo); if (!id) return;
    const p = products.find((x) => x.id === id);
    if (d.edit) productForm(p, cats);
    else if (d.stock) stockForm(p);
    else photoDialog(p);
  };
}

function productForm(p, cats) {
  p = p ?? { name: '', unit: 'u', cost: 0, price: 0, stock: 0, min_stock: 0, active: 1 };
  openForm(p.id ? 'Editar producto' : 'Nuevo producto', `<div class="fields">
    <label class="full">Nombre<input name="name" required value="${esc(p.name)}"></label>
    <label>Categoría<select name="category_id"><option value="">—</option>${cats.map((c) => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label>Costo ($)<input name="cost" inputmode="decimal" value="${fromCents(p.cost)}"></label>
    <label>Precio ($)<input name="price" inputmode="decimal" required value="${fromCents(p.price)}"></label>
    <label>Se vende por<select name="unit">${unitOptions(Object.keys(UNITS), p.unit, (u) => UNITS[u].label)}</select></label>
    <label>Stock<input name="stock" type="number" step="any" value="${p.stock}"></label>
    <label>Aviso stock mínimo<input name="min_stock" type="number" step="any" min="0" value="${p.min_stock}"></label>
    <label>Estado<select name="active"><option value="1">Activo</option><option value="0" ${p.active ? '' : 'selected'}>Inactivo</option></select></label></div>`,
  async (d) => {
    const body = { ...d, cost: toCents(d.cost), price: toCents(d.price), active: d.active === '1' };
    await (p.id ? api('PUT', `/products/${p.id}`, body) : api('POST', '/products', body));
    toast('Producto guardado'); viewProductos();
  });
  // Al pasar de g a kg o de cm a m (o al revés) se convierten precio, costo y stock.
  const select = $('[name=unit]', dlg);
  let unit = select.value;
  select.onchange = () => {
    const apply = (name, fn) => {
      const input = $(`[name=${name}]`, dlg);
      const v = parseFloat(input.value.replace(',', '.'));
      if (Number.isFinite(v)) input.value = fn(v, unit, select.value);
    };
    if (compatible(unit).includes(select.value)) {
      apply('cost', convertPrice);
      apply('price', convertPrice);
      apply('stock', convert);
      apply('min_stock', convert);
    }
    unit = select.value;
  };
}

// ---------- fotos (se suben directo a Cloudflare R2) ----------
// Achica la foto en el celular antes de subirla: máximo 1200 px, WebP (o JPEG si el navegador no soporta WebP).
async function shrinkImage(file, max = 1200) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const toBlob = (type) => new Promise((r) => canvas.toBlob(r, type, 0.82));
  const webp = await toBlob('image/webp');
  return webp?.type === 'image/webp' ? webp : toBlob('image/jpeg');
}

async function photoDialog(p) {
  const { images } = await get('/config');
  if (!images) return toast('Las fotos todavía no están configuradas en el servidor (Cloudflare R2).', true);
  dlg.innerHTML = `<h2>Foto: ${esc(p.name)}</h2>
    <div id="photoBox">${p.image_url ? `<img src="${esc(p.image_url)}" alt="" style="width:100%;border-radius:12px">` : '<p class="muted">Sin foto.</p>'}</div>
    <label class="btn" style="text-align:center;margin:.8rem 0;color:#fff">📷 ${p.image_url ? 'Cambiar foto' : 'Sacar o elegir foto'}
      <input type="file" accept="image/*" id="file" hidden></label>
    <div class="row between">${p.image_url ? '<button class="btn danger" id="rmPhoto">Quitar foto</button>' : '<span></span>'}
      <button class="btn secondary" id="close">Cerrar</button></div>`;
  $('#close', dlg).onclick = () => dlg.close();
  $('#rmPhoto', dlg)?.addEventListener('click', () => safe(async () => {
    await api('DELETE', `/products/${p.id}/image`);
    dlg.close(); toast('Foto quitada'); viewProductos();
  }));
  $('#file', dlg).onchange = (e) => safe(async () => {
    const file = e.target.files[0];
    if (!file) return;
    $('#photoBox', dlg).innerHTML = '<p class="muted">Subiendo foto…</p>';
    const blob = await shrinkImage(file);
    const { key, upload_url } = await api('POST', `/products/${p.id}/image-upload`, { content_type: blob.type, size: blob.size });
    const up = await fetch(upload_url, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob });
    if (!up.ok) throw new Error('No se pudo subir la foto');
    await api('PUT', `/products/${p.id}/image`, { key });
    dlg.close(); toast('Foto guardada'); viewProductos();
  });
  dlg.showModal();
}

function stockForm(p) {
  openForm(`Ingreso de stock: ${p.name}`, `<p class="muted">Stock actual: ${qtyFmt(p.stock)} ${esc(p.unit)}. Usá un número negativo para descontar.</p>
    <label>Cantidad a sumar<input name="delta" type="number" step="any" required autofocus></label>
    ${compatible(p.unit).length > 1 ? `<label>En<select name="unit">${unitOptions(compatible(p.unit), p.unit, (u) => UNITS[u].label)}</select></label>` : ''}`,
  async (d) => { await api('POST', `/products/${p.id}/stock`, { delta: convert(Number(d.delta), d.unit ?? p.unit, p.unit) }); toast('Stock actualizado'); viewProductos(); });
}

async function categoriesDialog() {
  const draw = async () => {
    const cats = await get('/categories');
    dlg.innerHTML = `<h2>Categorías</h2><ul>${cats.map((c) => `<li>${esc(c.name)} <button class="link" data-del="${c.id}">borrar</button></li>`).join('') || '<li class="muted">Todavía no hay.</li>'}</ul>
      <form id="cf" class="row"><input name="name" placeholder="Nueva categoría" required style="flex:1"><button class="btn">Agregar</button></form>
      <p><button class="btn secondary" id="close">Cerrar</button></p>`;
    $('#close', dlg).onclick = () => { dlg.close(); viewProductos(); };
    $('#cf', dlg).onsubmit = (e) => { e.preventDefault(); safe(async () => { await api('POST', '/categories', { name: new FormData(e.target).get('name') }); draw(); }); };
    dlg.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => safe(async () => { await api('DELETE', `/categories/${b.dataset.del}`); draw(); })));
  };
  await draw(); dlg.showModal();
}

// ---------- PROMOCIONES ----------
const KIND = { percent: 'Descuento %', fixed: 'Descuento $ por unidad', nxm: 'Llevá N, pagá M' };
function promoDesc(p, products, cats) {
  const what = p.kind === 'percent' ? `${p.value}% OFF` : p.kind === 'fixed' ? `${money(p.value)} menos por unidad` : `${p.buy_qty}x${p.pay_qty}`;
  const where = p.scope === 'all' ? 'todos los productos' : p.scope === 'category' ? `categoría ${cats.find((c) => c.id === p.target_id)?.name ?? '?'}` : products.find((x) => x.id === p.target_id)?.name ?? '?';
  const min = p.kind !== 'nxm' && p.min_qty > 1 ? ` · desde ${qtyFmt(p.min_qty)} unidades` : '';
  return `${what} en ${where}${min}`;
}
function promoState(p) {
  const t = todayStr();
  if (!p.active) return ['Pausada', ''];
  if (p.ends_on && t > p.ends_on) return ['Vencida', 'warn'];
  if (p.starts_on && t < p.starts_on) return ['Programada', ''];
  return ['Vigente', 'ok'];
}

async function viewPromos() {
  const [promos, products, cats] = await Promise.all([get('/promotions'), get('/products'), get('/categories')]);
  $('#main').innerHTML = `<div class="row between"><h2>Promociones</h2><button class="btn" id="new">+ Nueva</button></div>
    <p class="muted">Se aplican solas al vender. Si un producto tiene varias promociones, se usa la que más descuenta (no se suman).</p>
    ${promos.map((p) => { const [s, c] = promoState(p); return `<div class="card row between">
      <div><b>${esc(p.name)}</b> <span class="tag ${c}">${s}</span><div class="muted">${esc(promoDesc(p, products, cats))}${p.starts_on || p.ends_on ? ` · ${esc(p.starts_on ?? '…')} → ${esc(p.ends_on ?? '…')}` : ''}</div></div>
      <div><button class="link" data-toggle="${p.id}">${p.active ? 'pausar' : 'activar'}</button><button class="link" data-edit="${p.id}">editar</button><button class="link" data-del="${p.id}">borrar</button></div></div>`; }).join('') || '<div class="card muted">Todavía no hay promociones.</div>'}`;
  $('#new').onclick = () => promoForm(null, products, cats);
  $('#main').onclick = (e) => {
    const d = e.target.dataset, id = +(d.edit || d.del || d.toggle); if (!id) return;
    const p = promos.find((x) => x.id === id);
    if (d.edit) promoForm(p, products, cats);
    if (d.del && confirm(`¿Borrar "${p.name}"?`)) safe(async () => { await api('DELETE', `/promotions/${id}`); viewPromos(); });
    if (d.toggle) safe(async () => { await api('PUT', `/promotions/${id}`, { ...p, active: !p.active }); viewPromos(); });
  };
}

function promoForm(p, products, cats) {
  p = p ?? { name: '', kind: 'percent', value: 10, buy_qty: 3, pay_qty: 2, min_qty: 1, scope: 'all', target_id: null, starts_on: '', ends_on: '', active: 1 };
  const valueShown = p.kind === 'fixed' ? fromCents(p.value) : p.value;
  openForm(p.id ? 'Editar promoción' : 'Nueva promoción', `<div class="fields">
    <label class="full">Nombre<input name="name" required value="${esc(p.name)}" placeholder="Ej: Liquidación de lanas"></label>
    <label class="full">Tipo<select name="kind" id="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label id="fValue">Valor (% o $)<input name="value" inputmode="decimal" value="${valueShown}"></label>
    <label id="fMin">Desde cantidad<input name="min_qty" type="number" step="any" min="0.001" value="${p.min_qty}"></label>
    <label id="fBuy">Llevás<input name="buy_qty" type="number" min="2" value="${p.buy_qty}"></label>
    <label id="fPay">Pagás<input name="pay_qty" type="number" min="1" value="${p.pay_qty}"></label>
    <label>Aplica a<select name="scope" id="scope"><option value="all">Todo</option><option value="category" ${p.scope === 'category' ? 'selected' : ''}>Una categoría</option><option value="product" ${p.scope === 'product' ? 'selected' : ''}>Un producto</option></select></label>
    <label id="fTarget">Cuál<select name="target_id" id="target"></select></label>
    <label>Desde (opcional)<input name="starts_on" type="date" value="${esc(p.starts_on ?? '')}"></label>
    <label>Hasta (opcional)<input name="ends_on" type="date" value="${esc(p.ends_on ?? '')}"></label></div>`,
  async (d) => {
    const body = { ...d, active: p.id ? !!p.active : true, value: d.kind === 'fixed' ? toCents(d.value) : d.value };
    await (p.id ? api('PUT', `/promotions/${p.id}`, body) : api('POST', '/promotions', body));
    toast('Promoción guardada'); viewPromos();
  });
  const sync = () => {
    const k = $('#kind').value, s = $('#scope').value;
    $('#fValue').hidden = k === 'nxm'; $('#fMin').hidden = k === 'nxm';
    $('#fBuy').hidden = $('#fPay').hidden = k !== 'nxm';
    $('#fTarget').hidden = s === 'all';
    const items = s === 'category' ? cats : products;
    $('#target').innerHTML = items.map((i) => `<option value="${i.id}" ${i.id === p.target_id ? 'selected' : ''}>${esc(i.name)}</option>`).join('');
  };
  $('#kind').onchange = $('#scope').onchange = sync; sync();
}

// ---------- VENTAS / RESUMEN ----------
async function viewHistorial() {
  const main = $('#main');
  main.innerHTML = `<div class="row between"><h2>Ventas</h2><div class="row">
    <input type="date" id="from" value="${todayStr()}"><input type="date" id="to" value="${todayStr()}"></div></div>
    <div id="rep"></div>`;
  const load = () => safe(async () => {
    const from = $('#from').value, to = $('#to').value;
    const [r, sales] = await Promise.all([get(`/report?from=${from}&to=${to}`), get(`/sales?from=${from}&to=${to}`)]);
    $('#rep').innerHTML = `<div class="stats">
      <div class="stat"><span class="muted">Ventas</span><b>${r.sales}</b></div>
      <div class="stat"><span class="muted">Ingresos</span><b>${money(r.revenue)}</b></div>
      <div class="stat"><span class="muted">Ganancia estimada</span><b>${money(r.profit)}</b></div>
      <div class="stat"><span class="muted">Descontado en promos</span><b>${money(r.discounts)}</b></div></div>
      <div class="grid two"><div>
      <div class="card table-wrap"><h3>Detalle</h3><table class="cards"><thead><tr><th>#</th><th>Fecha</th><th>Pago</th><th class="n">Total</th><th></th></tr></thead><tbody>
      ${sales.map((s) => `<tr style="${s.voided ? 'opacity:.5;text-decoration:line-through' : ''}"><td><b>#${s.id}</b> ${s.customer ? esc(s.customer) : ''}</td>
        <td data-label="Fecha">${esc(s.created_at)}</td>
        <td data-label="Pago">${esc(s.payment_method)}</td><td class="n" data-label="Total">${money(s.total)}</td>
        <td class="n actions"><button class="link" data-view="${s.id}">ver</button>${s.voided ? '' : `<button class="link" data-void="${s.id}">anular</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Sin ventas en el período.</td></tr>'}
      </tbody></table></div></div><div>
      <div class="card"><h3>Más vendidos</h3>${r.top.map((t) => `<div class="row between"><span>${esc(t.name)} <span class="muted">×${amount(t.qty, t.unit)}</span></span><b>${money(t.revenue)}</b></div>`).join('') || '<p class="muted">—</p>'}</div>
      <div class="card"><h3>Por medio de pago</h3>${r.byPayment.map((t) => `<div class="row between"><span>${esc(t.payment_method)} <span class="muted">(${t.sales})</span></span><b>${money(t.total)}</b></div>`).join('') || '<p class="muted">—</p>'}</div>
      <div class="card"><h3>⚠ Stock bajo</h3>${r.lowStock.map((p) => `<div class="row between"><span>${esc(p.name)}</span><span class="tag warn">${qtyFmt(p.stock)} ${esc(p.unit)}</span></div>`).join('') || '<p class="muted">Todo en orden.</p>'}</div></div></div>`;
    $('#rep').onclick = (e) => {
      const d = e.target.dataset;
      if (d.view) safe(async () => {
        const s = await get(`/sales/${d.view}`);
        dlg.innerHTML = `<h2>Venta #${s.id}</h2><table><tbody>${s.items.map((i) => `<tr><td>${esc(i.name)}${i.promo_name ? `<div class="promo">🏷 ${esc(i.promo_name)}</div>` : ''}</td><td class="n">${amount(i.qty, i.unit)} × ${money(i.unit_price)}</td><td class="n">${money(i.qty * i.unit_price - i.discount)}</td></tr>`).join('')}</tbody></table>
          <div class="total">${money(s.total)}</div><p><button class="btn secondary" id="close">Cerrar</button></p>`;
        $('#close', dlg).onclick = () => dlg.close(); dlg.showModal();
      });
      if (d.void && confirm('¿Anular la venta? Se devuelve el stock.')) safe(async () => { await api('POST', `/sales/${d.void}/void`); toast('Venta anulada'); load(); });
    };
  });
  $('#from').onchange = $('#to').onchange = load; load();
}

// ---------- RESERVAS ----------
const ORDER_STATUS = {
  pendiente: ['Pendiente', 'warn'], lista: ['Lista', 'ok'], entregada: ['Entregada', ''], cancelada: ['Cancelada', ''], vencida: ['Vencida', ''],
};
let orderFilter = 'pendiente';
const fmtDateTime = (s) => new Date(s.replace(' ', 'T')).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// Link de WhatsApp para números argentinos cargados como "381 555-1234", "0381...", "+54 9 381...".
function waLink(phone, text) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (!d.startsWith('54')) d = '549' + d.replace(/^0/, '');
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

async function viewReservas() {
  const [orders, counts, settings] = await Promise.all([get(`/orders?status=${orderFilter}`), get('/orders/counts'), get('/settings')]);
  $('#main').innerHTML = `<div class="row between"><h2>Reservas</h2>
      <button class="link" id="days">Se guardan ${settings.reserva_dias} días ✎</button></div>
    <div class="chips-row">${Object.entries(ORDER_STATUS).map(([k, [label]]) =>
      `<button class="btn ${k === orderFilter ? '' : 'secondary'}" data-filter="${k}">${label}${counts[k] ? ` (${counts[k]})` : ''}</button>`).join('')}</div>
    ${orders.map((o) => {
      const [label, cls] = ORDER_STATUS[o.status];
      const open = o.status === 'pendiente' || o.status === 'lista';
      const wa = o.status === 'lista' && waLink(o.customer_phone,
        `¡Hola ${o.customer_name.split(' ')[0]}! Tu reserva #${o.id} de Tejidos TUC ya está lista para retirar. Total: ${money(o.total)}.`);
      return `<div class="card">
        <div class="row between"><b>#${o.id} · ${esc(o.customer_name)}</b><span class="tag ${cls}">${label}</span></div>
        <div class="muted">${esc(o.customer_email)}${o.customer_phone ? ` · ${esc(o.customer_phone)}` : ''}</div>
        <div class="muted">Reservada ${esc(fmtDateTime(o.created_at))}${open ? ` · vence ${esc(fmtDateTime(o.expires_at))}` : ''}</div>
        <table style="margin:.5rem 0"><tbody>${o.items.map((i) => `<tr><td>${esc(i.name)}${i.promo_name ? `<div class="promo">🏷 ${esc(i.promo_name)}</div>` : ''}</td>
          <td class="n">×${amount(i.qty, i.unit)}</td><td class="n">${money(i.qty * i.unit_price - i.discount)}</td></tr>`).join('')}</tbody></table>
        ${o.note ? `<p>📝 ${esc(o.note)}</p>` : ''}
        <div class="row between"><span class="total" style="font-size:1.3rem">${money(o.total)}</span>
          <div class="row">
            ${o.status === 'pendiente' ? `<button class="btn" data-ready="${o.id}">Marcar lista</button>` : ''}
            ${wa ? `<a class="btn whatsapp" href="${esc(wa)}" target="_blank" rel="noopener">Avisar por WhatsApp</a>` : ''}
            ${open ? `<button class="btn" style="background:var(--ok)" data-deliver="${o.id}">Entregar y cobrar</button>
              <button class="link" data-cancel="${o.id}">cancelar</button>` : ''}
          </div></div></div>`;
    }).join('') || '<div class="card muted">No hay reservas en este estado.</div>'}`;

  $('#main').onclick = (e) => {
    const d = e.target.dataset;
    if (e.target.id === 'days') {
      return openForm('Días que se guarda una reserva', `<label>Días<input name="reserva_dias" type="number" min="1" max="60" value="${settings.reserva_dias}" required></label>
        <p class="muted">Pasado ese plazo la reserva vence y el stock vuelve a estar disponible. Al marcarla como lista, el plazo se renueva.</p>`,
      async (f) => { await api('PUT', '/settings', f); toast('Guardado'); viewReservas(); });
    }
    if (d.filter) { orderFilter = d.filter; return safe(viewReservas); }
    if (d.ready) return safe(async () => { await api('POST', `/orders/${d.ready}/ready`, {}); toast('Reserva lista'); orderFilter = 'lista'; go('reservas'); });
    if (d.deliver) {
      return openForm(`Entregar reserva #${d.deliver}`, `<label>Medio de pago<select name="payment_method">
          <option>efectivo</option><option>transferencia</option><option>tarjeta</option><option>mercado pago</option></select></label>
        <p class="muted">Se registra como venta con los precios del momento de la reserva.</p>`,
      async (f) => { await api('POST', `/orders/${d.deliver}/deliver`, f); toast('Entregada y registrada como venta'); go('reservas'); });
    }
    if (d.cancel && confirm('¿Cancelar la reserva? El stock vuelve a estar disponible.'))
      safe(async () => { await api('POST', `/orders/${d.cancel}/cancel`, {}); toast('Reserva cancelada'); go('reservas'); });
  };
}

// ---------- CLIENTES ----------
async function viewClientes() {
  const list = await get('/customers');
  $('#main').innerHTML = `<h2>Clientes</h2><p class="muted">Cuentas creadas desde el catálogo. Si alguien olvida su contraseña, le podés poner una nueva.</p>
    ${list.map((c) => `<div class="card row between"><div><b>${esc(c.name)}</b><div class="muted">${esc(c.email)}${c.phone ? ` · ${esc(c.phone)}` : ''}</div></div>
      <button class="link" data-pw="${c.id}">nueva contraseña</button></div>`).join('') || '<div class="card muted">Todavía no hay clientes registrados.</div>'}`;
  $('#main').onclick = (e) => {
    const id = +e.target.dataset.pw; if (!id) return;
    const c = list.find((x) => x.id === id);
    openForm(`Nueva contraseña para ${c.name}`, `<label>Contraseña nueva (mínimo 8)<input name="password" minlength="8" required></label>`,
      async (d) => { await api('POST', `/customers/${id}/password`, d); toast('Contraseña actualizada'); });
  };
}

start().catch(() => showLogin());
