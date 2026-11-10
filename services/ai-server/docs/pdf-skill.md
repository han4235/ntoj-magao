# 材料转题包

创建任务时 `kind` 必填：`single`（单题）或 `theory`（理论试卷）。

## 输入（三选一）

| source | 表单字段 | 说明 |
|--------|----------|------|
| file | `file` | PDF、Word（doc/docx）、txt/md，最大 32MB |
| url | `url`、可选 `fetch_cookie` | http(s) 网页；Cookie 仅当次任务，不落任务 JSON |
| text | `text` | 纯文本粘贴，最大 512KB |

HMAC 摘要：文件为文件内容的 SHA256；链接与文本为对应 UTF-8 字符串的 SHA256。

## markdownify

与 Cursor **markdownify** MCP 相同引擎（markitdown）。实现见 `app/markdownify.py`：

- `file_to_markdown`：本地文件
- `url_to_markdown`：先 `urllib` 抓 HTML 再 markitdown（避免洛谷等对 markitdown 直连返回 418）
- `text_to_markdown`：写入临时 txt 再转换

可选环境变量（`oj-ai` / `phase_b_local.env` → `oj-ai.runtime.env`，**勿把 Cookie 提交 git**）：

| 变量 | 作用 |
|------|------|
| `FETCH_TIMEOUT` | 抓取超时秒数，默认 60 |
| `FETCH_USER_AGENT` | 自定义 UA（乱设可能导致洛谷 302 环） |
| `FETCH_COOKIE` | 任意站点请求附带 `Cookie` 头 |
| `FETCH_COOKIE_LUOGU` | 仅 `*luogu*` 域名，优先于 `FETCH_COOKIE` |

中间文件：`extracted.md`、`llm_response.txt`。

PDF 文件先用 PyMuPDF 的文字坐标定位题干缺字或连续空选项。对这些疑似由矢量文字/公式造成的空洞，只把局部裁剪图像按 `LLM_VISION_MODEL`（默认 `deepseek-flash`）→ 本地 Tesseract（`chi_sim+eng`）→ GLM-OCR（默认 `glm-ocr`）的顺序识别；某级未配置、调用失败或置信度不足时进入下一级。三级都无法可靠识别时，记录每一级的识别结果/失败原因，在题目中保留“待人工核对”标记，并继续生成题包；最终任务页以警告显示需要人工检查的页码和区域。随后核对 PDF 内嵌位图：PyMuPDF 只提取实际嵌入的 PNG/JPG/GIF/WebP 图片；普通文字、未定位到缺字的矢量对象以及整页渲染图不会发送给视觉模型。位图内容无法可靠识别时也作为人工核对警告，不阻断整份题包。识别补充分别写入 `pdf_gap_ocr_supplement.md` 和 `vision_supplement.md`。最后由任务所选文本模型整理题面。

理论卷整理时，先由任务所选模型采集原卷答案表。只有没有采集到答案或答案不合法的题目，才会交给同一个任务所选模型补答；已采集到的合法答案直接保留。补答时会先尝试从材料中重新识别答案，仍无法识别才依据题意、选项和代码推导，并保存简短依据。模型调用失败时按全局顺序自动降级到 GPT-6 Luna，再降级到 DeepSeek Flash。

## 题包与搬题姬

Skill 名仍为 `pdf_to_problem_packs`（兼容旧配置）。

- **kind=single**：`ojimport/` 含 steps/00–11、gesp 课件、`question` 模板；LLM 一次输出题面+标程+`mkin.h`，再本地跑 step07（`g++ mkdata`）与 step08 导入。见 `FLOW.md`。
- **kind=theory**：`ojimport/theory/`（`FORMAT.md`、`template/`、`example_*`）+ `theory_llm_system()`。
- 部署校验：`python -m app.ojimport_spec` 或 `/health` 的 `ojimport.bundle_ok`。
