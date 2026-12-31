import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');

const GZIP_CACHE = new Map();
const COMPRESSIBLE_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function sendGzipIfSupported(req, res, filePath, cacheControl) {
  const accept = req.headers['accept-encoding'] || '';
  if (!accept.includes('gzip')) return false;

  const ext = path.extname(filePath).toLowerCase();
  const mime = COMPRESSIBLE_MIME[ext];
  if (!mime) return false;

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 1024) return false;

    const cached = GZIP_CACHE.get(filePath);
    let gzBuf;
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      gzBuf = cached.buf;
    } else {
      const raw = fs.readFileSync(filePath);
      gzBuf = zlib.gzipSync(raw, { level: 6 });
      GZIP_CACHE.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, buf: gzBuf });
    }

    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Content-Length', gzBuf.length);
    res.status(200).end(gzBuf);
    return true;
  } catch {
    return false;
  }
}

function createStaticWithGzip(mountDir, cacheControl) {
  const baseDir = path.resolve(mountDir);
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel = '';
    try {
      rel = decodeURIComponent(req.path || '').replace(/^\/+/, '');
    } catch {
      return next();
    }
    if (!rel) return next();
    const fullPath = path.resolve(baseDir, rel);
    if (!fullPath.startsWith(baseDir + path.sep)) return next();
    if (req.method === 'GET' && sendGzipIfSupported(req, res, fullPath, cacheControl)) {
      return;
    }
    return next();
  };
}

app.use('/css', createStaticWithGzip(path.join(__dirname, 'css'), 'public, max-age=2592000'));
app.use('/css', express.static(path.join(__dirname, 'css'), { maxAge: '30d' }));

app.use('/js', createStaticWithGzip(path.join(__dirname, 'js'), 'public, max-age=2592000'));
app.use('/js', express.static(path.join(__dirname, 'js'), { maxAge: '30d' }));

app.use('/assets', createStaticWithGzip(path.join(__dirname, 'assets'), 'public, max-age=31536000, immutable'));
app.use('/assets', express.static(path.join(__dirname, 'assets'), {
  maxAge: '365d',
  immutable: true
}));

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.get('/firebase-applet-config.json', (_req, res) => {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    return res.status(404).json({ error: 'Firebase config not found' });
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.sendFile(cfgPath);
});

function sendIndexHtml(req, res) {
  const indexPath = path.join(__dirname, 'index.html');
  if (req.method === 'GET' && sendGzipIfSupported(req, res, indexPath, 'no-cache')) {
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(indexPath);
}

app.get('/', sendIndexHtml);

app.use((req, res) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return sendIndexHtml(req, res);
  }
  return res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, HOST, () => {
  console.log(`DASATREND server running at http://${HOST}:${PORT}`);
});
