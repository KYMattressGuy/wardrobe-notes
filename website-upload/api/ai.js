// Fit Check AI helper. Runs on Vercel's server, so the Anthropic key stays private.
// The app sends a prompt (and maybe a small photo); this sends it to Claude and returns the answer.

var MODEL = process.env.AI_MODEL || "claude-haiku-4-5";
var PER_DEVICE_DAY = parseInt(process.env.AI_PER_DEVICE_DAY || "40", 10);
var ALL_DAY = parseInt(process.env.AI_ALL_DAY || "800", 10);
var OK_TYPES = { "image/jpeg": 1, "image/png": 1, "image/webp": 1, "image/gif": 1 };

// Daily counters. Kept in memory, so they reset if Vercel restarts the function.
// A rough fence, not a vault. The spending limit in the Anthropic Console is the real backstop.
var counts = { day: "", all: 0, who: {}, codes: {}, bad: {} };
function today(){ return new Date().toISOString().slice(0, 10); }
function roll(){
  var d = today();
  if(counts.day !== d){ counts = { day: d, all: 0, who: {}, codes: {}, bad: {} }; }
}
function tick(who){
  roll();
  if(counts.all >= ALL_DAY) return false;
  var n = counts.who[who] || 0;
  if(n >= PER_DEVICE_DAY) return false;
  counts.who[who] = n + 1; counts.all++;
  return true;
}

// Invite codes. Set AI_CODES in Vercel as  label:CODE,label:CODE  (for example  friends:RIVER-4821,family:OAK-1937).
// Leave AI_CODES empty and the AI is open to everyone, as before. Letters, numbers, spaces and dashes are ignored, and case does not matter.
var PER_CODE_DAY = parseInt(process.env.AI_PER_CODE_DAY || "150", 10);
function norm(c){ return String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function codeTable(){
  var raw = String(process.env.AI_CODES || ""), t = {}, n = 0;
  raw.split(",").forEach(function(part){
    part = part.trim(); if(!part) return;
    var i = part.indexOf(":"), label = i > 0 ? part.slice(0, i).trim() : "code" + (n + 1), code = norm(i > 0 ? part.slice(i + 1) : part);
    if(code){ t[code] = label; n++; }
  });
  return n ? t : null;
}
function ipOf(req){ return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim(); }
function failedTooOften(ip){
  roll();
  counts.bad[ip] = (counts.bad[ip] || 0) + 1;
  return counts.bad[ip] > 40;
}

function send(res, code, obj){ res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); }

// The iPhone app talks to this server from its own built-in address, not from the website.
// Only that exact address is let in besides the website itself.
var APP_ORIGINS = { "capacitor://localhost": 1, "ionic://localhost": 1 };
function cors(req, res){
  var o = req.headers.origin || "";
  if(!APP_ORIGINS[o]) return;
  res.setHeader("Access-Control-Allow-Origin", o);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function sameSite(req){
  var o = req.headers.origin || "";
  if(!o) return true;
  if(APP_ORIGINS[o]) return true;
  try{ return new URL(o).host === req.headers.host; }catch(e){ return false; }
}

function pullJSON(t){
  var a = t.indexOf("{"), b = t.lastIndexOf("}");
  if(a < 0 || b <= a) return null;
  try{ return JSON.parse(t.slice(a, b + 1)); }catch(e){ return null; }
}

module.exports = async function(req, res){
  cors(req, res);
  if(req.method === "OPTIONS"){ res.statusCode = 204; return res.end(); }
  if(req.method === "GET"){
    var q = {}; try{ q = new URL(req.url || "/", "http://x").searchParams; }catch(e){ q = { get: function(){ return null; } }; }
    var admin = process.env.AI_ADMIN || "";
    if(admin && q.get("report") === admin){
      roll();
      var rep = {};
      Object.keys(counts.codes).forEach(function(l){ rep[l] = { calls: counts.codes[l].calls, devices: Object.keys(counts.codes[l].devs).length }; });
      return send(res, 200, { day: counts.day, all: counts.all, perCodeLimit: PER_CODE_DAY, codes: rep });
    }
    var tbl = codeTable(), have = !!process.env.ANTHROPIC_API_KEY, c = q.get("code");
    return send(res, have ? 200 : 503, { ok: have, gated: !!tbl, valid: !tbl || !!(c && tbl[norm(c)]) });
  }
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

  var ip = ipOf(req);
  var did = String(b.device || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  var tbl = codeTable(), label = null;
  roll();
  if(tbl){
    label = tbl[norm(b.code)];
    if(!label){ var locked = failedTooOften(ip); return send(res, locked ? 429 : 401, { code: locked ? "rate_limited" : "need_code" }); }
    var cc = counts.codes[label] || (counts.codes[label] = { calls: 0, devs: {} });
    if(cc.calls >= PER_CODE_DAY) return send(res, 429, { code: "rate_limited" });
  }
  if(!tick(ip + "|" + did)) return send(res, 429, { code: "rate_limited" });
  if(label){ var c2 = counts.codes[label]; c2.calls++; c2.devs[ip + "|" + did] = 1; }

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
module.exports._reset = function(){ counts = { day: "", all: 0, who: {}, codes: {}, bad: {} }; };
