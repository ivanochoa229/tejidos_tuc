// Rutas del cliente logueado. Se montan en /api/me.
export function meRoutes(orders) {
  return [
    ['GET', '/orders', ({ user }) => orders.list({ userId: user.id })],
    ['POST', '/orders', ({ user, body }) => orders.create(user.id, body)],
    ['POST', '/orders/:id/cancel', ({ user, params }) => orders.cancel(params.id, { userId: user.id })],
    ['GET', '/settings', () => ({ reserva_dias: orders.reservaDias() })],
  ];
}
