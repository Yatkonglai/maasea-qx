// Quantumult X script-request-header replacing [Header Rewrite] in Maasea/Bilibili.Helper.sgmodule
// Optional params via URL fragment (#isp=cm&network=CAIQBBoGbW9iaWxl) or $prefs key "BilibiliHelperParams" (JSON)
(() => {
  const params = { isp: "cm", network: "CAIQBBoGbW9iaWxl" };
  try {
    if (typeof $prefs !== "undefined") {
      const saved = $prefs.valueForKey("BilibiliHelperParams");
      if (saved) Object.assign(params, JSON.parse(saved));
    }
  } catch {}
  try {
    const sp = typeof $environment !== "undefined" ? ($environment && $environment.sourcePath) : "";
    if (typeof sp === "string" && sp.includes("#")) {
      for (const pair of sp.slice(sp.indexOf("#") + 1).split("&")) {
        if (!pair) continue;
        const idx = pair.indexOf("=");
        const k = decodeURIComponent(idx >= 0 ? pair.slice(0, idx) : pair).trim();
        const v = idx >= 0 ? decodeURIComponent(pair.slice(idx + 1)).trim() : "";
        if (k) params[k] = v;
      }
    }
  } catch {}

  const url = ($request && $request.url) || "";
  const headers = Object.assign({}, ($request && $request.headers) || {});
  let changed = false;

  if (/^https:\/\/app\.bilibili\.com\/x\/v2\/(splash|search\?|feed\/index)/.test(url)) {
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === "x-tf-isp") {
        delete headers[k];
      }
    }
    headers["x-tf-isp"] = String(params.isp);
    changed = true;
  } else if (
    /^https:\/\/grpc\.biliapi\.net\/bilibili\.(app\.show\.v1|app\.(view|viewunite)\.v1\.View\/(View|ViewProgress)$|app\.playurl\.v1\.PlayURL\/PlayView|polymer\.app\.search\.v1\.Search\/SearchAll$|pgc\.gateway\.player\.v2\.PlayURL\/PlayView)/.test(url)
  ) {
    // Matches Surge header-replace semantics: replace existing header (case-insensitive) without adding if absent
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === "x-bili-network-bin") {
        headers[k] = String(params.network);
        changed = true;
      }
    }
  }

  $done(changed ? { headers } : {});
})();
