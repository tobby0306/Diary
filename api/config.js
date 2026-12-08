// Vercel Serverless Function: exposes public GOOGLE_CLIENT_ID and whether
// server-side refresh_token support (GOOGLE_CLIENT_SECRET) is configured.
module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const hasSecret = Boolean((process.env.GOOGLE_CLIENT_SECRET || '').trim());
  res.status(200).json({
    googleClientId: clientId,
    hasRefreshSupport: Boolean(clientId && hasSecret)
  });
};
