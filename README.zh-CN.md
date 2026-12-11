# Maasea/sgmodule → Quantumult X

将 [Maasea/sgmodule](https://github.com/Maasea/sgmodule)（快照 `65075cd`，Apache-2.0）迁移并修补为 Quantumult X 可用版本，支持 **GitHub 在线引用（`[rewrite_remote]` / `[filter_remote]`）** 与 **本地导入** 两种方式。

## 在线导入 Quantumult X（推荐）

在 Quantumult X 中依次打开：**右下角风车 → 重写 → 引用 → 右上角 `+`**，粘贴对应链接即可自动拉取规则、MITM 主机名与远程脚本（需开启 MitM 并信任证书）：

### 1. YouTube & YouTube Music Enhance（需 QX ≥ 1.4.0 build 782 / iOS 14+）
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/YouTube.Enhance.snippet`
- 如需自定义参数（如中文字幕翻译 / 屏蔽 Shorts），可将链接改为本地重写并在脚本 URL 后追加 `#captionLang=zh-Hans&blockUpload=true&blockImmersive=true&blockShorts=true&debug=false`（`youtube.request.qx.js` 同步追加 `#captionLang=zh-Hans`），或在 `$prefs` 写入 JSON 键 `YouTubeEnhanceParams`。

### 2. Bilibili Helper（注：QX 无 MITM-over-HTTP/2，`app.bilibili.com` + PCDN 可用，`grpc.biliapi.net` 受限）
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/Bilibili.Helper.snippet`
- **分流引用（`[filter_remote]`，屏蔽 PCDN）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/Bilibili.Helper.filter.list`

### 3. Keep 去广告
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/KeepAds.snippet`
- **分流引用（`[filter_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/KeepAds.filter.list`

### 4. 微信阅读精简
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/WeRead.snippet`

### 5. Google.cn 地址重定向
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/URLRewrite.snippet`

### 6. SRSS（X/Twitter 转 RSS）
- **重写引用（`[rewrite_remote]`）**：
  `https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/SRSS.snippet`
- **额外必填**：在 QX 主配置 `[dns]` 段手动加一行 `address = /s.rss/127.0.0.1`

### 7. Alidns（不可迁移）
- Surge 使用 `type=dns` 动态执行 SHA256 鉴权脚本；Quantumult X 无 DNS 脚本引擎。
- 替代：在 QX `[dns]` 中直接配置 `doh-server = https://dns.alidns.com/dns-query`，或使用上游 README 提供的 iOS 快捷指令。

---

## 整段配置示例（直接贴进 QX 配置文件）

```ini
[rewrite_remote]
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/YouTube.Enhance.snippet, tag=Maasea YouTube Enhance, update-interval=86400, opt-parser=false, enabled=true
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/Bilibili.Helper.snippet, tag=Maasea Bilibili Helper, update-interval=86400, opt-parser=false, enabled=false
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/KeepAds.snippet, tag=Maasea KeepAds, update-interval=86400, opt-parser=false, enabled=false
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/WeRead.snippet, tag=Maasea WeRead, update-interval=86400, opt-parser=false, enabled=false
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/URLRewrite.snippet, tag=Maasea Google Rewrite, update-interval=86400, opt-parser=false, enabled=false
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/SRSS.snippet, tag=Maasea SRSS, update-interval=86400, opt-parser=false, enabled=false

[filter_remote]
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/Bilibili.Helper.filter.list, tag=Maasea Bilibili PCDN, force-policy=reject, update-interval=86400, opt-parser=false, enabled=false
https://raw.githubusercontent.com/Yatkonglai/maasea-qx/main/Remote/KeepAds.filter.list, tag=Maasea Keep HttpDNS, force-policy=reject, update-interval=86400, opt-parser=false, enabled=false
```

> 注意：`opt-parser=false`，本仓库已直接是原生 Quantumult X 语法，**无需**资源解析器。

## 关键脚本修补说明

1. **`Scripts/youtube.request.qx.js`**：上游 `youtube.request.js` 在 `initplayback` 分支调用 Surge 专属 `$done({url})` 和 `$done({response: ...})`，在 QX 上静默失效。已修补为配合 `script-analyze-echo-response`：命中缓存返回 `HTTP/1.1 307 Temporary Redirect` 指向 Worker，未命中返回平铺 `HTTP/1.1 200 OK` 空体；`log_event` 改走 `script-request-header`；补齐 `#` 参数与 `$prefs` 参数解析。
2. **`Scripts/youtube.response.qx.js`**：补齐 QX `decodeParams`（支持 URL `#fragment` 和 `$prefs` 键 `YouTubeEnhanceParams`）。
3. **`Scripts/bilibili.header.qx.js`**：用 `script-request-header` 替代 Surge `[Header Rewrite]`（大小写无关 upsert `x-tf-isp`、replace `x-bili-network-bin`）。
4. **`Scripts/srss.qx.js`**：为 QX `script-echo-response` 显式补齐 `HTTP/1.1 200 OK` / `500` 状态行并防止重复调用 `$done`。

## 验证

```bash
node verify.mjs
```

所有 11 个脚本语法、QX API 契约与 `Modules/` + `Remote/` 规则文件均已通过本机 Node.js 契约测试（iOS 真机端到端尚未实测）。
