// Fit Check public settings. Only things that are safe for anyone to see go here.
// GOOGLE_CLIENT_ID is set in Vercel (Settings, Environment Variables). It is not a secret:
// Google only lets it work on the web addresses you approve in Google Cloud.
module.exports = function(req, res){
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({ googleClientId: process.env.GOOGLE_CLIENT_ID || "" }));
};
