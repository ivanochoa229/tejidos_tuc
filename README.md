# Tejidos TUC

App web para gestionar una mercería: productos y stock, ventas, promociones y reportes.

Hecha con Node.js 22.13+ y sin dependencias: SQLite viene integrado en Node y el frontend es JS puro. No hace falta `npm install`.

```bash
npm start        # http://localhost:3000
npm run dev      # reinicia al guardar cambios
npm test
```

Variables de entorno opcionales: `PORT`, `DB_PATH` (default `./data/tejidos.db`).

## Estructura

- `src/server.js`: servidor HTTP y archivos estáticos
- `src/api.js`: rutas de la API
- `src/db.js`: esquema SQLite
- `src/promos.js`: cálculo de promociones (porcentaje, monto fijo, NxM)
- `public/`: interfaz web
- `test/`: tests con `node:test`

Los importes se guardan en centavos (enteros) y las cantidades admiten decimales, para vender por metro.

La versión anterior en Spring Boot/Java está en el historial de git.
