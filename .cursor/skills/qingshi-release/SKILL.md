---
name: qingshi-release
description: >-
  青石练习场从本地调试到 PR 再到线上更新的发布流程。用户要提交代码、开 PR、合入 master、更新线上、同步版本或发布时使用。本地调通才提交；PR 合进 master 之后才更新线上。
---

# 青石发布

仓库：`/Users/hanshilin/Desktop/hanshilin/magao/NOI/Hydro-magao`
源码仓库：`ssh://git@ssh.github.com:443/mahao-lab/hydro-magao.git`，主干 `master`。本机远端名为 `mahao`。

本地是 arm64，两台服务器是 amd64。禁止从 Mac `docker save` / `docker load` 到服务器。

### 本机 git 环境（踩过的坑）

- `origin` 保留为旧个人仓库，仅用于查旧记录；不要向 `origin` 推送。**新仓库推送/拉取走 SSH 443**：
  - 拉：`/usr/bin/git fetch mahao master`
  - 推：`/usr/bin/git push mahao <分支>`
  - `remote.pushDefault=mahao` 已设为默认推送目标；新分支首次推送后也应跟踪 `mahao/<分支>`。
- `/usr/local/bin/git` 是坏的（x86_64 且无 Rosetta，报 `bad CPU type in executable`），而它在 PATH 里排在前面。`gh` 会调用它，所以 `gh` 命令要临时把 `/usr/bin` 提到最前：

```bash
PATH=/usr/bin:$PATH gh pr list    # 或 export PATH=/usr/bin:$PATH
```

- 一律用 `/usr/bin/git`（Apple Git），不要依赖 `git` 这个名字。


## 先判断停在哪一步

- 用户要提交、开 PR：做完本地调试再提交。不要更新线上。
- 用户要更新线上、同步版本、发布：先确认要发布的提交已经在远端 `master`（本地 `origin/master` 不会自动更新，按 SSH 方式重新 fetch 再判，别信本地这个引用）。没有就停，回到 PR。不要把未合并分支部署上去。
- 用户明确要求走完整个流程：本地调试、PR、等合并、再更新线上。合并前停下来说明 PR 地址。

## 本地调试

在 `install/docker` 用现有 `docker compose` 启动 `oj-backend`、`oj-judge`、`oj-mongo`。不要连线上 Mongo，不要改线上配置。

改动拷进本地容器的 `/opt/hydro`，重启进程即可：

- 只改了 `.ts` 或模板（`packages/hydrooj/src`、`packages/common`、`packages/dtoj-*`、`**/templates/*.html`）：**不用编译**，`pm2 restart hydrooj`。Hydro 的 `bin/hydrooj.js` 靠 `require('@hydrooj/register')` 运行时加载 TS，容器里没有 `.js` 产物；模板是启动时读进内存的 Nunjucks。
- 改了前端源码（`packages/ui-default/components/`、`static/`、样式源码）：才需要 `yarn build:ui:production`。webpack 的 entry 只有 `entry.js` 与 `sentry.ts`，模板不是它的输入。
- 改了 `packages/hydrojudge` 或评测依赖：对 `oj-judge` 执行 `yarn build`，然后 `pm2 restart hydrojudge`

用本地页面把这次改动点一遍。页面不对就停，不要提交。

本地服务重启后，运行关键页面冒烟检查；默认覆盖首页、公开用户主页 `/user/3`、评测记录、比赛、C++ 与 Python 训练页和示例题：

```bash
python3 scripts/smoke_test_pages.py --base-url http://127.0.0.1:8888
```

按环境覆盖公开页面列表时，用 `HYDRO_SMOKE_PATHS=/path1,/path2`。任何 5xx、模板错误、意外重定向或页面标记不匹配都必须先修复，不要提交。

涉及教师工作流时，用专用测试账号的登录 Cookie 增加登录态页面检查，默认检查 `/homework` 和 `/home/messages`：

```bash
python3 scripts/smoke_test_pages.py --base-url http://127.0.0.1:8888
```

运行前在当前进程环境中安全设置 `HYDRO_SMOKE_COOKIE`（Cookie header，例如 `sid=...`），脚本不会打印其值；自定义路径可用 `HYDRO_SMOKE_AUTH_PATHS=/homework,/home/messages`。不要把 Cookie 写入命令记录、仓库或发布日志。未配置 Cookie 时，这组检查会明确标记为 `SKIP`。

涉及在线编辑器、Turtle 作品或画布运行时，除 HTTP 页面检查外，还要在有 Playwright Chromium 的环境执行浏览器交互检查。将 `HYDRO_SMOKE_TURTLE_PATH` 设为当前环境中稳定存在的 Turtle 作品题路径；若页面要求登录，同时设置上述测试账号 Cookie：

```bash
python3 scripts/smoke_test_browser.py --base-url http://127.0.0.1:8888
```

浏览器检查会点击“运行本步”，确认进入编辑器、切换到 Python 3，并等待作品运行完成；未设置题目路径时脚本会报配置错误，不会把检查误报为通过。

每次发布都运行共享公开页面基线；再按本次改动补跑受影响路由。教师页面改动要跑登录态检查，编辑器或 Turtle 改动要跑浏览器交互检查。发布后的线上验收也按相同范围复跑；相关检查失败或跳过时，不得把对应发布验收记为通过。

## 提交并开 PR

开 PR 前先检查主干有没有其他成员新合入的提交，并让功能分支基于最新主干：

1. 执行 `/usr/bin/git fetch mahao master`，以 `mahao/master` 为准；不要依赖可能过期的 `origin/master`。
2. 查看功能分支与最新主干的分叉和提交范围（例如 `/usr/bin/git log --oneline --graph --decorate <分叉点>..mahao/master`、`/usr/bin/git log --oneline mahao/master..<功能分支>`），确认主干新增的其他成员提交及其改动是否与当前工作冲突或有依赖关系。
3. 若主干在功能分支创建后前进，按仓库约定将最新 `mahao/master` 合入或变基到功能分支；解决冲突时保留两边有效改动，不要强推，除非用户明确授权。
4. 同步后检查功能分支包含最新主干，并检查相对 `mahao/master` 的 PR diff 只包含本次预期改动；重新运行相关测试和本地页面验收。确认后再提交并开 PR。这里的“同步”是功能分支以最新主干为基底，不是丢弃功能分支自身的改动。

只提交这次功能的文件。

不要提交：

- `packages/hydrooj/src/script/bulkMagaoStudents.ts`、`scripts/` 里的学生批量导入
- `install/docker/data/`、`.impeccable/`、`.DS_Store`
- 任何密码、cookie、token、`.env`、`yuque-exporter/env`

推送分支走 SSH（见上面的 git 环境）。开 PR 时带上仓库名，免得落到旧名上：

```bash
PATH=/usr/bin:$PATH gh pr create --repo mahao-lab/hydro-magao --base master --head <分支> --title "..." --body-file <描述文件>
```

用户没明确说合并时，不要自己合并。

合进 `master` 后也要做一次同步核验，再开始发布：

1. `/usr/bin/git fetch mahao master`。
2. 切回本地 `master`，执行 `/usr/bin/git pull --ff-only mahao master`；若不能快进，先检查本地提交和远端新增提交，不能用重置覆盖本地提交。
3. 确认 `/usr/bin/git rev-parse HEAD` 与 `/usr/bin/git rev-parse mahao/master` 完全相同，并确认刚合入的 PR 提交已包含在 `mahao/master` 中。
4. 以这个已核验的主干 SHA 作为发布候选，再按“发布范围”检查从上次完整上线 SHA 到该 SHA 的全部提交（包括其他成员合入的 PR），不能只发布刚合并的 PR。

## 更新线上

只部署 `origin/master` 上的提交。业务代码用增量更新。`package.json`、`yarn.lock` 或 Dockerfile 变了才整镜像重建。

### 发布范围：覆盖所有尚未完整上线的 master 提交

- “本次 PR 已合并”不等于服务器已追上线上版本。每次发布前，先确定各目标（云主机、评测机）**最后一次完整发布成功**的 master SHA；服务器源码仓库的 HEAD 可能已被提前拉取，不能直接当作线上基线。
- 分别在云主机 `/home/mon/.hydro-magao-deployed-master`、评测机 `/home/dev/.hydro-magao-deployed-master` 记录各自最后完整发布的 SHA。只有该目标的同步、校验和健康检查全部成功后，才更新它的记录；部分发布或失败时保留旧 SHA。
- 若记录不存在、提交不在浅克隆历史中，或无法确认该 SHA 对应完整上线：先查发布记录并比对运行容器与源码，确定基线；必要时补足 Git 历史。不能把当前源码 HEAD 当作替代，也不能静默按本次 PR 局部发布；基线无法确认时先停止并报告。
- 拉取最新 `origin/master` 后，以该目标的最后完整发布 SHA 为起点检查整个待发布范围，而不只看当前 PR：`git log --oneline <已发布SHA>..origin/master`、`git log --merges --oneline <已发布SHA>..origin/master`、`git diff --name-status <已发布SHA>..origin/master`。确认其中其他成员已合入的 PR 和提交，并将范围内所有生产相关改动一起纳入本次发布计划，包括删除文件、配置和评测机改动。
- 按完整待发布范围判断增量同步、编译、重建镜像和目标机器；`install/docker/docker-compose.yml` 等部署配置也要检查并应用相关变更，不能只同步业务模板后就把主干标成已上线。逐文件校验及各目标验收通过后，再把对应记录更新为本次发布的 `origin/master` SHA。

登录凭据在 `/Users/hanshilin/Desktop/hanshilin/magao/NOI/base/yuque-exporter/env`。第一段是评测机，第二段是云主机。去掉行尾空格。先用普通用户登录，再 `su` 到 root。不要在回复、日志或提交里写出密码。本机没有 `sshpass`；用 `SSH_ASKPASS` 或 `pexpect`。远程命令写成脚本再执行，不要把多行命令塞进 `su -c`。

| 角色 | 主机 | 源码目录 | 容器 | Docker |
|---|---|---|---|---|
| 云主机后端 | `119.91.85.100:54188`，用户 `mon` | `/home/mon/oj-src-mahao` | `oj-backend` | 默认 dockerd |
| 评测机 | `60.191.137.194:54188`，用户 `dev` | `/home/dev/oj-src-mahao` | `oj-judge` | `DOCKER_HOST=unix:///data/oj-docker/docker.sock` |

评测机上的每条 docker 命令都要带这个 `DOCKER_HOST`。不要重启默认 `docker` 服务。`pedantic_cerf` 和 `ppt-system` 必须保持原样。不要重建 `oj-mongo`，不要删除数据卷。

### 源码目录

线上源码以 `mahao-lab/hydro-magao` 为唯一推送和发布来源。两台服务器的新 Git 克隆分别位于 `/home/mon/oj-src-mahao` 和 `/home/dev/oj-src-mahao`，远端为该仓库的只读 SSH Deploy Key；未来发布只操作这两个新目录。旧目录 `/home/mon/oj-src` 和 `/home/dev/oj-src` 保留作回退，不再作为发布源，也不要删除。

评测机新克隆当前为浅克隆，仅含 `master` 快照；常规发布仍可在其中 fetch/pull `origin/master`。服务器上的 Dockerfile 可能有只存在于服务器的国内源改动，`git pull` 或覆盖前先保留这些文件，拉完再放回去。

已是仓库时：`git fetch`，切到 `master`，`git pull`。工作区必须等于要发布的 `origin/master`。

### 增量更新

把本次改过的目录同步到源码目录，再拷进正在运行的容器 `/opt/hydro`。排除 `node_modules`、`.git`、`.yarn/cache`。本次删掉的文件要一并从源码目录和容器里删掉，否则旧模板会留在容器里。

编译与重启的判断同本地：只改 TS 或模板不用编译，`pm2 restart hydrooj` 就够；只有动了 `ui-default` 的前端源码才需要 `yarn build:ui:production`。同步完先逐文件比 md5（宿主机与容器各一遍），不一致就不要重启。

**云主机不要跑 `build:ui:production`。** 这台机器总共 7.8 GB 且无 swap，又不是纯 OJ 机器：`java` 一家占约 2.8 GB（`short-list` 那个 jar，加 `control-tomcat`、`smartdns-tomcat` 两个 Tomcat），另有 postfix、dovecot、rspamd、宝塔一整套。而该命令写着 `NODE_OPTIONS=--max_old_space_size=8192`，等于让 node 把内存吃到触发 OOM killer——杀谁按 oom_score 随机挑，可能误杀邮件服务或那两个 Java 应用，代价由无关的线上服务承担。确实需要前端构建时，去别的机器构建，或先临时加 swap。

后端只动云主机；没改评测逻辑就不要动评测机。

不要覆盖这些运行时文件：

- 云主机卷 `/opt/oj/backend`（容器内 `/root/.hydro`，含 `config.json`）和 `/opt/oj/file`
- 评测机 `/home/dev/oj-in/judge.yaml`、`mount.yaml`

### 整镜像重建

在对应源码目录构建。后端标签 `docker-oj-backend`，评测机标签 `docker-oj-judge`。构建完成后删掉同名容器再按下面的参数启动。卷和端口保持不变。

后端：

```bash
docker run -d --name oj-backend --restart always \
  -p 127.0.0.1:8899:8888 \
  -v /opt/oj/file:/data/file \
  -v /opt/oj/backend:/root/.hydro \
  docker-oj-backend
```

评测机（必须使用评测机那套 `DOCKER_HOST`）：

```bash
docker run -d --name oj-judge --restart always --privileged --network host \
  --shm-size=2g \
  -v /home/dev/oj-in/judge.yaml:/root/.hydro/judge.yaml \
  -v /home/dev/oj-in/mount.yaml:/root/.hydro/mount.yaml \
  docker-oj-judge
```

重建评测容器必须带 `--shm-size=2g`，对应 `install/docker/docker-compose.yml` 的 `shm_size: 2gb`。内存盘大小写不进镜像，只拷源码或重启进程不会改变它；漏掉这个参数时 Docker 使用默认的 64MB。

挂载的 `/home/dev/oj-in/judge.yaml` 不要覆盖。重建后确认里面仍有 `concurrency: 2` 和 `stdio_size: 64m`，这两项与 `install/docker/judge/judge.yaml` 一致。启动后用 `docker inspect oj-judge --format '{{.HostConfig.ShmSize}}'` 核对，结果应为 `2147483648`。

不要把 OJ 绑到云主机的 80 或 8888。对外入口是 OpenResty 里的 `mahao.anosm.com`，反代到 `127.0.0.1:8899`。没有用户要求时不要改 nginx 和证书。

## 验收

- 云主机：`https://mahao.anosm.com/status` 返回 200，`http://mahao.anosm.com/status` 仍返回 200
- 从发布工作区执行关键页面冒烟检查：`python3 scripts/smoke_test_pages.py --base-url https://mahao.anosm.com`。教师页面或交互功能变更时，按本地验收部分设置测试 Cookie / Turtle 路径，并运行相应检查。失败时不要更新部署标记；先回滚或修复，再重跑全部检查。
- 后端容器 `oj-backend` 在运行
- 若动过评测机：`oj-judge` 和 `oj-mongo` 在评测机那套 Docker 里运行；默认 Docker 里 `pedantic_cerf`、`ppt-system` 仍是原来的运行时间
- 回复里写清发布的 commit、动了哪台机器、增量还是整镜像重建
