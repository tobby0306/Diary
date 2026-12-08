// Vercel Serverless Function: silently refreshes a Google OAuth access_token
// using a stored refresh_token so the user does not have to re-login every hour.

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    res.status(500).json({ error: 'Server missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET' });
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

  const refreshToken = body && body.refreshToken;
  if (!refreshToken || typeof refreshToken !== 'string') {
    res.status(400).json({ error: 'Missing refreshToken' });
    return;
  }

  try {
    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !data.access_token) {
      res.status(401).json({
        error: data.error || 'refresh_failed',
        detail: data.error_description || 'Refresh token expired or revoked'
      });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      access_token: data.access_token,
      expires_in: Number(data.expires_in) || 3599
    });
  } catch (err) {
    res.status(502).json({
      error: 'refresh_request_failed',
      detail: err && err.message ? err.message : String(err)
    });
  }
};
