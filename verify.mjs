import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const SCRIPTS_DIR = path.join(ROOT, "Scripts");
const MODULES_DIR = path.join(ROOT, "Modules");
const REMOTE_DIR = path.join(ROOT, "Remote");
const RAW_SCRIPTS_PREFIX = "https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Scripts/";

function runInQxSandbox(scriptName, { request = {}, response = {}, prefs = {}, sourcePath = "", fetchHandler = null } = {}) {
  const code = fs.readFileSync(path.join(SCRIPTS_DIR, scriptName), "utf8");
  const store = new Map(Object.entries(prefs));
  const notifications = [];
  const logs = [];
  const doneCalls = [];

  let resolveDone;
  const donePromise = new Promise((r) => { resolveDone = r; });

  const sandbox = {
    console: { log: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) },
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    DataView,
    atob,
    btoa,
    $request: request,
    $response: response,
    $environment: { sourcePath: sourcePath || scriptName },
    $prefs: {
      valueForKey: (k) => (store.has(k) ? store.get(k) : undefined),
      setValueForKey: (v, k) => { store.set(k, String(v)); return true; },
      removeValueForKey: (k) => store.delete(k),
    },
    $notify: (title, sub, msg, opts) => notifications.push({ title, sub, msg, opts }),
    $task: {
      fetch: async (req) => {
        if (!fetchHandler) throw new Error(`Unexpected $task.fetch: ${req.url}`);
        return fetchHandler(req);
      },
    },
    $done: (val) => {
      doneCalls.push(val);
      if (doneCalls.length === 1) resolveDone(val);
    },
  };

  const ctx = vm.createContext(sandbox);
  const script = new vm.Script(code, { filename: scriptName });
  script.runInContext(ctx);

  return donePromise.then((result) => ({ result, doneCalls, store, notifications, logs }));
}

function encodeVarint(n) {
  const out = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n & 0x7f);
  return out;
}

function encodeBytesField(fieldNo, bytes) {
  const tag = (fieldNo << 3) | 2;
  return new Uint8Array([...encodeVarint(tag), ...encodeVarint(bytes.length), ...bytes]);
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
}

// 1. Validate all scripts compile cleanly
await test("All 11 scripts parse cleanly as valid JS", async () => {
  const jsFiles = fs.readdirSync(SCRIPTS_DIR).filter((f) => f.endsWith(".js"));
  assert.equal(jsFiles.length, 11);
  for (const f of jsFiles) {
    const code = fs.readFileSync(path.join(SCRIPTS_DIR, f), "utf8");
    new vm.Script(code, { filename: f });
  }
});

// 2. Validate all QX config/snippet/filter files (Modules/ + Remote/ + All-in-One)
await test("All QX config/snippet/filter files have valid syntax, regexes, script refs, and no Surge leakage", async () => {
  const forbidden = ["#!name", "%APPEND%", "%INSERT%", "requires-body=", "binary-body-mode=", "DOMAIN-WILDCARD", "header-del", "header-replace", "type=http-"];
  const allFiles = [
    ...fs.readdirSync(MODULES_DIR).map((f) => path.join(MODULES_DIR, f)),
    ...fs.readdirSync(REMOTE_DIR).map((f) => path.join(REMOTE_DIR, f)),
    path.join(ROOT, "Maasea.All-in-One.qx.conf"),
  ];
  for (const fp of allFiles) {
    const isRemote = fp.startsWith(REMOTE_DIR);
    const text = fs.readFileSync(fp, "utf8");
    for (const bad of forbidden) {
      assert.equal(text.includes(bad), false, `Surge directive '${bad}' leaked into ${fp}`);
    }
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("[") || trimmed.startsWith("hostname") || trimmed.startsWith("host") || trimmed.startsWith("address")) continue;
      const m = trimmed.match(/^(\S+)\s+url\s+(reject|302|307|script-request-header|script-request-body|script-response-body|script-echo-response|script-analyze-echo-response)(?:\s+(\S+))?$/);
      assert.ok(m, `Unexpected rewrite line in ${path.basename(fp)}: ${trimmed}`);
      new RegExp(m[1]);
      if (m[2].startsWith("script-")) {
        let scriptRef = m[3].split("#")[0];
        if (isRemote) {
          assert.ok(scriptRef.startsWith(RAW_SCRIPTS_PREFIX), `Remote snippet must use full raw URL: ${scriptRef}`);
          scriptRef = scriptRef.slice(RAW_SCRIPTS_PREFIX.length);
        }
        assert.ok(fs.existsSync(path.join(SCRIPTS_DIR, scriptRef)), `Missing script ${scriptRef} referenced in ${fp}`);
      }
    }
  }
});

// 3. YouTube request: log_event header stripping
await test("youtube.request.qx.js: log_event strips content-encoding & hot-hash when uncached, keeps hot-hash when cached", async () => {
  const r1 = await runInQxSandbox("youtube.request.qx.js", {
    request: {
      url: "https://youtubei.googleapis.com/youtubei/v1/log_event",
      headers: { "User-Agent": "com.google.ios.youtube/20.0", "Content-Encoding": "gzip", "X-YouTube-Hot-Hash-Data": "abc", "X-Keep": "1" },
    },
  });
  assert.ok(r1.result.headers);
  assert.equal(r1.result.headers["Content-Encoding"], undefined);
  assert.equal(r1.result.headers["X-YouTube-Hot-Hash-Data"], undefined);
  assert.equal(r1.result.headers["X-Keep"], "1");

  const r2 = await runInQxSandbox("youtube.request.qx.js", {
    request: {
      url: "https://youtubei.googleapis.com/youtubei/v1/log_event",
      headers: { "User-Agent": "com.google.ios.youtube/20.0", "Content-Encoding": "gzip", "X-YouTube-Hot-Hash-Data": "abc" },
    },
    prefs: { YouTubeConfig: JSON.stringify({ youtube: { clientKey: "ck123", encryptKey: "AQID" } }) },
  });
  assert.equal(r2.result.headers["Content-Encoding"], undefined);
  assert.equal(r2.result.headers["X-YouTube-Hot-Hash-Data"], "abc");
});

// 4. YouTube request: initplayback cache miss -> flat QX 200 OK empty
await test("youtube.request.qx.js: initplayback cache miss returns flat QX HTTP/1.1 200 OK and clears stale cache", async () => {
  const keyBytes = new Uint8Array([9, 8, 7]);
  const inner = encodeBytesField(5, keyBytes);
  const outer = encodeBytesField(3, inner);
  const r = await runInQxSandbox("youtube.request.qx.js", {
    request: {
      url: "https://rr1---sn-test.googlevideo.com/initplayback?foo=1&ack=1",
      headers: { "User-Agent": "com.google.ios.youtube/20.0" },
      bodyBytes: outer.buffer.slice(outer.byteOffset, outer.byteOffset + outer.byteLength),
    },
    prefs: { YouTubeConfig: JSON.stringify({ youtube: { clientKey: "ck_old", encryptKey: "AQID" } }) },
  });
  assert.equal(r.result.status, "HTTP/1.1 200 OK");
  assert.equal(r.result.body, "");
  assert.equal(r.result.response, undefined, "Must NOT return nested Surge {response: ...} in QX");
  const saved = JSON.parse(r.store.get("YouTubeConfig"));
  assert.equal(saved.youtube, undefined, "Stale cache key must be cleared");
});

// 5. YouTube request: initplayback cache hit -> flat QX 307 Temporary Redirect with #captionLang
await test("youtube.request.qx.js: initplayback cache hit returns QX 307 Temporary Redirect with #captionLang param", async () => {
  const keyBytes = new Uint8Array([1, 2, 3]); // base64 "AQID"
  const inner = encodeBytesField(5, keyBytes);
  const outer = encodeBytesField(3, inner);
  const r = await runInQxSandbox("youtube.request.qx.js", {
    request: {
      url: "https://rr1---sn-test.googlevideo.com/initplayback?foo=1&ack=1",
      headers: { "User-Agent": "com.google.ios.youtube/20.0" },
      bodyBytes: outer.buffer.slice(outer.byteOffset, outer.byteOffset + outer.byteLength),
    },
    prefs: { YouTubeConfig: JSON.stringify({ youtube: { clientKey: "ck_hit", encryptKey: "AQID" } }) },
    sourcePath: "youtube.request.qx.js#captionLang=zh-Hans&debug=true",
  });
  assert.equal(r.result.status, "HTTP/1.1 307 Temporary Redirect");
  assert.ok(r.result.headers.Location.startsWith("https://init-stream.maasea.workers.dev/?ck=ck_hit&target="));
  assert.ok(r.result.headers.Location.includes("captionLang=zh-Hans"));
  assert.equal(r.result.url, undefined, "Must NOT return Surge $done({url}) in QX");
});

// 6. YouTube response: runs cleanly with ArrayBuffer bodyBytes + #fragment params
await test("youtube.response.qx.js: handles ArrayBuffer bodyBytes and #fragment params in QX", async () => {
  const emptyBuf = new ArrayBuffer(0);
  const r = await runInQxSandbox("youtube.response.qx.js", {
    request: {
      url: "https://youtubei.googleapis.com/youtubei/v1/guide?prettyPrint=false",
      headers: { "User-Agent": "com.google.ios.youtube/20.0" },
    },
    response: { statusCode: 200, headers: {}, bodyBytes: emptyBuf },
    sourcePath: "youtube.response.qx.js#captionLang=zh-Hans&blockUpload=true&blockShorts=true&debug=true",
  });
  assert.ok(r.result && typeof r.result === "object");
  if (r.result.bodyBytes !== undefined) {
    assert.ok(r.result.bodyBytes instanceof ArrayBuffer, "QX response bodyBytes must be ArrayBuffer");
  }
});

// 7. Bilibili header script
await test("bilibili.header.qx.js: upserts x-tf-isp and replaces x-bili-network-bin with #param override", async () => {
  const r1 = await runInQxSandbox("bilibili.header.qx.js", {
    request: {
      url: "https://app.bilibili.com/x/v2/feed/index?idx=1",
      headers: { "X-Tf-Isp": "ct", "Accept": "*/*" },
    },
    sourcePath: "bilibili.header.qx.js#isp=cu",
  });
  assert.equal(r1.result.headers["x-tf-isp"], "cu");
  assert.equal(r1.result.headers["X-Tf-Isp"], undefined);

  const r2 = await runInQxSandbox("bilibili.header.qx.js", {
    request: {
      url: "https://grpc.biliapi.net/bilibili.app.playurl.v1.PlayURL/PlayView",
      headers: { "X-Bili-Network-Bin": "OLDVAL" },
    },
  });
  assert.equal(r2.result.headers["X-Bili-Network-Bin"], "CAIQBBoGbW9iaWxl");

  const r3 = await runInQxSandbox("bilibili.header.qx.js", {
    request: {
      url: "https://grpc.biliapi.net/bilibili.app.playurl.v1.PlayURL/PlayView",
      headers: { "User-Agent": "bili" },
    },
  });
  assert.equal(JSON.stringify(r3.result), "{}");
});

// 8. Bilibili helper v2 (JSON) & helper (binary gRPC)
await test("bilibili.helper.v2.js & bilibili.helper.js: filter JSON ads and process gRPC ArrayBuffer", async () => {
  const rJson = await runInQxSandbox("bilibili.helper.v2.js", {
    request: { url: "https://app.bilibili.com/x/v2/feed/index" },
    response: {
      body: JSON.stringify({
        data: { items: [{ card_type: "small_cover_v2" }, { card_type: "cm_v2" }, { card_type: "banner_v8" }] },
      }),
    },
  });
  const parsed = JSON.parse(rJson.result.body);
  assert.equal(parsed.data.items.length, 1);
  assert.equal(parsed.data.items[0].card_type, "small_cover_v2");

  // 5-byte uncompressed gRPC frame header (0, 0, 0, 0, 0) + empty protobuf payload
  const grpcBuf = new Uint8Array([0, 0, 0, 0, 0]).buffer;
  const rGrpc = await runInQxSandbox("bilibili.helper.js", {
    request: { url: "https://grpc.biliapi.net/bilibili.app.interface.v1.Teenagers/ModeStatus" },
    response: { statusCode: 200, headers: {}, bodyBytes: grpcBuf },
  });
  assert.ok(rGrpc.result && typeof rGrpc.result === "object");
});

// 9. KeepAds scripts
await test("keep.{basic,course,kad,my}.js: remove ads and tabs cleanly", async () => {
  const rBasic = await runInQxSandbox("keep.basic.js", {
    response: {
      body: JSON.stringify({
        data: {
          generalConfigs: { "AD.link.download.source": true },
          bottomBarControl: { defaultTab: "home", tabs: [{ tabType: "home" }, { tabType: "new_sports" }, { tabType: "mall" }] },
        },
      }),
    },
  });
  const b = JSON.parse(rBasic.result.body);
  assert.equal(b.data.generalConfigs["AD.link.download.source"], false);
  assert.equal(b.data.bottomBarControl.defaultTab, "new_sports");
  assert.deepEqual(b.data.bottomBarControl.tabs, [{ tabType: "new_sports" }]);

  const rCourse = await runInQxSandbox("keep.course.js", {
    response: { body: JSON.stringify({ data: { courseList: [{ id: 1, upgradeCourse: { x: 1 } }] } }) },
  });
  assert.equal(JSON.parse(rCourse.result.body).data.courseList[0].upgradeCourse, undefined);

  const rKad = await runInQxSandbox("keep.kad.js", {
    response: { body: JSON.stringify({ data: { creative: { a: 1 }, hasAd: 1 } }) },
  });
  const k = JSON.parse(rKad.result.body);
  assert.equal(k.data.creative, undefined);
  assert.equal(k.data.hasAd, 0);

  const rMy = await runInQxSandbox("keep.my.js", {
    response: { body: JSON.stringify({ data: { floatingInfo: { ad: 1 } } }) },
  });
  assert.deepEqual(JSON.parse(rMy.result.body).data.floatingInfo, {});
});

// 10. WeRead script
await test("weread.js: cleans readingstat & mobileSync cleanly", async () => {
  const r1 = await runInQxSandbox("weread.js", {
    request: { url: "https://i.weread.qq.com/book/readingstat?bookId=1" },
    response: { body: "{}" },
  });
  assert.equal(JSON.parse(r1.result.body).friendReadingCount, 0);

  const r2 = await runInQxSandbox("weread.js", {
    request: { url: "https://i.weread.qq.com/mobileSync" },
    response: { body: JSON.stringify({ discover: true, notifCount: 9, keep: "ok" }) },
  });
  const o2 = JSON.parse(r2.result.body);
  assert.equal(o2.discover, false);
  assert.equal(o2.notifCount, 0);
  assert.equal(o2.keep, "ok");
});

// 11. SRSS script: credential capture + error response + RSS 200 OK response
await test("srss.qx.js: captures X headers, returns HTTP/1.1 500 on missing account, returns HTTP/1.1 200 OK RSS XML", async () => {
  const rCap = await runInQxSandbox("srss.qx.js", {
    request: {
      url: "https://api.x.com/1.1/account/settings.json",
      headers: { Authorization: "Bearer tok", "X-Csrf-Token": "csrf1", Cookie: "c=1" },
    },
  });
  assert.deepEqual(JSON.parse(rCap.store.get("S-RSS-ACCOUNT")), {
    auth: "Bearer tok",
    refreshToken: "csrf1",
    cookie: "c=1",
  });

  const rErr = await runInQxSandbox("srss.qx.js", {
    request: { url: "http://s.rss/x/user/@elonmusk", headers: {} },
  });
  assert.equal(rErr.result.status, "HTTP/1.1 500 Internal Server Error");

  const rRss = await runInQxSandbox("srss.qx.js", {
    request: { url: "http://s.rss/x/user/@elonmusk", headers: {} },
    prefs: {
      "S-RSS-ACCOUNT": JSON.stringify({ auth: "Bearer tok", refreshToken: "csrf1", cookie: "c=1" }),
      "S-RSS": JSON.stringify({ users: { elonmusk: "44196397" }, list: {} }),
    },
    fetchHandler: async () => ({
      statusCode: 200,
      headers: {},
      body: JSON.stringify({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [
                    {
                      type: "TimelineAddEntries",
                      entries: [
                        {
                          entryId: "tweet-1",
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: "12345",
                                  core: {
                                    user_results: {
                                      result: {
                                        legacy: {
                                          name: "Elon",
                                          screen_name: "elonmusk",
                                          profile_image_url_https: "https://example.com/a.jpg",
                                        },
                                      },
                                    },
                                  },
                                  legacy: {
                                    full_text: "Hello QX RSS",
                                    created_at: "Sat Dec 12 00:00:00 +0000 2026",
                                    entities: { urls: [] },
                                  },
                                },
                              },
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      }),
    }),
  });
  assert.equal(rRss.result.status, "HTTP/1.1 200 OK");
  assert.equal(rRss.result.headers["Content-Type"], "application/rss+xml; charset=UTF-8");
  assert.ok(rRss.result.body.includes("<rss ") && rRss.result.body.includes("Hello QX RSS"));
  assert.equal(rRss.doneCalls.length, 1, "Must call $done exactly once");
});

console.log(`\nALL ${passed} TESTS PASSED.`);
