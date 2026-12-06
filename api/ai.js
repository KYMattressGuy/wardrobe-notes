// Fit Check AI helper. Runs on Vercel's server, so the Anthropic key stays private.
// The app sends a prompt (and maybe a small photo); this sends it to Claude and returns the answer.

var MODEL = process.env.AI_MODEL || "claude-haiku-4-5";
var PER_DEVICE_DAY = parseInt(process.env.AI_PER_DEVICE_DAY || "40", 10);
var ALL_DAY = parseInt(process.env.AI_ALL_DAY || "800", 10);
var OK_TYPES = { "image/jpeg": 1, "image/png": 1, "image/webp": 1, "image/gif": 1 };

// Daily counters. Kept in memory, so they reset if Vercel restarts the function.
// A rough fence, not a vault. The spending limit in the Anthropic Console is the real backstop.
var counts = { day: "", all: 0, who: {} };
function today(){ return new Date().toISOString().slice(0, 10); }
function tick(who){
  var d = today();
  if(counts.day !== d){ counts = { day: d, all: 0, who: {} }; }
  if(counts.all >= ALL_DAY) return false;
  var n = counts.who[who] || 0;
  if(n >= PER_DEVICE_DAY) return false;
  counts.who[who] = n + 1; counts.all++;
  return true;
}

function send(res, code, obj){ res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); }

function sameSite(req){
  var o = req.headers.origin || "";
  if(!o) return true;
  try{ return new URL(o).host === req.headers.host; }catch(e){ return false; }
}

function pullJSON(t){
  var a = t.indexOf("{"), b = t.lastIndexOf("}");
  if(a < 0 || b <= a) return null;
  try{ return JSON.parse(t.slice(a, b + 1)); }catch(e){ return null; }
}

module.exports = async function(req, res){
  if(req.method === "GET") return send(res, process.env.ANTHROPIC_API_KEY ? 200 : 503, { ok: !!process.env.ANTHROPIC_API_KEY });
  if(req.method !== "POST") return send(res, 405, { code: "bad_request" });
  if(!process.env.ANTHROPIC_API_KEY) return send(res, 503, { code: "unavailable" });
  if(!sameSite(req)) return send(res, 403, { code: "bad_request" });

  var b = req.body;
  if(typeof b === "string"){ try{ b = JSON.parse(b); }catch(e){ b = null; } }
  if(!b || typeof b.prompt !== "string" || !b.prompt || b.prompt.length > 14000) return send(res, 400, { code: "bad_request" });

  var imgs = Array.isArray(b.images) ? b.images.slice(0, 2) : [];
  var content = [];
  for(var i = 0; i < imgs.length; i++){
    var im = imgs[i];
    if(!im || !OK_TYPES[im.type] || typeof im.data !== "string" || im.data.length > 2000000) return send(res, 400, { code: "image_rejected" });
    content.push({ type: "image", source: { type: "base64", media_type: im.type, data: im.data } });
  }
  content.push({ type: "text", text: b.prompt });

  var ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  var did = String(b.device || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  if(!tick(ip + "|" + did)) return send(res, 429, { code: "rate_limited" });

  try{
    var r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: b.json ? 600 : 800, messages: [{ role: "user", content: content }] })
    });
    var j = await r.json();
    if(!r.ok) return send(res, r.status === 429 ? 429 : 502, { code: r.status === 429 ? "rate_limited" : "upstream" });
    var text = (j.content || []).filter(function(c){ return c.type === "text"; }).map(function(c){ return c.text; }).join("");
    if(b.json){
      var o = pullJSON(text);
      if(!o) return send(res, 502, { code: "refused" });
      return send(res, 200, { json: o });
    }
    return send(res, 200, { text: text, truncated: j.stop_reason === "max_tokens" });
  }catch(e){
    return send(res, 502, { code: "upstream" });
  }
};
module.exports._reset = function(){ counts = { day: "", all: 0, who: {} }; };
