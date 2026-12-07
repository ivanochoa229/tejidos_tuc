import { createHash, createHmac } from 'node:crypto';

// Firma AWS Signature V4 por query string (URLs prefirmadas), compatible con Cloudflare R2.
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();
// RFC 3986: encodeURIComponent deja sin codificar !'()* y S3 exige codificarlos.
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (p) => p.split('/').map(enc).join('/');

export function presign({
  method, host, path, region, service = 's3', accessKeyId, secretAccessKey,
  expires = 300, date = new Date(), headers = {},
}) {
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;

  const allHeaders = { host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])) };
  const names = Object.keys(allHeaders).sort();
  const signedHeaders = names.join(';');

  const params = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': signedHeaders,
  };
  const query = Object.keys(params).sort().map((k) => `${enc(k)}=${enc(params[k])}`).join('&');

  const canonicalPath = encPath(path);
  const canonical = [
    method, canonicalPath, query,
    names.map((n) => `${n}:${allHeaders[n]}\n`).join(''),
    signedHeaders, 'UNSIGNED-PAYLOAD',
  ].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');

  let key = hmac('AWS4' + secretAccessKey, day);
  for (const part of [region, service, 'aws4_request']) key = hmac(key, part);
  const signature = createHmac('sha256', key).update(toSign).digest('hex');

  return `https://${host}${canonicalPath}?${query}&X-Amz-Signature=${signature}`;
}

// Cliente mínimo para un bucket de R2. Devuelve null si falta configuración.
export function createR2(env = process.env) {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_URL } = env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET || !R2_PUBLIC_URL) return null;

  const base = {
    host: `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, region: 'auto',
    accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY,
  };
  const sign = (method, key, opts = {}) => presign({ ...base, method, path: `/${R2_BUCKET}/${key}`, ...opts });
  const publicBase = R2_PUBLIC_URL.replace(/\/+$/, '');

  return {
    publicUrl: (key) => `${publicBase}/${key}`,
    // URL para que el navegador suba el archivo directo al bucket.
    uploadUrl: (key, contentType, size) =>
      sign('PUT', key, { headers: { 'content-type': contentType, 'content-length': size } }),
    async exists(key) {
      const res = await fetch(sign('HEAD', key), { method: 'HEAD' });
      return res.ok;
    },
    async remove(key) {
      const res = await fetch(sign('DELETE', key), { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw new Error(`R2 DELETE ${res.status}`);
    },
  };
}
