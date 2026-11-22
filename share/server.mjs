import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
const root = process.argv[2];
const port = Number(process.argv[3] || 8099);
createServer(async (req, res) => {
  try {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/') {
      const html = '<meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;padding:24px;background:#111;color:#eee"><h2>熊貓跑單輔助</h2><p><a style="color:#ff4f9a;font-size:20px" href="/panda-helper-latest.apk">下載 APK（約 5.3 MB）</a></p><p style="color:#888">若提示「無法下載」，請改用 Chrome 開啟此網址。</p></body>';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    const file = join(root, basename(url));
    const info = await stat(file);
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': 'application/vnd.android.package-archive',
      'content-length': info.size,
      'content-disposition': `attachment; filename="${basename(file)}"`,
    });
    res.end(data);
  } catch (err) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found: ' + (err?.message || err));
  }
}).listen(port, '0.0.0.0', () => console.log('serving on ' + port));
