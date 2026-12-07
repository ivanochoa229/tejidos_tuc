import { createLimiter, publicUser } from '../auth.js';
import { createImages } from '../images.js';

export function authRoutes(auth, r2) {
  const limit = createLimiter(10, 15 * 60 * 1000);
  const images = createImages(r2);
  const toPublic = (u) => publicUser(u, images.url);

  const startSession = (ctx, user) => {
    ctx.setSession(auth.createSession(user.id));
    return toPublic(auth.getUser(user.id));
  };

  return [
    ['POST', '/register', async (ctx) => {
      limit(ctx.ip);
      const { email, password, name, phone } = ctx.body;
      return startSession(ctx, await auth.createUser({ email, password, name, phone, role: 'customer' }));
    }],
    ['POST', '/login', async (ctx) => {
      limit(ctx.ip);
      return startSession(ctx, await auth.checkCredentials(ctx.body.email, ctx.body.password));
    }],
    ['POST', '/logout', (ctx) => {
      auth.deleteSession(ctx.token);
      ctx.setSession(null);
      return { ok: true };
    }],
    ['GET', '/me', (ctx) => ({ user: toPublic(ctx.user) })],
  ];
}
