/* Fit Check: iPhone-app helper.
   In a web browser this file does nothing at all. Inside the iPhone app it adds the things a website cannot do:
   a small tap feel (haptics), a daily "what to wear" reminder, and saving or sharing files through the iPhone share sheet.
   Nothing here reads your photos, your closet, or your location, and nothing here sends anything anywhere. */
(function(){
  var C = window.Capacitor;
  if(!C || !C.isNativePlatform || !C.isNativePlatform()) return;
  var P = C.Plugins || {};
  function plug(n){ try{ return P[n] || (C.registerPlugin ? C.registerPlugin(n) : null); }catch(e){ return null; } }
  var H = plug("Haptics"), N = plug("LocalNotifications"), S = plug("Share"), F = plug("Filesystem");
  var KEY = "fitcheck-remind";

  /* ---------- little taps ---------- */
  function tap(style){ try{ if(H) H.impact({style: style || "LIGHT"}); }catch(e){} }
  function good(){ try{ if(H) H.notification({type: "SUCCESS"}); }catch(e){} }
  document.addEventListener("click", function(e){
    var t = e.target; if(!t || !t.closest) return;
    if(t.closest("nav button, nav a")) tap("LIGHT");
  }, true);
  var oldToast = window.toast;
  if(typeof oldToast === "function"){
    window.toast = function(msg){
      var r = oldToast.apply(this, arguments);
      if(/saved|logged|wore|worn|copied|unlocked|restored|done|on\.$/i.test(String(msg||""))) good();
      return r;
    };
    window.toast.h = oldToast.h;
  }

  /* ---------- save or share a file through the iPhone share sheet ---------- */
  function shareFile(name, data, isB64){
    if(!F || !S){ if(window.toast) toast("Sharing is not available on this phone."); return Promise.resolve(false); }
    var o = {path: name, data: data, directory: "CACHE"};
    if(!isB64) o.encoding = "utf8";
    return F.writeFile(o).then(function(r){
      return S.share({title: name, url: r.uri, dialogTitle: name});
    }).then(function(){ return true; }, function(e){
      var m = String((e && e.message) || e || "");
      if(/cancel|dismiss/i.test(m)) return false;
      if(window.toast) toast("Could not open the share sheet. Try Copy backup instead.");
      return false;
    });
  }
  function saveImage(url, name){
    return fetch(url).then(function(r){ return r.blob(); }).then(function(b){
      return new Promise(function(ok, no){ var fr = new FileReader(); fr.onload = function(){ ok(String(fr.result).split(",")[1]); }; fr.onerror = no; fr.readAsDataURL(b); });
    }).then(function(b64){ return shareFile(name, b64, true); }, function(){ if(window.toast) toast("Could not save the picture."); });
  }

  /* ---------- daily reminder ---------- */
  function load(){ try{ var j = JSON.parse(localStorage.getItem(KEY) || "null"); if(j && typeof j.h === "number") return j; }catch(e){} return {on: false, h: 7, m: 30}; }
  function store(r){ try{ localStorage.setItem(KEY, JSON.stringify(r)); }catch(e){} }
  function schedule(r){
    if(!N) return Promise.resolve(false);
    return N.cancel({notifications: [{id: 1}]}).catch(function(){}).then(function(){
      if(!r.on) return true;
      return N.schedule({notifications: [{
        id: 1,
        title: "What are you wearing today?",
        body: "Open Fit Check for today's outfit.",
        schedule: {on: {hour: r.h, minute: r.m}, allowWhileIdle: true}
      }]}).then(function(){ return true; });
    }).catch(function(){ return false; });
  }
  function turnOn(r){
    if(!N) return Promise.resolve(false);
    return N.requestPermissions().then(function(p){
      if(!p || p.display !== "granted"){ return false; }
      r.on = true; store(r); return schedule(r);
    }).catch(function(){ return false; });
  }
  function pad(n){ return (n < 10 ? "0" : "") + n; }
  function settingsHTML(){
    var r = load();
    return '<span class="lbl" style="margin-top:0">Daily outfit reminder</span>' +
      '<p class="hint" style="margin-top:0">One quiet nudge each morning. It says the same thing every day and never includes anything from your closet. It is made on this phone, and nothing is sent anywhere.</p>' +
      '<p class="hint" id="rmstate" role="status"><b>' + (r.on ? "Reminder is on, daily at " + pad(r.h > 12 ? r.h - 12 : (r.h === 0 ? 12 : r.h)) + ":" + pad(r.m) + (r.h >= 12 ? " PM" : " AM") + "." : "Reminder is off.") + '</b></p>' +
      '<label for="rmtime">Time</label><input id="rmtime" type="time" value="' + pad(r.h) + ":" + pad(r.m) + '">' +
      '<div class="actions"><button class="ghost" type="button" id="rmtoggle">' + (r.on ? "Turn reminder off" : "Turn reminder on") + '</button></div>';
  }
  function wire(){
    var tg = document.getElementById("rmtoggle"), tm = document.getElementById("rmtime");
    function redraw(){ try{ window.setOpen = true; if(typeof secOpen !== "undefined") secOpen.phone = true; render(); }catch(e){} }
    if(tm) tm.onchange = function(){
      var v = String(tm.value || "").split(":"), r = load(); if(v.length < 2) return;
      r.h = Math.max(0, Math.min(23, parseInt(v[0], 10) || 0)); r.m = Math.max(0, Math.min(59, parseInt(v[1], 10) || 0)); store(r);
      if(r.on) schedule(r).then(function(){ if(window.toast) toast("Reminder time changed."); redraw(); }); else redraw();
    };
    if(tg) tg.onclick = function(){
      var r = load();
      if(r.on){ r.on = false; store(r); schedule(r).then(function(){ if(window.toast) toast("Reminder is off."); redraw(); }); return; }
      turnOn(r).then(function(ok){
        if(window.toast) toast(ok ? "Reminder is on." : "Notifications are off for Fit Check. Turn them on in the iPhone Settings app.");
        redraw();
      });
    };
  }
  /* keep the reminder alive if the phone was restarted or the app was updated */
  try{ var r0 = load(); if(r0.on) schedule(r0); }catch(e){}

  window.fitNative = {
    saveFile: function(name, text){ return shareFile(name, text, false); },
    saveImage: saveImage,
    settingsHTML: settingsHTML,
    wire: wire
  };
})();
