# wechat-callback

本机 Go 服务。接收微信服务号回调，并用 HMAC 保护绑定接口。线上已经以 systemd 服务 `wechat-callback.service` 跑在 `127.0.0.1:19080`。

## 它做什么

- `GET/POST /wechat/callback`：校验签名。消息必须是 AES 安全模式，外层可以是 XML，也可以是 JSON（`Encrypt` 字段）。Base64 里允许换行。明文 POST 会拒绝。微信官方 PKCS#7 的块长是 32（填充 1 到 32），不是 AES 的 16；按 16 拒绝就会把真实推送打成 400。失败时日志里有具体 `reason`（例如 `decrypt`、`appid_mismatch`、`xml_parse`）。
- `POST /internal/bind/{mint,status,confirm,cancel,unbind}`：给 Hydro 插件用。请求带 `X-Bridge-Timestamp`、`X-Bridge-Nonce`、`X-Bridge-Signature`。
- `POST /internal/bind/notify`：同一套 HMAC。按 `(domain, uid)` 查已绑定的 OpenID；没绑定就返回 `{"skipped":true}`。已绑定则用服务号模板「作业批改完成通知」发给该学生。
- 绑定码是 12 位数字，15 分钟有效。学生把绑定码原文发给服务号后，状态从 `waiting` 变成 `pending`，直到学生在个人主页点「确认绑定」。
- 状态存在 `/var/lib/wechat-callback/bind.json`。

OpenResty 只在 **HTTPS** 的 `server` 里加下面这段，反代到 `127.0.0.1:19080`。`/internal/bind/` 是前缀，已经包含 `POST /internal/bind/notify`，不用再加一条 location。这样容器里的 Hydro 能访问，公网不能直接打到绑定和通知接口。

```
location /internal/bind/ {
    allow 127.0.0.1;
    allow 172.17.0.0/16;
    deny all;
    client_max_body_size 64k;
    proxy_pass http://127.0.0.1:19080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 2s;
    proxy_send_timeout 5s;
    proxy_read_timeout 5s;
}
```

## 部署

目标机是 CentOS 7，只有 Python 3.6。`deploy/install-wechat-bind.sh` 和 `deploy/insert_nginx_bind.py` 按这个环境写，不要改成更新的语法。

```bash
cd services/wechat-callback
go build -o deploy/wechat-callback .
# 把 deploy/ 拷到服务器后，以 root 执行：
bash install-wechat-bind.sh --dry-run
bash install-wechat-bind.sh
```

脚本默认在自己所在目录找二进制和 `insert_nginx_bind.py`。也可以设 `BIN_SRC`。支持 `--dry-run`、`--backup-only`、`--service`、`--nginx`、`--all`、`--rollback DIR`。失败会用刚才的备份回滚。它不重启 Hydro。

首次安装前，把 `deploy/wechat-callback.service` 放到 `/etc/systemd/system/wechat-callback.service`，并准备用户 `wechatcb`。脚本会备份已有 unit，但**不会覆盖**它。

配置在 `/etc/wechat-callback/wechat-callback.env`。仓库里的 `deploy/wechat-callback.env.example` 只有占位符。`WECHAT_ENCODING_AES_KEY` 是 43 位。桥接 token 至少 32 位；脚本发现缺失或过短时会自己生成，并且不把值打出来。同一份 token 会写到宿主机 `/opt/oj/backend/wechat-bind.env`（容器里是 `/root/.hydro/wechat-bind.env`）。

`WECHAT_DEBUG_CAPTURE` 默认关闭。只有设成 `1` 时，最近一次失败的 `POST /wechat/callback` 会写到 `/var/lib/wechat-callback/debug-last-fail.txt`，权限 `0600`。文件里是原始 query 和请求体，给 root 临时排查用。平时不要开。查完把环境变量去掉或改回非 `1`，重启服务，并删掉这个文件。

模板消息还要 `WECHAT_APP_SECRET`（服务号 AppSecret）。只写在这台机器的 env 里，不要进仓库。缺了它时绑定接口照常，通知接口返回 unconfigured。access_token 用 `cgi-bin/stable_token` 换，缓存在过期前 5 分钟，遇到 40001 或 42001 会强制刷新一次。日志只记 errcode 和 errmsg，不记 secret 或 token。

二进制用静态编译，给 CentOS 7 用：

```bash
cd services/wechat-callback
CGO_ENABLED=0 go build -o wechat-callback .
```

不要提交编译出的二进制，也不要提交真实 token。

## 测试

```bash
cd services/wechat-callback
go test ./...
```

## 和学生页面的关系

这个进程不画页面。学生在个人主页点「绑定微信」，Hydro 插件 `packages/hydro-wechat-bind` 再来调这里的接口。
