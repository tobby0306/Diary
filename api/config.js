// Vercel Serverless Function: exposes public GOOGLE_CLIENT_ID from environment variables
// (OAuth Client ID for web apps is intentionally public; never put Client Secret here.)
module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    googleClientId: process.env.GOOGLE_CLIENT_ID || ''
  });
};
