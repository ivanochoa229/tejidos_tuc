// Crea un usuario administrador o le cambia la contraseña.
//   npm run create-admin -- mama@ejemplo.com "Nombre"
// Pide la contraseña por consola (o la toma de ADMIN_PASSWORD).
import { createInterface } from 'node:readline/promises';
import { openDb } from './db.js';
import { createAuth } from './auth.js';

const [, , emailArg, name = 'Administrador'] = process.argv;
if (!emailArg) {
  console.error('Uso: npm run create-admin -- <email> [nombre]');
  process.exit(1);
}

let pass = process.env.ADMIN_PASSWORD;
if (!pass) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  pass = await rl.question('Contraseña (mínimo 8 caracteres): ');
  rl.close();
}

const db = openDb(process.env.DB_PATH);
const auth = createAuth(db);
try {
  const existing = db.prepare('SELECT id FROM users WHERE email=?').get(emailArg.trim().toLowerCase());
  if (existing) {
    await auth.setPassword(existing.id, pass);
    db.prepare(`UPDATE users SET role='admin' WHERE id=?`).run(existing.id);
    console.log(`Contraseña actualizada y rol admin asignado a ${emailArg}`);
  } else {
    await auth.createUser({ email: emailArg, password: pass, name, role: 'admin' });
    console.log(`Administrador ${emailArg} creado`);
  }
} catch (e) {
  console.error('Error:', e.message);
  process.exit(1);
}
