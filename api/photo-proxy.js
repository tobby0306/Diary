// Vercel Serverless Function: proxies Google Photos Picker baseUrl downloads
// to avoid browser CORS restrictions when saving picked photos into Google Drive.

const ALLOWED_HOST_SUFFIXES = [
  '.googleusercontent.com',
  '.ggpht.com'
];

function isAllowedGooglePhotoUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_HOST_SUFFIXES.some((suffix) => parsed.hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Google OAuth Bearer token' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
  }

  const { baseUrl, sizeParam = '=w1600-h1600' } = body || {};
  if (!baseUrl || !isAllowedGooglePhotoUrl(baseUrl)) {
    res.status(400).json({ error: 'Invalid or disallowed photo URL' });
    return;
  }

  // Only allow safe sizing parameters such as =w1600-h1600 or =d
  if (!/^=(?:d|w\d+(?:-h\d+)?(?:-c)?)$/.test(sizeParam)) {
    res.status(400).json({ error: 'Invalid size parameter' });
    return;
  }

  try {
    const targetUrl = `${baseUrl}${sizeParam}`;
    const upstream = await fetch(targetUrl, {
      headers: {
        Authorization: authHeader
      }
    });

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      res.status(upstream.status).json({
        error: 'Failed to fetch photo from Google Photos',
        detail: text.slice(0, 300)
      });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await upstream.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(buffer);
  } catch (err) {
    res.status(502).json({
      error: 'Proxy request failed',
      detail: err && err.message ? err.message : String(err)
    });
  }
};
