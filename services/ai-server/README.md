# ai-server

评测机上的任务服务。青石后端把文件转发过来，这里按 skill 生成题包，再调用 Hydro 的 `/problem/import/hydro`。

## 本地

```bash
cd services/ai-server
pip install -r requirements.txt   # 或 python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
python3 scripts/phase_b_autofill_env.py   # 自动填 LLM_API_KEY；HYDRO sid 导入时自动签发
./scripts/phase_b_restart.sh
```

`GET /health` 的 `ok` 和旧 `ojimport` / `solution` 字段表示 C++ 默认分支；Python 分支分别看 `ojimport_python.bundle_ok` 和 `solution_python.bundle_ok`，Scratch 题解看 `solution_scratch.bundle_ok`。`HYDRO_BASE_URL` 默认本机即可；`HYDRO_IMPORT_TOKEN` 可留空（`HYDRO_AUTO_SID=1` 时走 oj-mongo 短时票据，同 upload-hydro-problems）。

### 阶段 B 冒烟（理论卷，curl）

```bash
cd services/ai-server
./scripts/phase_b_restart.sh
python3 scripts/phase_b_submit_theory.py
```

浏览器：`http://127.0.0.1/ai/jobs`（需 dtoj-ai 已部署、账号有建题权限）。容器内 `AI_SERVER_URL=http://host.docker.internal:8090`。

## 评测机

用评测机那套 `DOCKER_HOST`，单独起容器 `ai-server`，不要动 `oj-judge`。环境变量：

- `AI_SERVER_HMAC_SECRET`：与云主机 `oj-backend` 相同
- `HYDRO_BASE_URL`：青石对外地址
- `HYDRO_IMPORT_TOKEN`：有创建题目权限的短期或专用 sid
- `JOB_DATA_DIR=/data/jobs`
- `LLM_BASE_URL`：one-api 的 OpenAI 兼容地址，容器网络里是 `http://one-api:3000/v1`
- `LLM_API_KEY`：one-api 颁发的令牌，不是厂商密钥
- `LLM_MODEL`：未指定任务模型时使用的默认生成模型，缺省为 `gpt-6-luna`；也可填 one-api 渠道或其他已接入模型名
- `LLM_VISION_MODEL`：PDF 公式/图示局部核对模型，默认 `gpt-6-luna`
- `GLM_OCR_API_BASE_URL`、`GLM_OCR_API_KEY`、`GLM_OCR_MODEL`：矢量缺字识别的末级 OCR 引擎，默认智谱 `layout_parsing` / `glm-ocr`

PDF 转题包先用 PyMuPDF 定位题干缺字和连续空选项。对这些 PDF 矢量/文字空洞，只发送局部裁剪图像，并按 `LLM_VISION_MODEL` → 容器内 Tesseract（中文简体 + 英文）→ GLM-OCR 的顺序识别；未配置、调用失败或结果置信度不足时自动进入下一级。三级都未能可靠识别时，会把对应位置标记为“待人工核对”，记录每级的识别结果/失败原因，并继续生成题包。结果写入 `pdf_gap_ocr_supplement.md`。随后由 `LLM_VISION_MODEL` 单独核对 PDF 实际嵌入的 PNG/JPG/GIF/WebP 位图；无法读取的图片也转为待人工核对警告，不阻断题包生成。普通页面文字、整页渲染图以及未定位到缺字的矢量绘图不会发送给视觉模型。最后由任务所选的 `LLM_MODEL` 综合正文和补充内容抽取题目及原卷答案表。理论卷只有在答案未能从原卷采集时，才由同一个任务所选模型补答；已采集到的答案直接沿用。模型调用失败时按全局顺序自动降级到 GPT-6 Luna，再降级到 DeepSeek Flash。

## 材料与 markdownify

教师可上传 **PDF/Word/文本文件**、提交 **网页链接** 或 **纯文本**。一律经 **markdownify（markitdown）** 转成 Markdown（`app/markdownify.py`），再交给模型整理题包。接口字段 `source` 为 `file` / `url` / `text`，详见 `docs/pdf-skill.md`。

C++ 搬题姬步骤与模板只在 `ojimport/`，沿用原有 GESP、CSP、C++ 标程及 `mkdata` 生成流程。AI 导题页的单题任务可以选择 Python；选 Python 时 `language=python`，独立走 `ojimport_python/` 提示词、`app.python_problem_pack` 校验与 `app.python_testdata_run` 数据生成，产出 `std.py` 和 `mkin.py`。未传语言时仍走 C++；理论试卷继续走原流程。Python 题包不会进入 C++ 标签自动归类。

两套材料分别随镜像部署。发版前执行 `python -m app.ojimport_spec` 和 `python -m app.ojimport_python_spec`；`/health` 分别报告两个分支的版本、缺失项和 bundle 状态。

## 题解生成（skill=problem_solution）

题目详情页的「AI 生成题解」由教师先选择 C++ 分档题解、Python 完整题解或 Scratch 积木题解，再将所选 `language` 签名传给 ai-server。从课程进入时，后端仍验证 `trid` 确实包含当前题目。Python 选择走独立 Python skill，在唯一的 `## 完整题解` 下按问题建模、解题思路、算法步骤、Python 实现、正确性与复杂度五块组织内容。Scratch 选择走独立 Scratch skill，按问题建模、解题思路、算法步骤、积木实现四块组织内容，并校验积木实现区使用一份缩进文本积木清单。这些分块属于同一个解法，不按分数或测试点拆阶段。

C++ 材料只在 `solution/`，Python 材料和 skill 分别在 `solution_python/` 与 `app/skills/python_problem_solution.py`，Scratch 材料和 skill 分别在 `solution_scratch/` 与 `app/skills/scratch_problem_solution.py`。各分支有独立的版本、提示词、结构校验和 health 状态；调整 Python 或 Scratch 规范不会改变 C++ skill。

- 入口：`POST /internal/jobs`，`skill=problem_solution`、`kind=solution`、`domain_id` + `doc_id`
- 产出：`payload.content` 是整篇题解 Markdown，后端写为置顶题解
- 自检：`app/skills/problem_solution.py`、`app/skills/python_problem_solution.py` 和 `app/skills/scratch_problem_solution.py` 分别校验各自语言与结构；不合规时回抛模型补齐，最多 3 轮
- skill 更新：`scripts/sync_solution_from_skill.sh` 只同步 C++ 的 `solution/` 材料；Python 和 Scratch 规范分别更新 `solution_python/` 与 `solution_scratch/`
- 发版前执行 `python -m app.solution_spec`、`python -m app.solution_python_spec` 和 `python -m app.solution_scratch_spec`；分别检查 `/health.solution.bundle_ok`、`/health.solution_python.bundle_ok` 与 `/health.solution_scratch.bundle_ok`

## 模型与 ChatGPT 订阅

Skill 需要模型时调用 `ctx.llm.chat()`：默认及 DeepSeek 请求发到旁边的 `one-api` 容器；选择 `chatgpt-plan` 时由 ai-server 使用 SIWC 凭证直接请求 OpenAI Responses API。厂商 API 密钥仍只配在 one-api 的渠道里。

`one-api` 只监听评测机本机 `127.0.0.1:3000`。管理页用 SSH 隧道打开，在渠道页填入真正的模型密钥。还没加渠道时，`/health` 里 `llm.model` 为空，聊天会报未配置模型。

可选模型 `gpt-6-luna` 使用服务端统一授权的 ChatGPT 账号，通过 Sign in with ChatGPT 调用 Responses API；它与 one-api 并存，不会影响现有 DeepSeek 模型。所有选择该模型的任务共用同一账号和用量，不按教师隔离。`chatgpt-plan` 仅作为旧任务的内部兼容别名保留。启用前请确认账号、组织和使用场景符合 OpenAI 当前 SIWC 条款及预览限制。

可选模型 `gemini-flash` 使用 [Google AI Studio](https://aistudio.google.com/apikey) 的 API Key，经 OpenAI 兼容端点直连 Gemini。默认按下列 Gemini 候选顺序尝试，全部失败后依次尝试 `gpt-6-luna` 和 `deepseek-flash`。C++ 分档题解的通俗化润色优先走 `gemini-flash-lite`（即 `gemini-3.5-flash-lite`）；Python 简化题解不走该润色步骤。与 DeepSeek、ChatGPT 订阅并行；免费档有速率限制，且按 Google 政策可能用于改进产品。环境变量：

- `GEMINI_API_KEY`：AI Studio 创建的 Key（勿提交 git）
- `GEMINI_FLASH_MODEL`：可选，默认 `gemini-4-hydrogen`（自动降级链：`gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3-flash-preview`）
- `GEMINI_FLASH_LITE_MODEL`：可选，默认 `gemini-3.5-flash-lite`
- `GEMINI_API_BASE_URL`：可选，默认 `https://generativelanguage.googleapis.com/v1beta/openai`

教师端模型选择器会出现「Gemini Flash（免费）」；未配置 Key 时选该模型会返回 503。若把 `LLM_VISION_MODEL` 设为 `gemini-flash`，PDF 局部多模态 OCR 也会走同一 Key（需所选 Gemini 型号支持图像输入）。

授权和部署：

1. 在本机安装 ai-server 依赖，并生成一枚 Fernet 密钥。将输出值原样配置到本机授权环境和 ai-server 运行环境，不能提交到仓库或发到聊天里：

   ```bash
   cd services/ai-server
   .venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
   ```

2. 将密钥写入未纳入版本控制的 `scripts/phase_b_local.env`（本机测试）或服务器 `install/docker/oj-ai.runtime.env`（Docker）。本机测试时先加载本地环境文件：

   ```bash
   set -a
   source scripts/phase_b_local.env
   set +a
   ```

3. 用稳定的 VM host ID 在本机完成浏览器授权。首次登录会注册 SIWC 客户端；确认授权页展示的应用名及套餐用量权限。凭证默认保存到 `$JOB_DATA_DIR/siwc/credentials.fernet`，文件已加密：

   ```bash
   HOST_ID="urn:uuid:$(uuidgen | tr '[:upper:]' '[:lower:]')"
   .venv/bin/python scripts/chatgpt_plan_login.py --host-id "$HOST_ID"
   ```

   同一 VM 后续重新授权时应继续使用原 host ID。把加密凭证通过受保护的 SSH/SCP 传到服务器持久化目录 `install/docker/data/ai-jobs/siwc/credentials.fernet`；不要把明文令牌或凭证文件提交 git。Docker 默认将该目录挂载为 `/data/jobs`。

4. 设置 `CHATGPT_PLAN_MODEL` 为账号可用模型的 `slug`，并可通过 `CHATGPT_PLAN_REASONING_EFFORT` 指定思考 effort；默认 `high`，实际可用级别取决于所选模型。授权成功后可在本机（或复制到运行环境并加载同一密钥后）查询模型：

   ```bash
   .venv/bin/python -m app.siwc_admin models
   ```

   配置密钥、`CHATGPT_PLAN_MODEL` 和凭证文件后，按对应流程重启 ai-server。模型选择器提供 `gpt-6-luna`。Responses 请求固定使用 `store=false`、`stream=true`，只有收到 `response.completed` 才视为成功；服务端会加密保存轮换后的 refresh token。

`CHATGPT_SIWC_ENCRYPTION_KEY`、`CHATGPT_PLAN_MODEL`、`CHATGPT_PLAN_REASONING_EFFORT` 和可选的 `CHATGPT_SIWC_CREDENTIALS_FILE` 由本机重启脚本及 Docker 环境转换脚本透传。Docker 默认凭证路径为 `/data/jobs/siwc/credentials.fernet`，通常不需要单独设置文件路径。

## Cursor Agent API

Cursor Agent 接口独立于 `ctx.llm.chat()`，不会作为普通模型出现在题目生成器的模型选择器中。它使用 Cursor Python SDK 在 Cursor Cloud 的无仓库隔离环境中运行 Agent，不访问 ai-server 本地文件、Hydro 仓库或传入额外环境变量。提示词会发送到 Cursor，并按 Cursor 账号的隐私模式和用量规则处理。

接口为 `POST /internal/cursor/agent`，表单字段 `prompt`，需使用 `AI_SERVER_HMAC_SECRET` 签名。签名摘要为 `sha256(prompt.encode("utf-8"))`，签名消息为 `timestamp + "\n" + "cursor_agent" + "\n" + digest`；提示词上限 64KB。接口同步等待 Agent 返回文本。

默认关闭。设置 `CURSOR_AGENT_ENABLED=1` 和 `CURSOR_API_KEY` 后启用；可选 `CURSOR_AGENT_MODEL` 指定账号可用的模型，留空使用账号/团队默认模型。无仓库 Cloud Agent 需要账号或团队启用该功能，且仓库范围受限的 API Key 不能创建无仓库 Agent。SDK 调用按 Cursor 的计划和用量计费。供多个 OJ 用户使用时应采用获准的团队 Service Account Key，不要未经 Cursor 确认就把个人订阅包装成面向用户的共享代理。


### Python 教学题导入

`python_work_import`（kind=`python_work`）与 `python_turtle_import`（kind=`python_turtle`）分别读取同名目录的 FLOW.md、VERSION、prompts/import.md。两者支持已有文件/链接/文本提取能力，`.py` 文件直接读取源码。结果保存为任务 payload 与工作目录 manifest.json，生成后不自动入库。Hydro `/ai/jobs` 提供 Markdown 草稿预览、标题与题面编辑、教师参考代码查看和逐题确认导入。海龟题累计代码通过 AST 校验并与完整参考源码一致，作品题示例独立校验。静态语法校验不会执行模型代码；浏览器运行验收需要在导入后的题目编辑器完成。当前未实现素材图片生成、导入前画布运行或课程章节自动关联。

截图材料：Hydro 增加截图来源，支持上传或粘贴单张 PNG/JPG/WebP（10MB以内），提交前展示预览。ai-server 将图片识别为 screenshot 来源，通过共享视觉识别提取 Markdown，四种导入类型共用该识别入口。截图识别优先使用 LLM_VISION_MODEL，未设置时用 gpt-6-luna。失败后依次尝试 gemini-3.8-flash 和 deepseek-flash。视觉服务断开或返回空内容时，会尝试本机 tesseract（中英文）识别文字；仅在识别到足够文字时继续，任务中明确提示图示、公式和代码缩进待人工核对。
