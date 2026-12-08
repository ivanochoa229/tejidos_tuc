# Tejidos TUC

App web para gestionar una mercería: productos y stock, ventas, promociones y reportes.

Hecha con Node.js 22.13+ y sin dependencias: SQLite viene integrado en Node y el frontend es JS puro. No hace falta `npm install`.

```bash
npm start        # http://localhost:3000
npm run dev      # reinicia al guardar cambios
npm test
```

Las variables de entorno están en `.env.example`. Para cargarlas: `node --env-file=.env src/server.js`.

## Docker

```bash
docker compose up -d --build                                              # http://localhost:3000
docker compose exec app npm run create-admin -- mama@ejemplo.com "Nombre"
docker compose down
```

Necesita el archivo `.env`. La base queda en `./data`, fuera del contenedor.

## Fotos (Cloudflare R2)

Las fotos no se guardan en el servidor. El celular achica la foto (máximo 1200 px, WebP) y la sube **directo** al bucket de R2 con una URL firmada que genera el servidor. Sin las variables `R2_*` la app funciona igual, pero sin fotos.

1. En Cloudflare, crear un bucket de R2 y habilitar el acceso público: dominio propio o `r2.dev`. Esa URL va en `R2_PUBLIC_URL`.
2. Crear un token de API de R2 con permiso **Object Read & Write** sobre ese bucket. Eso da `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY`. `R2_ACCOUNT_ID` figura en el panel de R2.
3. En *Settings → CORS policy* del bucket, permitir las subidas desde el dominio de la app:
   ```json
   [{ "AllowedOrigins": ["https://tu-dominio.com"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```

## Usuarios

La app tiene una sola dirección y lo que se ve depende del rol: en `/`, el administrador ve el panel de gestión y los clientes (o quien no inició sesión), el catálogo. El admin ingresa desde el mismo botón *Ingresar* del catálogo y, para ver el catálogo como un cliente, usa *Ver catálogo* (`/?catalogo`).

- **Administrador**: se crea desde la consola:
  ```bash
  npm run create-admin -- mama@ejemplo.com "Nombre"
  ```
  Si el email ya existe, le cambia la contraseña y le da rol admin.
- **Clientes**: se registran con email y contraseña. Si olvidan la clave, el admin pone una nueva desde *Clientes* en el panel.

Las contraseñas se guardan con scrypt. Las sesiones usan una cookie HttpOnly que dura 30 días. Los intentos de login están limitados.

El panel está pensado para el celular: tiene una barra de pestañas abajo y, en *Vender*, el carrito se abre desde la barra con el total. En pantallas grandes, las pestañas van arriba y el carrito queda al costado.

## Stock y costo

El stock y el costo no se editan desde el producto: se cargan con el botón **Stock**.

- **Ingreso de mercadería**: suma stock e indica cuánto costó por unidad (o por g, kg, cm, m). Ese pasa a ser el costo del producto, que es el que se usa para calcular la ganancia de las ventas.
- **Ajuste**: suma o resta sin costo (roturas, recuentos), con una nota opcional.

Cada cambio de stock (ingresos, ajustes, ventas, anulaciones y reservas) queda en el historial del producto, con la fecha, la cantidad, el costo si corresponde y el stock que quedó.

## Reservas

1. El cliente arma el pedido en el catálogo y reserva (requiere cuenta). El stock queda apartado.
2. En *Reservas*, el admin la marca como **lista** (eso renueva el plazo) y le avisa por WhatsApp con un toque.
3. Al retirar, **Entregar y cobrar** registra la venta con los precios del momento en que reservó.

Al reservar, el cliente elige **retiro en el local** o **envío a domicilio**. Para el envío se usa la dirección de su perfil o una que escriba para ese pedido. Si no tenía una en el perfil, la que escriba queda guardada ahí. Cada reserva guarda su propia copia de la dirección. En lugar de escribirla, el cliente puede copiarla de la app de Google Maps (*Compartir → Copiar*) y pegarla: el campo tiene un instructivo con los pasos. Así se pega la dirección junto con el enlace al punto exacto. En *Reservas*, la dirección abre ese enlace o, si no hay, una búsqueda en Google Maps. Son enlaces comunes: no se usa la API de Google y no tiene costo. El aviso por WhatsApp dice adónde se envía.

Si no se retira en el plazo configurado (3 días por defecto, editable en *Reservas*), la reserva vence y el stock vuelve. El cliente o el admin también pueden cancelarla. Cada cliente puede tener como máximo 5 reservas abiertas.

## Estructura

- `src/server.js`: servidor HTTP, cookies, archivos estáticos y qué página de inicio ve cada rol
- `src/router.js`: router mínimo con permisos por prefijo
- `src/routes/`: rutas de la API (`auth`, `admin`, `public`, `me`)
- `src/auth.js`: usuarios, contraseñas y sesiones
- `src/sales.js`: cálculo y registro de ventas
- `src/orders.js`: reservas
- `src/r2.js`: URLs firmadas (AWS SigV4) para Cloudflare R2
- `src/db.js`: esquema SQLite con migraciones (`PRAGMA user_version`)
- `src/promos.js`: cálculo de promociones (porcentaje, monto fijo, NxM)
- `public/index.html`, `public/catalog.js`: catálogo para clientes (pensado para celular)
- `public/panel.html`, `public/panel.js`: panel de gestión (se sirve en `/` cuando la sesión es de un admin)
- `test/`: tests con `node:test`

Los importes se guardan en centavos (enteros) y las cantidades admiten decimales. Cada producto se vende por unidad, gramo, kilo, centímetro o metro, y su precio es por esa unidad. Entre g y kg, y entre cm y m, se convierte solo (`public/units.js`). Las promos "N x M" y de monto fijo solo aplican a productos por unidad, metro o kilo.

La versión anterior en Spring Boot/Java está en el historial de git.
