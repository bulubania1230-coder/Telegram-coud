export const config = { runtime: 'edge' };

const DB = 'https://apks-5c4b8-default-rtdb.firebaseio.com';
const MIME = {
  mp4:'video/mp4', mkv:'video/x-matroska', webm:'video/webm', mov:'video/quicktime',
  mp3:'audio/mpeg', wav:'audio/wav', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png',
  gif:'image/gif', pdf:'application/pdf', txt:'text/plain', zip:'application/zip', apk:'application/vnd.android.package-archive'
};

async function tgGetFile(token, fileId) {
  for (let i = 0; i < 3; i++) {
    try {
      const g = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`).then(r => r.json());
      if (g.ok) return g.result.file_path;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 800));
  }
  throw new Error('Telegram getFile failed');
}

export default async function handler(req) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return new Response('Missing id', { status: 400 });

  // Public read by exact id (list nahi ho sakti) - link kabhi expire nahi hota
  const meta = await fetch(`${DB}/files/${encodeURIComponent(id)}.json`).then(r => r.json()).catch(() => null);
  if (!meta || !meta.chunkIds) return new Response('File not found', { status: 404 });

  const ext = (meta.fileName.split('.').pop() || '').toLowerCase();
  const type = meta.fileType || MIME[ext] || 'application/octet-stream';

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (const cid of meta.chunkIds) {
          const path = await tgGetFile(meta.botToken, cid);
          const res = await fetch(`https://api.telegram.org/file/bot${meta.botToken}/${path}`);
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        }
        controller.close();
      } catch (e) { controller.error(e); }
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': type,
      'Content-Length': String(meta.fileSize),
      'Content-Disposition': `inline; filename="${encodeURIComponent(meta.fileName)}"`,
      'Cache-Control': 'no-store'
    }
  });
}
