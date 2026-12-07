import { randomBytes } from 'node:crypto';
import { bad, int } from './http.js';

// Fotos en R2 (productos y perfiles). El navegador sube directo al bucket en dos pasos:
// 1) pide una URL firmada con una clave nueva y 2) confirma la clave cuando terminó de subir.
const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function createImages(r2) {
  const need = () => {
    if (!r2) throw bad('Las fotos no están configuradas (faltan las variables R2_* del servidor)');
  };
  return {
    enabled: !!r2,
    url: (key) => (r2 && key ? r2.publicUrl(key) : null),
    // Paso 1: clave del tipo "<folder>/<id>-<12 hex>.<ext>" y URL para subirla.
    uploadUrl(folder, id, body) {
      need();
      const ext = IMAGE_TYPES[body.content_type];
      if (!ext) throw bad('La foto debe ser WebP o JPEG');
      const size = int(body.size, 'tamaño', { min: 1 });
      if (size > MAX_IMAGE_BYTES) throw bad('La foto es demasiado grande (máximo 2 MB)');
      const key = `${folder}/${id}-${randomBytes(6).toString('hex')}.${ext}`;
      return { key, upload_url: r2.uploadUrl(key, body.content_type, size) };
    },
    // Paso 2: la clave tiene que ser de este registro y el archivo tiene que existir.
    async confirm(folder, id, key) {
      need();
      key = String(key ?? '');
      if (!new RegExp(`^${folder}/${id}-[0-9a-f]{12}\\.(webp|jpg)$`).test(key)) throw bad('Foto inválida');
      if (!(await r2.exists(key))) throw bad('La foto no llegó a subirse, probá de nuevo');
      return key;
    },
    // Borrado en segundo plano: si falla, queda un archivo huérfano pero no se interrumpe al usuario.
    remove: (key) => key && r2?.remove(key).catch((e) => console.error('No se pudo borrar la foto', key, e.message)),
  };
}
