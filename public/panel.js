import { $, esc, money, qtyFmt, amount, request, toast, safe, uploadImage, matcher, addressText, mapsLink } from '/lib.js';
import { UNITS, compatible, convert, convertPrice } from '/units.js';
import { icon } from '/icons.js';

// ---------- utilidades ----------
// Los campos numéricos son de texto con teclado decimal: en el celular se escribe "1,5" y
// un type="number" lo lee como vacío. Se acepta coma o punto.
const parseNum = (v) => parseFloat(String(v ?? '').trim().replace(',', '.'));
const toCents = (v) => Math.round(parseNum(v) * 100) || 0;
const fromCents = (c) => (c / 100).toFixed(2);
const unitOptions = (units, selected, text = (u) => u) =>
  units.map((u) => `<option value="${u}" ${u === selected ? 'selected' : ''}>${text(u)}</option>`).join('');
const todayStr = () => new Date().toLocaleDateString('sv-SE');
// Filas por página de los listados: menos en el celular, donde cada fila es una tarjeta.
const pageSize = (mobile = 8, desktop = 20) => (matchMedia('(max-width: 640px)').matches ? mobile : desktop);
// Pagina en el navegador una lista ya cargada (p. ej. productos filtrados por la búsqueda).
function slicePage(list, page, size) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  page = Math.min(pages, Math.max(1, page));
  return { rows: list.slice((page - 1) * size, page * size), page, pages, total: list.length };
}
// Al cambiar de página se vuelve arriba (en el celular, si no, quedás al final de la lista nueva).
const toTop = () => window.scrollTo(0, 0);
// Botones Anterior/Siguiente; el clic se maneja con data-page.
const pagerHtml = (r, noun) => r.pages > 1 ? `<div class="pager">
  <button type="button" class="btn secondary" data-page="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>Anterior</button>
  <span class="muted">Página ${r.page} de ${r.pages} · ${r.total} ${noun}</span>
  <button type="button" class="btn secondary" data-page="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>Siguiente</button></div>` : '';

const toHome = () => location.replace('/');

async function api(method, path, body, base = '/api/gestion') {
  try {
    return await request(method, base + path, body);
  } catch (e) {
    // Sin sesión de admin, el inicio muestra el catálogo (con su propio ingreso).
    if ((e.status === 401 || e.status === 403) && base === '/api/gestion') { toHome(); throw new Error('Iniciá sesión'); }
    throw e;
  }
}
const get = (p) => api('GET', p);

const dlg = $('#dlg');
const showDlg = () => { dlg.showModal(); document.activeElement?.blur(); };
// Al cerrar, se vacía para que no queden elementos duplicados (p. ej. el carrito).
dlg.addEventListener('close', () => (dlg.innerHTML = ''));
function openForm(title, html, onSubmit) {
  dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${html}
    <div class="form-actions"><button type="button" class="btn secondary" id="cancel">Cancelar</button><button class="btn">Guardar</button></div></form>`;
  $('#cancel', dlg).onclick = () => dlg.close();
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try { await onSubmit(data); dlg.close(); } catch (err) { toast(err.message, true); }
  };
  showDlg();
}

// Confirmación con la estética del panel (en vez del confirm() del navegador).
// Devuelve una promesa: true si se confirma, false si se cancela o se cierra.
function confirmDlg({ title, body = '', ok = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    dlg.innerHTML = `<h2>${esc(title)}</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>${body}
      <div class="form-actions"><button type="button" class="btn secondary" id="no">Volver</button>
        <button type="button" class="btn ${danger ? 'danger' : ''}" id="yes">${ok}</button></div>`;
    $('#close', dlg).onclick = $('#no', dlg).onclick = () => dlg.close();
    $('#yes', dlg).onclick = () => { result = true; dlg.close(); };
    dlg.addEventListener('close', () => resolve(result), { once: true });
    showDlg();
  });
}

// ---------- navegación ----------
const views = {
  venta: viewVenta, reservas: viewReservas, productos: viewProductos, historial: viewHistorial,
  mas: viewMas, promos: viewPromos, clientes: viewClientes, cadetes: viewCadetes,
};
// Secciones que viven dentro de "Más" en la barra de pestañas.
const TAB_OF = { promos: 'mas', clientes: 'mas', cadetes: 'mas' };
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
async function logout() {
  await api('POST', '/logout', {}, '/api/auth');
  toHome();
}

function viewMas() {
  const chev = icon('chevron', 'chev');
  $('#main').innerHTML = `<div class="page-head"><h2>Más</h2></div><div class="menu">
    <button data-go="promos"><span class="ico">${icon('tag')}</span>Promociones${chev}</button>
    <button data-go="clientes"><span class="ico">${icon('users')}</span>Clientes${chev}</button>
    <button data-go="cadetes"><span class="ico">${icon('truck')}</span>Cadetes${chev}</button>
    <a href="/?catalogo" target="_blank" rel="noopener"><span class="ico">${icon('bag')}</span>Ver catálogo${icon('external', 'chev')}</a>
    <a href="/?catalogo#perfil"><span class="ico">${icon('user')}</span>Mi perfil${chev}</a>
    <button id="logout" class="danger"><span class="ico">${icon('logout')}</span>Cerrar sesión</button></div>`;
  $('#main').onclick = (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.go) go(b.dataset.go);
    if (b?.id === 'logout') safe(logout);
  };
}

async function start() {
  const { user } = await api('GET', '/me', null, '/api/auth');
  if (user?.role !== 'admin') return toHome();
  $('#nav').hidden = false;
  go(current);
}

// ---------- VENDER ----------
const cart = []; // { product, qty (en la unidad del producto), unit (en la que se muestra) }
const PAYMENTS = ['efectivo', 'transferencia', 'tarjeta', 'mercado pago'];
const sale = { payment_method: 'efectivo', customer: '', shipping: '' }; // se conserva al redibujar el carrito (envío en pesos, como se escribe)

async function viewVenta() {
  const products = await get('/products');
  $('#main').innerHTML = `<div class="page-head"><h2>Vender</h2></div><div class="grid two">
    <section><div class="pos-search"><div class="search-field">${icon('search')}<input type="search" id="q" placeholder="Buscar producto…" enterkeyhint="search" autocomplete="off"></div></div>
      <div class="products-pick" id="pick"></div><div id="pickPager"></div></section>
    <section class="card pos-cart"><h3>Venta actual</h3><div data-cart></div></section></div>
    <button class="pos-bar" id="posBar" hidden></button>`;
  const pick = $('#pick');
  let page = 1;
  const draw = () => {
    const match = matcher($('#q').value);
    const r = slicePage(products.filter((p) => match(p.name)), page, pageSize(10, 24));
    page = r.page;
    $('#pickPager').innerHTML = pagerHtml(r, 'productos');
    pick.innerHTML = r.rows.map((p) => `<button data-id="${p.id}"><span class="pp-name">${esc(p.name)}</span>
      <span class="pp-meta"><span class="pp-price">${money(p.price)}${p.unit !== 'u' ? `<span class="pp-stock"> /${esc(p.unit)}</span>` : ''}</span>
        <span class="pp-stock ${p.stock <= p.min_stock ? 'low' : ''}">${qtyFmt(p.stock)} ${esc(p.unit)}</span></span></button>`).join('')
      || `<div class="empty-state" style="grid-column:1/-1">${icon('search')}<p>Sin resultados</p></div>`;
  };
  $('#q').oninput = () => { page = 1; draw(); }; draw();
  $('#pickPager').onclick = (e) => {
    const b = e.target.closest('[data-page]'); if (!b) return;
    page = +b.dataset.page; draw();
    pick.scrollTop = 0; toTop();
  };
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
    dlg.innerHTML = `<h2>Venta actual</h2><button class="icon-btn dlg-close" id="closeCart" aria-label="Seguir agregando">${icon('x')}</button><div data-cart></div>`;
    $('#closeCart', dlg).onclick = () => dlg.close();
    showDlg();
    drawCart();
  };
  drawCart();
}

async function drawCart() {
  const boxes = document.querySelectorAll('[data-cart]');
  const bar = $('#posBar');
  if (!cart.length) {
    boxes.forEach((b) => (b.innerHTML = `<div class="empty-state">${icon('receipt')}<p>Tocá un producto para agregarlo.</p></div>`));
    if (bar) bar.hidden = true;
    if (dlg.open && $('[data-cart]', dlg)) dlg.close();
    return;
  }
  let q;
  try { q = await api('POST', '/sales/quote', { items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })) }); }
  catch (e) { return toast(e.message, true); }
  if (bar) {
    bar.hidden = false;
    bar.innerHTML = `<span>${cart.length} ${cart.length === 1 ? 'producto' : 'productos'} · <b>${money(q.total + toCents(sale.shipping))}</b></span><span class="go">Cobrar${icon('chevron')}</span>`;
  }
  boxes.forEach((box) => renderCart(box, q));
}

function renderCart(box, q) {
  const shipping = toCents(sale.shipping);
  const total = q.total + shipping;
  box.innerHTML = `${q.items.map((it, i) => `<div class="cart-row">
      <div class="info"><b>${esc(it.name)}</b>
        <span class="muted">${money(it.unit_price)} ${it.unit === 'u' ? 'c/u' : `por ${esc(it.unit)}`}</span>
        ${it.promo_name ? `<div class="promo">${icon('tag')}${esc(it.promo_name)} −${money(it.discount)}</div>` : ''}</div>
      <button class="icon-btn rm" data-rm="${i}" aria-label="Quitar">${icon('x')}</button>
      <div class="ctrl"><input class="qty" type="text" inputmode="decimal" autocomplete="off" value="${convert(cart[i].qty, it.unit, cart[i].unit)}" data-i="${i}" aria-label="Cantidad">
      ${compatible(it.unit).length > 1 ? `<select data-unit="${i}" aria-label="Unidad">${unitOptions(compatible(it.unit), cart[i].unit)}</select>` : ''}</div>
      <span class="amt">${money(it.gross - it.discount)}</span></div>`).join('')}
    <div class="cart-sum"><span>Subtotal ${money(q.subtotal)}</span>${q.discount ? `<span class="promo">Descuentos −${money(q.discount)}</span>` : ''}${shipping ? `<span>Envío +${money(shipping)}</span>` : ''}</div>
    <div class="cart-total"><span>Total</span><span class="total">${money(total)}</span></div>
    <div class="fields"><label>Medio de pago<select class="pay">${PAYMENTS.map((p) => `<option ${p === sale.payment_method ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label>Costo de envío <span class="muted">(opcional)</span><input class="ship" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(sale.shipping)}"></label>
    <label>Cliente <span class="muted">(opcional)</span><input class="cust" value="${esc(sale.customer)}"></label></div>
    <div class="cart-actions"><button class="btn big ok sell">${icon('check')}Cobrar ${money(total)}</button>
    <button class="link danger clear">${icon('trash')}Vaciar venta</button></div>`;
  box.querySelectorAll('.qty').forEach((inp) => (inp.onchange = () => {
    const v = parseNum(inp.value);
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
  $('.ship', box).onchange = (e) => {
    sale.shipping = toCents(e.target.value) > 0 ? e.target.value : '';
    drawCart();
  };
  $('.clear', box).onclick = () => { cart.length = 0; drawCart(); };
  $('.sell', box).onclick = (e) => safe(async () => {
    e.target.disabled = true;
    try {
      const s = await api('POST', '/sales', {
        items: cart.map((l) => ({ product_id: l.product.id, qty: l.qty })),
        ...sale, shipping: toCents(sale.shipping),
      });
      cart.length = 0;
      sale.customer = '';
      sale.shipping = '';
      if (dlg.open) dlg.close();
      toast(`Venta #${s.id} registrada: ${money(s.total)}`);
      viewVenta();
    } finally { e.target.disabled = false; }
  });
}

// ---------- PRODUCTOS ----------
let productPage = 1; // se conserva al volver de editar un producto
async function viewProductos() {
  const [products, cats] = await Promise.all([get('/products?all=1'), get('/categories')]);
  $('#main').innerHTML = `<div class="page-head"><h2>Productos</h2>
    <div class="actions"><button class="btn secondary" id="cats">${icon('layers')}Categorías</button><button class="btn" id="new">${icon('plus')}Nuevo</button></div></div>
    <div class="search-field" style="margin-bottom:1rem">${icon('search')}<input type="search" id="q" placeholder="Buscar producto…" enterkeyhint="search" autocomplete="off"></div>
    <div class="card table-wrap"><table class="cards"><thead><tr><th>Producto</th><th>Categoría</th><th class="n">Costo</th><th class="n">Precio</th><th class="n">Stock</th><th></th></tr></thead>
    <tbody id="rows"></tbody></table></div><div id="pager"></div>`;
  const draw = () => {
    const match = matcher($('#q').value);
    const r = slicePage(products.filter((p) => match(p.name)), productPage, pageSize());
    productPage = r.page;
    $('#pager').innerHTML = pagerHtml(r, 'productos');
    $('#rows').innerHTML = r.rows.map((p) => `<tr class="${p.active ? '' : 'inactive'}">
      <td><div class="prod-name">${p.image_url ? `<img class="thumb" src="${esc(p.image_url)}" alt="" loading="lazy">` : `<span class="thumb ph">${icon('camera')}</span>`}
        <div><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="tag plain">inactivo</span>'}</div></div></td>
      <td data-label="Categoría">${esc(p.category ?? '—')}</td>
      <td class="n" data-label="Costo">${money(p.cost)}</td><td class="n" data-label="Precio">${money(p.price)}</td>
      <td class="n" data-label="Stock"><span class="tag ${p.stock <= p.min_stock ? 'warn' : 'ok'}">${qtyFmt(p.stock)} ${esc(p.unit)}</span></td>
      <td class="n actions"><button class="link" data-stock="${p.id}">${icon('stock')}Stock</button><button class="link" data-photo="${p.id}">${icon('camera')}Foto</button><button class="link" data-edit="${p.id}">${icon('edit')}Editar</button></td></tr>`).join('')
      || `<tr><td colspan="6"><div class="empty-state">${icon('search')}<p>No hay productos con ese nombre.</p></div></td></tr>`;
  };
  $('#q').oninput = () => { productPage = 1; draw(); }; draw();
  $('#pager').onclick = (e) => {
    const b = e.target.closest('[data-page]'); if (!b) return;
    productPage = +b.dataset.page; draw(); toTop();
  };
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
  p = p ?? { name: '', unit: 'u', price: 0, min_stock: 0, active: 1 };
  openForm(p.id ? 'Editar producto' : 'Nuevo producto', `<div class="fields">
    <label class="full">Nombre<input name="name" required value="${esc(p.name)}"></label>
    <label>Categoría<select name="category_id"><option value="">—</option>${cats.map((c) => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label>Precio ($)<input name="price" inputmode="decimal" required value="${fromCents(p.price)}"></label>
    <label>Se vende por<select name="unit">${unitOptions(Object.keys(UNITS), p.unit, (u) => UNITS[u].label)}</select></label>
    <label>Aviso stock mínimo<input name="min_stock" type="text" inputmode="decimal" autocomplete="off" value="${p.min_stock}"></label>
    <label>Estado<select name="active"><option value="1">Activo</option><option value="0" ${p.active ? '' : 'selected'}>Inactivo</option></select></label></div>
    <p class="muted">${p.id ? 'El stock y el costo se cargan desde <b>Stock</b>.' : 'Después de guardar vas a poder cargar el stock inicial y su costo.'}</p>`,
  async (d) => {
    const body = { ...d, price: toCents(d.price), active: d.active === '1' };
    const saved = await (p.id ? api('PUT', `/products/${p.id}`, body) : api('POST', '/products', body));
    toast('Producto guardado'); viewProductos();
    // Un producto nuevo arranca sin stock: se ofrece cargarlo enseguida.
    // (Se abre al cerrarse este diálogo, después de que se vacía.)
    if (!p.id) dlg.addEventListener('close', () => stockForm(saved), { once: true });
  });
  // Al pasar de g a kg o de cm a m (o al revés) se convierten precio y stock mínimo
  // (el servidor convierte el stock y el costo).
  const select = $('[name=unit]', dlg);
  let unit = select.value;
  select.onchange = () => {
    const apply = (name, fn) => {
      const input = $(`[name=${name}]`, dlg);
      const v = parseFloat(input.value.replace(',', '.'));
      if (Number.isFinite(v)) input.value = fn(v, unit, select.value);
    };
    if (compatible(unit).includes(select.value)) {
      apply('price', convertPrice);
      apply('min_stock', convert);
    }
    unit = select.value;
  };
}

// ---------- fotos (se suben directo a Cloudflare R2) ----------
async function photoDialog(p) {
  const { images } = await get('/config');
  if (!images) return toast('Las fotos todavía no están configuradas en el servidor (Cloudflare R2).', true);
  dlg.innerHTML = `<h2>Foto · ${esc(p.name)}</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>
    <div id="photoBox">${p.image_url ? `<img src="${esc(p.image_url)}" alt="" style="display:block;width:100%;border-radius:14px">`
      : `<div class="empty-state" style="background:var(--surface-2);border-radius:14px">${icon('camera')}<p>Este producto no tiene foto.</p></div>`}</div>
    <div class="form-actions">${p.image_url ? `<button class="btn secondary" id="rmPhoto">${icon('trash')}Quitar</button>` : ''}
      <label class="btn">${icon('camera')}${p.image_url ? 'Cambiar foto' : 'Sacar o elegir foto'}<input type="file" accept="image/*" id="file" hidden></label></div>`;
  $('#close', dlg).onclick = () => dlg.close();
  $('#rmPhoto', dlg)?.addEventListener('click', () => safe(async () => {
    await api('DELETE', `/products/${p.id}/image`);
    dlg.close(); toast('Foto quitada'); viewProductos();
  }));
  $('#file', dlg).onchange = (e) => safe(async () => {
    const file = e.target.files[0];
    if (!file) return;
    $('#photoBox', dlg).innerHTML = '<p class="muted">Subiendo foto…</p>';
    await uploadImage(file, (b) => api('POST', `/products/${p.id}/image-upload`, b), (key) => api('PUT', `/products/${p.id}/image`, { key }));
    dlg.close(); toast('Foto guardada'); viewProductos();
  });
  showDlg();
}

// Ingreso de mercadería (con su costo, que pasa a ser el costo del producto) o ajuste manual,
// más el historial de movimientos del producto.
const MOVE_LABEL = {
  inicial: 'Stock inicial', ingreso: 'Ingreso', ajuste: 'Ajuste', venta: 'Venta', anulacion: 'Venta anulada',
  reserva: 'Reserva', reserva_cancelada: 'Reserva cancelada', reserva_vencida: 'Reserva vencida',
};
function stockForm(p) {
  const units = compatible(p.unit);
  openForm(`Stock: ${p.name}`, `<p class="muted">Stock actual: <b>${qtyFmt(p.stock)} ${esc(p.unit)}</b> · Último costo: <b>${money(p.cost)}</b>${p.unit !== 'u' ? ` /${esc(p.unit)}` : ''}</p>
    <div class="fields">
    <label class="full">Tipo<select name="kind"><option value="ingreso">Ingreso de mercadería</option><option value="ajuste">Ajuste (rotura, recuento…)</option></select></label>
    <label><span id="qtyLabel">Cantidad que ingresa</span><input name="delta" type="text" inputmode="decimal" autocomplete="off" required autofocus></label>
    ${units.length > 1 ? `<label>En<select name="unit">${unitOptions(units, p.unit, (u) => UNITS[u].label)}</select></label>` : '<span></span>'}
    <label class="full" id="costField"><span id="costLabel"></span><input name="cost" type="text" inputmode="decimal" autocomplete="off" required></label>
    <label class="full">Nota <span class="muted">(opcional)</span><input name="note" autocomplete="off" maxlength="300"></label></div>
    <h3 style="margin-top:1rem">Historial</h3><div id="moves"><p class="muted">Cargando…</p></div>`,
  async (d) => {
    const delta = parseNum(d.delta);
    if (!Number.isFinite(delta) || !delta) throw new Error('Cantidad inválida');
    const body = { kind: d.kind, delta, unit: d.unit ?? p.unit, note: d.note };
    if (d.kind === 'ingreso') {
      if (!Number.isFinite(parseNum(d.cost))) throw new Error('Indicá el costo');
      body.cost = toCents(d.cost);
    }
    await api('POST', `/products/${p.id}/stock`, body); toast('Stock actualizado'); viewProductos();
  });
  const kind = $('[name=kind]', dlg), unit = $('[name=unit]', dlg), cost = $('[name=cost]', dlg);
  const sync = () => {
    const ingreso = kind.value === 'ingreso';
    $('#costField', dlg).hidden = !ingreso;
    cost.required = ingreso;
    $('#qtyLabel', dlg).textContent = ingreso ? 'Cantidad que ingresa' : 'Cantidad (negativa para descontar)';
    // El teclado decimal de iPhone no tiene signo menos: en los ajustes se usa el común.
    $('[name=delta]', dlg).inputMode = ingreso ? 'decimal' : 'text';
    const u = unit?.value ?? p.unit;
    $('#costLabel', dlg).textContent = u === 'u' ? 'Costo por unidad ($)' : `Costo por ${u} ($)`;
  };
  kind.onchange = sync;
  if (unit) unit.onchange = sync;
  sync();
  drawMoves(p, 1);
}

async function drawMoves(p, page) {
  const box = $('#moves', dlg);
  const r = await get(`/products/${p.id}/stock?page=${page}&size=${pageSize()}`).catch((e) => { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; });
  if (!r || !box.isConnected) return;
  const ref = (m) => m.sale_id ? ` · venta #${m.sale_id}` : m.order_id ? ` · reserva #${m.order_id}` : '';
  box.innerHTML = r.movements.map((m) => `<div class="kv"><span><b>${MOVE_LABEL[m.kind] ?? esc(m.kind)}</b>
      <span class="muted">${esc(m.created_at.slice(0, 16))}${ref(m)}</span>
      ${m.unit_cost !== null ? `<br><span class="muted">Costo ${money(m.unit_cost)}${m.unit !== 'u' ? ` /${esc(m.unit)}` : ''}</span>` : ''}
      ${m.note ? `<br><span class="muted">${esc(m.note)}</span>` : ''}</span>
      <span style="text-align:right"><b>${m.qty > 0 ? '+' : ''}${qtyFmt(m.qty)} ${esc(m.unit)}</b><br><span class="muted">queda ${qtyFmt(m.stock_after)}</span></span></div>`).join('')
    || '<p class="muted">Todavía no hay movimientos.</p>';
  box.insertAdjacentHTML('beforeend', pagerHtml(r, 'movimientos'));
  // Dentro del diálogo, se vuelve al título "Historial".
  box.onclick = async (e) => {
    const b = e.target.closest('[data-page]'); if (!b) return;
    await drawMoves(p, +b.dataset.page);
    box.previousElementSibling?.scrollIntoView({ block: 'start' });
  };
}

async function categoriesDialog() {
  const draw = async () => {
    const cats = await get('/categories');
    dlg.innerHTML = `<h2>Categorías</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>
      <ul class="cat-list">${cats.map((c) => `<li>${esc(c.name)} <button class="link danger" data-del="${c.id}">${icon('trash')}Borrar</button></li>`).join('') || '<li class="muted">Todavía no hay.</li>'}</ul>
      <form id="cf" class="inline-form"><input name="name" placeholder="Nueva categoría" required><button class="btn">${icon('plus')}Agregar</button></form>`;
    $('#close', dlg).onclick = () => { dlg.close(); viewProductos(); };
    $('#cf', dlg).onsubmit = (e) => { e.preventDefault(); safe(async () => { await api('POST', '/categories', { name: new FormData(e.target).get('name') }); draw(); }); };
    dlg.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => safe(async () => { await api('DELETE', `/categories/${b.dataset.del}`); draw(); })));
  };
  await draw(); showDlg();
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
  $('#main').innerHTML = `<div class="page-head"><h2>Promociones</h2><button class="btn" id="new">${icon('plus')}Nueva</button></div>
    <p class="page-sub">Se aplican solas al vender. Si un producto tiene varias promociones, se usa la que más descuenta (no se suman).</p>
    ${promos.map((p) => { const [s, c] = promoState(p); return `<div class="card item">
      <div class="item-main"><div class="item-title"><b>${esc(p.name)}</b><span class="tag ${c}">${s}</span></div>
        <div class="muted">${esc(promoDesc(p, products, cats))}${p.starts_on || p.ends_on ? ` · ${esc(p.starts_on ?? '…')} → ${esc(p.ends_on ?? '…')}` : ''}</div></div>
      <div class="item-actions"><button class="link" data-toggle="${p.id}">${icon(p.active ? 'pause' : 'play')}${p.active ? 'Pausar' : 'Activar'}</button><button class="link" data-edit="${p.id}">${icon('edit')}Editar</button><button class="link danger" data-del="${p.id}">${icon('trash')}Borrar</button></div></div>`; }).join('')
      || `<div class="card empty-state">${icon('tag')}<p><b>Todavía no hay promociones</b></p><p>Creá una para que se aplique sola al vender.</p></div>`}`;
  $('#new').onclick = () => promoForm(null, products, cats);
  $('#main').onclick = (e) => {
    const d = e.target.dataset, id = +(d.edit || d.del || d.toggle); if (!id) return;
    const p = promos.find((x) => x.id === id);
    if (d.edit) promoForm(p, products, cats);
    if (d.del) safe(async () => {
      const yes = await confirmDlg({
        title: `¿Borrar la promoción "${p.name}"?`, ok: 'Sí, borrar', danger: true,
        body: `<p class="muted">${esc(promoDesc(p, products, cats))}</p>
          <p class="muted">Deja de aplicarse en las ventas nuevas. Las ventas ya hechas no cambian. No se puede deshacer:
            si solo querés frenarla por un tiempo, usá <b>Pausar</b>.</p>`,
      });
      if (!yes) return;
      await api('DELETE', `/promotions/${id}`);
      toast('Promoción borrada');
      viewPromos();
    });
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
    <label id="fMin">Desde cantidad<input name="min_qty" type="text" inputmode="decimal" autocomplete="off" value="${p.min_qty}"></label>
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
// Porcentaje entero de una parte sobre un total ("—" si el total es 0).
const pct = (part, total) => (total > 0 ? `${Math.round((part / total) * 100)}%` : '—');

// Productos, envío y total de una venta (en el detalle y al confirmar la anulación).
// Con withCost muestra también el costo de cada línea (el del último ingreso al momento de vender) y la ganancia.
function saleDetailHtml(s, { withCost = false } = {}) {
  const net = (i) => i.qty * i.unit_price - i.discount;
  const cost = Math.round(s.items.reduce((a, i) => a + i.qty * i.unit_cost, 0));
  const products = s.items.reduce((a, i) => a + net(i), 0);
  const costLine = (i) => !withCost ? ''
    : i.unit_cost ? `<div class="muted">Costo ${money(Math.round(i.qty * i.unit_cost))} · ganancia ${money(Math.round(net(i) - i.qty * i.unit_cost))}</div>`
    : '<div class="muted">Sin costo cargado</div>';
  return `<table class="order-items"><tbody>${s.items.map((i) => `<tr><td>${esc(i.name)}${i.promo_name ? `<div class="promo">${icon('tag')}${esc(i.promo_name)}</div>` : ''}<div class="muted">${amount(i.qty, i.unit)} × ${money(i.unit_price)}</div>${costLine(i)}</td><td class="n">${money(net(i))}</td></tr>`).join('')}
    ${s.shipping ? `<tr><td>Envío</td><td class="n">${money(s.shipping)}</td></tr>` : ''}</tbody></table>
  <div class="cart-total"><span>Total</span><span class="total">${money(s.total)}</span></div>
  ${withCost ? `<div class="kv"><span>Costo de los productos <span class="muted">(${pct(cost, products)} de lo cobrado)</span></span><b>${money(cost)}</b></div>
    <div class="kv"><span>Ganancia estimada <span class="muted">(sin envío)</span></span><b>${money(Math.round(products - cost))}</b></div>` : ''}`;
}

async function viewHistorial() {
  const main = $('#main');
  main.innerHTML = `<div class="page-head"><h2>Ventas</h2><div class="date-range">
    <input type="date" id="from" value="${todayStr()}" aria-label="Desde"><span>a</span><input type="date" id="to" value="${todayStr()}" aria-label="Hasta"></div></div>
    <div id="rep"></div>`;
  let page = 1;
  const range = () => `from=${$('#from').value}&to=${$('#to').value}`;
  // Solo el detalle se pagina; el resumen es de todo el período.
  const drawSales = async () => {
    const list = await get(`/sales?${range()}&page=${page}&size=${pageSize()}`);
    page = list.page;
    $('#salesBox').innerHTML = `<table class="cards"><thead><tr><th>#</th><th>Fecha</th><th>Pago</th><th class="n">Total</th><th></th></tr></thead><tbody>
      ${list.sales.map((s) => `<tr class="${s.voided ? 'voided' : ''}"><td><b>#${s.id}</b> ${s.customer ? esc(s.customer) : ''}${s.voided ? ' <span class="tag plain">anulada</span>' : ''}</td>
        <td data-label="Fecha">${esc(s.created_at)}</td>
        <td data-label="Pago">${esc(s.payment_method)}</td><td class="n" data-label="Total">${money(s.total)}</td>
        <td class="n actions"><button class="link" data-view="${s.id}">${icon('eye')}Ver</button>${s.voided ? '' : `<button class="link danger" data-void="${s.id}">${icon('ban')}Anular</button>`}</td></tr>`).join('')
        || `<tr><td colspan="5"><div class="empty-state">${icon('receipt')}<p>Sin ventas en el período.</p></div></td></tr>`}
      </tbody></table>${pagerHtml(list, 'ventas')}`;
  };
  const load = () => safe(async () => {
    const r = await get(`/report?${range()}`);
    $('#rep').innerHTML = `<div class="stats">
      <div class="stat hl"><span class="label">Ingresos</span><b>${money(r.revenue)}</b></div>
      <div class="stat"><span class="label">Ventas</span><b>${r.sales}</b></div>
      <div class="stat"><span class="label">Costo de lo vendido</span><b>${money(r.cost)}</b><span class="sub">${pct(r.cost, r.products)} de lo cobrado en productos</span></div>
      <div class="stat"><span class="label">Ganancia estimada</span><b>${money(r.profit)}</b><span class="sub">margen ${pct(r.profit, r.products)}</span></div>
      <div class="stat"><span class="label">Descontado en promos</span><b>${money(r.discounts)}</b></div>
      ${r.shipping ? `<div class="stat"><span class="label">Envíos cobrados</span><b>${money(r.shipping)}</b></div>` : ''}</div>
      ${r.no_cost ? `<p class="notice warn">${icon('alert')}<span>${r.no_cost === 1 ? 'Una línea de venta se hizo' : `${r.no_cost} líneas de venta se hicieron`} cuando el producto todavía no tenía costo:
        cuentan con costo $0, así que la ganancia figura más alta. Las ventas guardan el costo del momento, por eso cargar el costo después no las cambia.</span></p>` : ''}
      <div class="grid two"><div>
      <div class="card table-wrap"><h3>Detalle</h3><div id="salesBox"></div></div></div><div>
      <div class="card"><h3>Más vendidos</h3>${r.top.map((t) => `<div class="kv"><span>${esc(t.name)} <span class="muted">×${amount(t.qty, t.unit)}</span>
        <br><span class="muted small">${t.cost ? `costo ${money(t.cost)} · ganancia ${money(Math.round(t.revenue - t.cost))}` : 'sin costo cargado'}</span></span><b>${money(t.revenue)}</b></div>`).join('') || '<p class="muted">—</p>'}</div>
      <div class="card"><h3>Por medio de pago</h3>${r.byPayment.map((t) => `<div class="kv"><span style="text-transform:capitalize">${esc(t.payment_method)} <span class="muted">(${t.sales})</span></span><b>${money(t.total)}</b></div>`).join('') || '<p class="muted">—</p>'}</div>
      <div class="card"><h3>${icon('alert')}Stock bajo</h3>${r.lowStock.map((p) => `<div class="kv"><span>${esc(p.name)}</span><span class="tag warn">${qtyFmt(p.stock)} ${esc(p.unit)}</span></div>`).join('') || '<p class="muted">Todo en orden.</p>'}</div></div></div>`;
    await drawSales();
    $('#rep').onclick = (e) => {
      const d = e.target.closest('button')?.dataset ?? {};
      if (d.page) { page = +d.page; return safe(async () => { await drawSales(); toTop(); }); }
      if (d.view) safe(async () => {
        const s = await get(`/sales/${d.view}`);
        dlg.innerHTML = `<h2>Venta #${s.id}</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>${saleDetailHtml(s, { withCost: true })}`;
        $('#close', dlg).onclick = () => dlg.close(); showDlg();
      });
      if (d.void) safe(async () => {
        const s = await get(`/sales/${d.void}`);
        const yes = await confirmDlg({
          title: `¿Anular la venta #${s.id}?`, ok: `${icon('ban')}Anular venta`, danger: true,
          body: `<p class="muted">${esc(s.created_at.slice(0, 16))} · ${esc(s.payment_method)}${s.customer ? ` · ${esc(s.customer)}` : ''}</p>
            ${saleDetailHtml(s)}
            <p class="notice warn">${icon('alert')}<span>El stock de estos productos vuelve a estar disponible y la venta deja de contar en los reportes. No se puede deshacer.</span></p>`,
        });
        if (!yes) return;
        await api('POST', `/sales/${s.id}/void`);
        toast('Venta anulada');
        load();
      });
    };
  });
  $('#from').onchange = $('#to').onchange = () => { page = 1; load(); }; load();
}

// ---------- RESERVAS ----------
const ORDER_STATUS = {
  pendiente: ['Pendiente', 'pending'], lista: ['Lista', 'ok'], entregada: ['Entregada', ''], cancelada: ['Cancelada', ''], vencida: ['Vencida', ''],
};
let orderFilter = 'pendiente', orderPage = 1;
const fmtDateTime = (s) => new Date(s.replace(' ', 'T')).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// Link de WhatsApp para números argentinos cargados como "381 555-1234", "0381...", "+54 9 381...".
function waLink(phone, text) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (!d.startsWith('54')) d = '549' + d.replace(/^0/, '');
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

function readyMessage(o, shipping) {
  const ready = o.delivery === 'envio' ? `ya está lista y te la enviamos a ${addressText(o.address)}` : 'ya está lista para retirar';
  return `¡Hola ${o.customer_name.split(' ')[0]}! Tu reserva #${o.id} de Tejidos TUC ${ready}:\n\n`
    + o.items.map((i) => `• ${i.name} ×${amount(i.qty, i.unit)}: ${money(i.qty * i.unit_price - i.discount)}`
      + (i.promo_name ? ` (${i.promo_name})` : '')).join('\n')
    + (shipping ? `\n• Envío: ${money(shipping)}` : '')
    + `\n\nTotal: ${money(o.total + shipping)}.`;
}

// Aviso al cadete: el paquete está listo para retirar en el local, y adónde llevarlo.
function courierMessage(o) {
  return `¡Hola ${o.courier_name.split(' ')[0]}! Ya está listo para retirar en Tejidos TUC el paquete de la reserva #${o.id}.\n\n`
    + `Entregar a: ${o.customer_name}${o.customer_phone ? ` (${o.customer_phone})` : ''}\n`
    + `Dirección: ${addressText(o.address)}\n`
    + `Mapa: ${mapsLink(o.address)}`
    + (o.note ? `\nNota del cliente: ${o.note}` : '')
    + `\n\nTotal del pedido: ${money(o.total + o.shipping)}.`;
}

function notifyCourier(o) {
  const text = courierMessage(o);
  dlg.innerHTML = `<h2>Avisar a ${esc(o.courier_name)}</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>
    <p class="muted">Mensaje:</p><p class="order-note" style="white-space:pre-line;overflow-wrap:anywhere">${esc(text)}</p>
    <div class="form-actions"><a class="btn whatsapp" id="send" target="_blank" rel="noopener" href="${esc(waLink(o.courier_phone, text))}">${icon('chat')}Enviar por WhatsApp</a></div>`;
  $('#close', dlg).onclick = $('#send', dlg).onclick = () => dlg.close();
  showDlg();
}

// Quién lleva una reserva con envío: un cadete propio, una cadetería externa o nadie todavía.
async function courierForm(o) {
  const list = await get('/couriers');
  const value = o.courier_external ? 'externa' : (o.courier_id ?? '');
  const opt = (v, text) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${esc(text)}</option>`;
  openForm(`Cadete para la reserva #${o.id}`, `<label>Lo lleva<select name="courier_id">
      ${opt('', 'Sin asignar')}${list.map((c) => opt(c.id, c.name)).join('')}${opt('externa', 'Cadetería externa')}</select></label>
    <p class="muted">${list.length ? '' : 'Todavía no cargaste cadetes propios: se agregan en <b>Más → Cadetes</b>. '}Con una cadetería externa el envío se coordina por fuera de la app.</p>`,
  async (f) => { await api('PUT', `/orders/${o.id}/courier`, { courier_id: f.courier_id || null }); toast('Cadete guardado'); viewReservas(); });
}

const courierLabel = (o) => o.courier_name ? `Cadete: ${esc(o.courier_name)}` : o.courier_external ? 'Cadetería externa' : 'Sin cadete asignado';

// Avisar por WhatsApp: permite anotar el envío (opcional) antes de abrir el chat.
// Es un enlace y no un window.open para que el navegador no lo bloquee como popup.
// El envío se guarda mientras se escribe (y con keepalive al tocar Enviar): en el celular,
// al saltar a WhatsApp la página queda en segundo plano y un pedido común puede cortarse.
function notifyOrder(o) {
  dlg.innerHTML = `<h2>Avisar a ${esc(o.customer_name)}</h2><button class="icon-btn dlg-close" id="close" aria-label="Cerrar">${icon('x')}</button>
    <label>Costo de envío <span class="muted">(opcional)</span><input id="ship" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${o.shipping ? fromCents(o.shipping) : ''}"></label>
    <p class="muted">Mensaje:</p><p class="order-note" id="msg" style="white-space:pre-line"></p>
    <div class="form-actions"><a class="btn whatsapp" id="send" target="_blank" rel="noopener">${icon('chat')}Enviar por WhatsApp</a></div>`;
  const ship = $('#ship', dlg), send = $('#send', dlg);
  const cents = () => Math.max(0, toCents(ship.value));
  let saved = o.shipping, timer;
  const save = () => {
    clearTimeout(timer);
    const c = cents();
    if (c === saved) return;
    saved = c;
    fetch(`/api/gestion/orders/${o.id}/shipping`, {
      method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shipping: c }),
    }).then((r) => {
      if (!r.ok) throw new Error();
      if (!dlg.open) viewReservas();
    }).catch(() => { saved = null; toast('No se pudo guardar el envío', true); });
  };
  const update = () => { const text = readyMessage(o, cents()); $('#msg', dlg).textContent = text; send.href = waLink(o.customer_phone, text); };
  ship.oninput = () => { update(); clearTimeout(timer); timer = setTimeout(save, 500); };
  update();
  dlg.addEventListener('close', () => { save(); viewReservas(); }, { once: true });
  $('#close', dlg).onclick = () => dlg.close();
  send.onclick = () => { save(); dlg.close(); };
  showDlg();
}

async function viewReservas() {
  const [list, counts, settings] = await Promise.all([get(`/orders?status=${orderFilter}&page=${orderPage}`), get('/orders/counts'), get('/settings')]);
  const { orders } = list;
  orderPage = list.page;
  $('#main').innerHTML = `<div class="page-head"><h2>Reservas</h2>
      <button class="link" id="days">${icon('clock')}Se guardan ${settings.reserva_dias} días</button></div>
    <div class="chips-row">${Object.entries(ORDER_STATUS).map(([k, [label]]) =>
      `<button class="chip ${k === orderFilter ? 'on' : ''}" data-filter="${k}">${label}${counts[k] ? `<span class="count">${counts[k]}</span>` : ''}</button>`).join('')}</div>
    ${orders.map((o) => {
      const [label, cls] = ORDER_STATUS[o.status];
      const open = o.status === 'pendiente' || o.status === 'lista';
      const wa = o.status === 'lista' && waLink(o.customer_phone, '');
      return `<div class="card">
        <div class="order-head"><div><b>#${o.id} · ${esc(o.customer_name)}</b>
          <div class="order-meta"><span>${esc(o.customer_email)}</span>${o.customer_phone ? `<span>${esc(o.customer_phone)}</span>` : ''}</div></div>
          <span class="tag ${cls}">${label}</span></div>
        <div class="order-meta"><span>${icon('clock')}Reservada ${esc(fmtDateTime(o.created_at))}</span>${open ? `<span>Vence ${esc(fmtDateTime(o.expires_at))}</span>` : ''}</div>
        ${o.delivery === 'envio'
          ? `<a class="order-addr" href="${esc(mapsLink(o.address))}" target="_blank" rel="noopener">${icon('truck')}<span><b>Envío a domicilio</b><br>${esc(addressText(o.address))}</span>${icon('pin')}</a>`
          : `<div class="order-meta"><span>${icon('bag')}Retira en el local</span></div>`}
        ${o.delivery === 'envio' && (open || o.courier_id || o.courier_external) ? `<div class="order-meta order-courier"><span>${icon('user')}${courierLabel(o)}</span>
          ${open ? `<button class="link" data-courier="${o.id}">${o.courier_id || o.courier_external ? 'Cambiar' : 'Asignar'}</button>` : ''}</div>` : ''}
        <table class="order-items"><tbody>${o.items.map((i) => `<tr><td>${esc(i.name)}${i.promo_name ? `<div class="promo">${icon('tag')}${esc(i.promo_name)}</div>` : ''}</td>
          <td class="n">×${amount(i.qty, i.unit)}</td><td class="n">${money(i.qty * i.unit_price - i.discount)}</td></tr>`).join('')}
          ${o.shipping ? `<tr><td>Envío</td><td></td><td class="n">${money(o.shipping)}</td></tr>` : ''}</tbody></table>
        ${o.note ? `<p class="order-note">${icon('note')}<span>${esc(o.note)}</span></p>` : ''}
        <div class="order-foot"><span class="total">${money(o.total + o.shipping)}</span>
          <div class="order-actions">
            ${open ? `<button class="link danger" data-cancel="${o.id}">Cancelar</button>` : ''}
            ${o.status === 'pendiente' ? `<button class="btn secondary" data-ready="${o.id}">${icon('check')}Marcar lista</button>` : ''}
            ${wa ? `<button class="btn whatsapp" data-notify="${o.id}">${icon('chat')}Avisar</button>` : ''}
            ${o.status === 'lista' && o.courier_id && waLink(o.courier_phone, '') ? `<button class="btn whatsapp" data-courier-notify="${o.id}">${icon('truck')}Avisar al cadete</button>` : ''}
            ${open ? `<button class="btn ok" data-deliver="${o.id}">Entregar y cobrar</button>` : ''}
          </div></div></div>`;
    }).join('') || `<div class="card empty-state">${icon('package')}<p>No hay reservas en este estado.</p></div>`}
    ${pagerHtml(list, 'reservas')}`;

  $('#main').onclick = (e) => {
    const d = e.target.dataset;
    if (e.target.id === 'days') {
      return openForm('Días que se guarda una reserva', `<label>Días<input name="reserva_dias" type="number" min="1" max="60" value="${settings.reserva_dias}" required></label>
        <p class="muted">Pasado ese plazo la reserva vence y el stock vuelve a estar disponible. Al marcarla como lista, el plazo se renueva.</p>`,
      async (f) => { await api('PUT', '/settings', f); toast('Guardado'); viewReservas(); });
    }
    if (d.filter) { orderFilter = d.filter; orderPage = 1; return safe(viewReservas); }
    if (d.page) { orderPage = +d.page; return safe(async () => { await viewReservas(); toTop(); }); }
    if (d.notify) return notifyOrder(orders.find((o) => o.id === +d.notify));
    if (d.courierNotify) return notifyCourier(orders.find((o) => o.id === +d.courierNotify));
    if (d.courier) return safe(() => courierForm(orders.find((o) => o.id === +d.courier)));
    if (d.ready) return safe(async () => { await api('POST', `/orders/${d.ready}/ready`, {}); toast('Reserva lista'); orderFilter = 'lista'; orderPage = 1; go('reservas'); });
    if (d.deliver) {
      const o = orders.find((x) => x.id === +d.deliver);
      return openForm(`Entregar reserva #${d.deliver}`, `<label>Medio de pago<select name="payment_method">
          ${PAYMENTS.map((p) => `<option>${p}</option>`).join('')}</select></label>
        <label>Costo de envío <span class="muted">(opcional)</span><input name="shipping" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${o?.shipping ? fromCents(o.shipping) : ''}"></label>
        <p class="muted">Se registra como venta con los precios del momento de la reserva. El envío se suma al total.</p>`,
      async (f) => { await api('POST', `/orders/${d.deliver}/deliver`, { ...f, shipping: toCents(f.shipping) }); toast('Entregada y registrada como venta'); go('reservas'); });
    }
    if (d.cancel) {
      const o = orders.find((x) => x.id === +d.cancel);
      return safe(async () => {
        const yes = await confirmDlg({
          title: `¿Cancelar la reserva #${o.id}?`, ok: 'Sí, cancelar', danger: true,
          body: `<p><b>${esc(o.customer_name)}</b> · ${money(o.total + o.shipping)}</p>
            <p class="muted">Los productos vuelven a quedar disponibles en el stock. No se puede deshacer.</p>`,
        });
        if (!yes) return;
        await api('POST', `/orders/${o.id}/cancel`, {});
        toast('Reserva cancelada');
        go('reservas');
      });
    }
  };
}

// ---------- CLIENTES ----------
async function viewClientes() {
  const list = await get('/customers');
  $('#main').innerHTML = `<div class="page-head"><h2>Clientes</h2></div><p class="page-sub">Cuentas creadas desde el catálogo. Si alguien olvida su contraseña, le podés poner una nueva.</p>
    ${list.map((c) => `<div class="card item"><div class="item-main row" style="flex-wrap:nowrap;gap:.8rem"><span class="avatar">${esc(c.name.trim()[0]?.toUpperCase() ?? '')}</span>
        <div style="min-width:0"><b>${esc(c.name)}</b><div class="muted" style="overflow-wrap:anywhere">${esc(c.email)}${c.phone ? ` · ${esc(c.phone)}` : ''}</div>
          ${c.address ? `<a class="muted addr" href="${esc(mapsLink(c.address))}" target="_blank" rel="noopener">${icon('pin')}${esc(addressText(c.address))}</a>` : ''}</div></div>
      <div class="item-actions"><button class="link" data-pw="${c.id}">${icon('key')}Nueva contraseña</button></div></div>`).join('')
      || `<div class="card empty-state">${icon('users')}<p>Todavía no hay clientes registrados.</p></div>`}`;
  $('#main').onclick = (e) => {
    const id = +e.target.dataset.pw; if (!id) return;
    const c = list.find((x) => x.id === id);
    openForm(`Nueva contraseña para ${c.name}`, `<label>Contraseña nueva (mínimo 8)<input name="password" minlength="8" required></label>`,
      async (d) => { await api('POST', `/customers/${id}/password`, d); toast('Contraseña actualizada'); });
  };
}

// ---------- CADETES ----------
async function viewCadetes() {
  const list = await get('/couriers');
  $('#main').innerHTML = `<div class="page-head"><h2>Cadetes</h2><button class="btn" id="new">${icon('plus')}Nuevo</button></div>
    <p class="page-sub">Los cadetes propios se asignan a las reservas con envío y se les avisa por WhatsApp cuando el paquete está listo. Las cadeterías externas se coordinan por fuera de la app.</p>
    ${list.map((c) => `<div class="card item"><div class="item-main row" style="flex-wrap:nowrap;gap:.8rem"><span class="avatar">${esc(c.name.trim()[0]?.toUpperCase() ?? '')}</span>
        <div style="min-width:0"><b>${esc(c.name)}</b><div class="muted">${esc(c.phone)}${c.open_orders ? ` · ${c.open_orders} ${c.open_orders === 1 ? 'envío' : 'envíos'} en curso` : ''}</div>
          ${c.note ? `<div class="muted">${esc(c.note)}</div>` : ''}</div></div>
      <div class="item-actions"><button class="link" data-edit="${c.id}">${icon('edit')}Editar</button><button class="link danger" data-del="${c.id}">${icon('trash')}Dar de baja</button></div></div>`).join('')
      || `<div class="card empty-state">${icon('truck')}<p><b>Todavía no hay cadetes</b></p><p>Cargá los cadetes propios para asignarles los envíos.</p></div>`}`;
  $('#new').onclick = () => courierEdit(null);
  $('#main').onclick = (e) => {
    const d = e.target.dataset, id = +(d.edit || d.del); if (!id) return;
    const c = list.find((x) => x.id === id);
    if (d.edit) courierEdit(c);
    if (d.del) safe(async () => {
      const yes = await confirmDlg({
        title: `¿Dar de baja a ${c.name}?`, ok: 'Sí, dar de baja', danger: true,
        body: `<p class="muted">Deja de aparecer para asignar envíos. Las reservas ya entregadas siguen mostrando que las llevó.</p>
          ${c.open_orders ? `<p><b>Tiene ${c.open_orders === 1 ? '1 envío en curso, que queda' : `${c.open_orders} envíos en curso, que quedan`} sin cadete.</b></p>` : ''}`,
      });
      if (!yes) return;
      await api('DELETE', `/couriers/${id}`);
      toast('Cadete dado de baja');
      viewCadetes();
    });
  };
}

function courierEdit(c) {
  c = c ?? { name: '', phone: '', note: '' };
  openForm(c.id ? 'Editar cadete' : 'Nuevo cadete', `<label>Nombre<input name="name" required maxlength="100" value="${esc(c.name)}"></label>
    <label>Celular (WhatsApp)<input name="phone" type="tel" required value="${esc(c.phone)}" placeholder="381 555-1234"></label>
    <label>Nota <span class="muted">(opcional)</span><input name="note" maxlength="200" value="${esc(c.note ?? '')}" placeholder="Ej: moto, zona sur"></label>`,
  async (f) => {
    await (c.id ? api('PUT', `/couriers/${c.id}`, f) : api('POST', '/couriers', f));
    toast('Cadete guardado'); viewCadetes();
  });
}

safe(start);
