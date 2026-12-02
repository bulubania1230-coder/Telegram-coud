export const config = { runtime: 'edge' };

const DB = 'https://apks-5c4b8-default-rtdb.firebaseio.com';
const MIME = {
  mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  txt: 'text/plain', zip: 'application/zip', apk: 'application/vnd.android.package-archive'
};

const text = (t, status) => new Response(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const b64ToBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

async function decryptToken(encToken) {
  const jwk = JSON.parse(process.env.RSA_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
  const buf = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, b64ToBytes(encToken));
  return new TextDecoder().decode(buf);
}

export default async function handler(req) {
  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (!id) return text('Missing id', 400);

  let meta = null;
  try { meta = await fetch(`${DB}/shared/${encodeURIComponent(id)}.json`).then(r => r.json()); } catch (e) {}
  if (!meta || !meta.chunkIds) return text('File not found', 404);

  let token;
  try { token = await decryptToken(meta.encToken); }
  catch (e) { return text('Server key error: Vercel mein RSA_PRIVATE_JWK check karo', 500); }

  const size = meta.fileSize, cs = meta.chunkSize || 4 * 1024 * 1024;
  let start = 0, end = size - 1, partial = false;
  const range = req.headers.get('range');
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      if (m[1] === '') start = Math.max(0, size - parseInt(m[2], 10));
      else { start = parseInt(m[1], 10); if (m[2]) end = Math.min(end, parseInt(m[2], 10)); }
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      partial = true;
    }
  }

  const first = Math.floor(start / cs), last = Math.floor(end / cs);
  let i = first;

  const stream = new ReadableStream({
    async pull(controller) {
      if (i > last) { controller.close(); return; }
      try {
        const g = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${meta.chunkIds[i]}`).then(r => r.json());
        if (!g.ok) throw new Error('getFile failed');
        const res = await fetch(`https://api.telegram.org/file/bot${token}/${g.result.file_path}`);
        if (!res.ok) throw new Error('download failed');
        const buf = new Uint8Array(await res.arrayBuffer());
        const from = i === first ? start - i * cs : 0;
        const to = i === last ? end - i * cs + 1 : buf.length;
        controller.enqueue(buf.slice(from, to));
        i++;
      } catch (e) { controller.error(e); }
    }
  });

  const ext = (meta.fileName.split('.').pop() || '').toLowerCase();
  const headers = {
    'Content-Type': meta.fileType || MIME[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Content-Disposition': `${url.searchParams.get('dl') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(meta.fileName)}`,
    'Cache-Control': 'no-store'
  };
  if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(stream, { status: partial ? 206 : 200, headers });
          }
