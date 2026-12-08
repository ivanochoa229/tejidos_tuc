import { createLimiter, publicUser } from '../auth.js';
import { createImages } from '../images.js';

// Rutas del cliente logueado. Se montan en /api/me.
export function meRoutes(orders, auth, r2) {
  const images = createImages(r2);
  const profile = (id) => publicUser(auth.getUser(id), images.url);
  // Pedir la contraseña para cambiar el email no sirve si se puede probar sin límite.
  const limit = createLimiter(10, 15 * 60 * 1000);

  // El celular del cadete es para el local, no para el cliente.
  const mine = ({ courier_phone, ...o }) => o;

  return [
    ['GET', '/orders', ({ user }) => orders.list({ userId: user.id }).map(mine)],
    ['POST', '/orders', ({ user, body }) => mine(orders.create(user.id, body))],
    ['POST', '/orders/:id/cancel', ({ user, params }) => mine(orders.cancel(params.id, { userId: user.id }))],
    ['PUT', '/orders/:id/address', ({ user, params, body }) => mine(orders.setAddress(params.id, { userId: user.id, address: body.address }))],
    ['GET', '/settings', () => ({ reserva_dias: orders.reservaDias(), images: images.enabled })],

    // Mi perfil: el nombre no se cambia acá; el email, el celular, la dirección y la foto sí (todo opcional).
    ['GET', '/profile', ({ user }) => profile(user.id)],
    ['PUT', '/profile', async ({ user, body, ip }) => {
      if (body.email !== undefined && String(body.email).trim().toLowerCase() !== user.email) limit(`${ip}:${user.id}`);
      await auth.updateProfile(user.id, body);
      return profile(user.id);
    }],
    // Foto de perfil, en dos pasos como las de productos: URL firmada y después confirmar.
    ['POST', '/avatar-upload', ({ user, body }) => images.uploadUrl('avatars', user.id, body)],
    ['PUT', '/avatar', async ({ user, body }) => {
      const key = await images.confirm('avatars', user.id, body.key);
      auth.setAvatar(user.id, key);
      if (user.avatar_key && user.avatar_key !== key) images.remove(user.avatar_key);
      return profile(user.id);
    }],
    ['DELETE', '/avatar', ({ user }) => {
      auth.setAvatar(user.id, null);
      images.remove(user.avatar_key);
      return profile(user.id);
    }],
  ];
}
