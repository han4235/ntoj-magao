# hydro-wechat-bind

Hydro 插件。已登录学生在**自己的个人主页**上绑定微信服务号，不单独做 `/wechat/bind` 页面。

## 学生怎么用

1. 登录青石。
2. 打开自己的个人主页，例如 `https://mahao.anosm.com/user/3`。
3. 在「编辑个人信息 / 加入分组 / 发送站内信息 / 电子邮件」那一排点 **绑定微信**。别人的主页上看不到这个按钮。
4. 在弹层里点「生成绑定码」，得到 12 位数字。验证码 15 分钟内有效，只在生成时出现一次。
5. 用自己的微信，把这 12 位原文发给已关注的**码高服务号**。不要转给别人。服务号不会回消息。
6. 弹层状态从「未绑定」变成等待，服务号收到后变成待确认。点 **确认绑定**。不是本人发的就点取消。已绑定后可以 **解除绑定**。

## 接口

页面只走 JSON，不再返回 HTML：

- `GET /wechat/bind` 和 `GET /wechat/bind/status`：当前状态，不带绑定码。
- `POST /wechat/bind`，JSON `{ "operation": "mint|confirm|cancel|unbind", "csrf": "..." }`。只有 `mint` 的成功响应里带 12 位 `code`。

身份取当前登录会话，不采用请求体里的 uid。插件把请求 HMAC 签好，经本机 HTTPS 转到 `127.0.0.1:19080` 的 `wechat-callback`（见 `services/wechat-callback`）。

教师保存作业或课堂练习批改后，`dtoj-ui` 发出 `wechat/homework-reviewed`。本插件监听后 `POST /internal/bind/notify`。失败只打日志，不影响批改保存。学生没绑定就由接收端跳过。

## 挂到个人主页

`templates/partials/user_detail/wechat_bind.html` 走个人主页模板里已有的 `partials/user_detail/` 钩子。脚本把按钮插进 `.dtoj-user-actions`，样式用现成的 `dtoj-user-btn` 和 `dtoj-group-dialog`。不改 `packages/hydrooj` 或 `packages/ui-default`。

`handler/after/UserDetail#get` 只在 `isSelfProfile` 时写入 csrf 和接口地址。

## 部署

在容器里注册必须用**绝对路径**。按包名注册会报 `Cannot find module 'hydro-wechat-bind/package.json'`。

把下面这些文件放到 `/root/.hydro/addons/hydro-wechat-bind`（宿主机卷是 `/opt/oj/backend/addons/hydro-wechat-bind`）：

- `package.json`
- `index.js`
- `identity.js`
- `transport.js`
- `templates/wechat_bind_profile.js`
- `templates/partials/user_detail/wechat_bind.html`

`addon.json` 里写这一条绝对路径：

```json
"/root/.hydro/addons/hydro-wechat-bind"
```

桥接配置由 `index.js` 读取，优先环境变量，否则读 `/root/.hydro/wechat-bind.env`，再否则 `/opt/oj/backend/wechat-bind.env`。安装脚本会写成：

```
WECHAT_BIND_BRIDGE_TOKEN=<与 wechat-callback 相同，至少 32 位>
WECHAT_BIND_CONNECT_HOST=172.17.0.1
WECHAT_BIND_TLS_SERVERNAME=mahao.anosm.com
```

不要把真实 token 提交进仓库。

改的是插件代码和 Nunjucks 模板，启动时读进内存。需要**重启 Hydro**（`pm2 restart hydrooj`，或重启 `oj-backend`）。不需要 `yarn build:ui`，也不用重新打包前端。

## 测试

```bash
node --test packages/hydro-wechat-bind/identity.test.js packages/hydro-wechat-bind/transport.test.js packages/hydro-wechat-bind/profile.test.js
```
