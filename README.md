# Tejidos TUC

App web para gestionar una mercería: productos y stock, ventas, promociones y reportes.

Hecha con Node.js 22.13+ y sin dependencias: SQLite viene integrado en Node y el frontend es JS puro. No hace falta `npm install`.

```bash
npm start        # http://localhost:3000
npm run dev      # reinicia al guardar cambios
npm test
```

Variables de entorno opcionales: `PORT`, `DB_PATH` (default `./data/tejidos.db`), `NODE_ENV=production` (cookies `Secure`, requiere HTTPS).

## Usuarios

- **Administrador**: entra al panel en `/admin/`. Se crea desde la consola:
  ```bash
  npm run create-admin -- mama@ejemplo.com "Nombre"
  ```
  Si el email ya existe, le cambia la contraseña y le da rol admin.
- **Clientes**: se registran con email y contraseña. Si olvidan la clave, el admin pone una nueva desde *Clientes* en el panel.

Las contraseñas se guardan con scrypt. Las sesiones usan una cookie HttpOnly que dura 30 días. Los intentos de login están limitados.

## Estructura

- `src/server.js`: servidor HTTP, cookies y archivos estáticos
- `src/router.js`: router mínimo con permisos por prefijo
- `src/routes/`: rutas de la API (`auth`, `admin`, `public`)
- `src/auth.js`: usuarios, contraseñas y sesiones
- `src/sales.js`: cálculo y registro de ventas
- `src/db.js`: esquema SQLite con migraciones (`PRAGMA user_version`)
- `src/promos.js`: cálculo de promociones (porcentaje, monto fijo, NxM)
- `public/`: catálogo público para clientes (en `/`, pensado para celular)
- `public/admin/`: panel de gestión (en `/admin/`)
- `test/`: tests con `node:test`

Los importes se guardan en centavos (enteros) y las cantidades admiten decimales, para vender por metro.

La versión anterior en Spring Boot/Java está en el historial de git.
