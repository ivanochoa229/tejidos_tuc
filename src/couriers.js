import { tx } from './db.js';
import { bad, notFound, str } from './http.js';
import { phone } from './auth.js';
import { ACTIVE } from './orders.js';

// Cadetes propios del local: se les asignan las reservas con envío y se les avisa por WhatsApp.
export function createCouriers(db) {
  const q = (sql) => db.prepare(sql);
  const open = ACTIVE.map((s) => `'${s}'`).join(',');

  function input(b) {
    const ph = phone(b.phone);
    if (!ph) throw bad('Falta el celular: es por donde se le avisa');
    return { name: str(b.name, 'nombre', { max: 100 }), phone: ph, note: str(b.note, 'nota', { required: false, max: 200 }) };
  }

  // Activos, con cuántos envíos abiertos tiene asignados cada uno.
  const list = () => q(`SELECT c.*, (SELECT COUNT(*) FROM orders o WHERE o.courier_id = c.id AND o.status IN (${open})) AS open_orders
                        FROM couriers c WHERE c.active = 1 ORDER BY c.name`).all();

  const get = (id) => {
    const c = q('SELECT * FROM couriers WHERE id=? AND active=1').get(id);
    if (!c) throw notFound();
    return c;
  };

  function create(b) {
    const c = input(b);
    return get(Number(q('INSERT INTO couriers (name, phone, note) VALUES (?,?,?)').run(c.name, c.phone, c.note).lastInsertRowid));
  }

  function update(id, b) {
    get(id);
    const c = input(b);
    q('UPDATE couriers SET name=?, phone=?, note=? WHERE id=?').run(c.name, c.phone, c.note, id);
    return get(id);
  }

  // Baja: las reservas abiertas que tenía asignadas quedan sin cadete; las cerradas lo conservan.
  function remove(id) {
    get(id);
    return tx(db, () => {
      const { changes } = q(`UPDATE orders SET courier_id=NULL WHERE courier_id=? AND status IN (${open})`).run(id);
      q('UPDATE couriers SET active=0 WHERE id=?').run(id);
      return { ok: true, unassigned: changes };
    });
  }

  return { list, get, create, update, remove };
}
