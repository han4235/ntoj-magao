# ai-server 与 md-playwright-solution 流程对照（skill=problem_solution, v2.0.0）

`ai-server/solution/` 与 `.cursor/skills/md-playwright-solution/` 同源同步，由 `app/solution_spec.py` 拼装系统提示词，`app/skills/problem_solution.py` 负责取题、判定轻/重模板、调模型、`g++` 编译与样例实测校验、通俗化润色并交后端入库。

| 步骤 | skill 原文 | ai-server 执行 |
|------|-----------|----------------|
| 00 | `00-detect-input.md` | 不做：后端固定按 domainId + docId 单题提交 |
| 01 | `01-init.md` | `problems/<pid>_problem.md`：题面与难度/标签直接从 Mongo 读出（`app/hydro_problem.py`） |
| 02 | `02-fetch-problem.md` | 由 `load_problem` + `content_zh` 代替网页抓取 |
| 03 | `03-statement.md` | 判定轻/重模板；只写 `## 题意提炼`（严禁复述题目描述/输入输出/样例/数据范围 5 节） |
| 04 | `04-analysis.md` | 轻模板写 `## 解题思路`（含 `text` 步进演示框/编号手算）；重模板写 `## 算法分析` |
| 05 | `05-code.md` | 全难度完整 NOI 规范；GESP 1~3 级直写 `main()`；单组直写 `cin >> ...;` |
| 06 | `06-complexity.md` | 轻模板合并 `## 复杂度与易错点`；重模板分写 `## 复杂度分析` + `## 边界情况与易错点` |
| 07 | `07-format-check.md` | `problem_solution.issues_of()` 机检结构/禁句/黑话 + `verify_cpp_blocks()` 用 `g++` 编译与样例实测 |
| 08 | `08-humanize.md` | `_humanize_pass()` 独立通俗化润色（锁定标题、表格、`text` 演示框与 `cpp` 代码块） |
| 09 | `09-save.md` | 不落盘到技能目录：写 `{题目编号}_{题目名称}.md`，payload 交后端入库为置顶题解 |
| 10 | `10-batch.md` | 不做：一个任务一篇题解 |

材料：`solution/SKILL.md`、`solution/steps/*.md`、`solution/references/solution-spec.md`、`solution/prompts/solution_preamble.md`。
skill 更新后用 `scripts/sync_solution_from_skill.sh` 覆盖，`VERSION`、`FLOW.md`、`prompts/` 由本仓维护。

校验：`python3 -m app.solution_spec`；`/health.solution.bundle_ok`；缺材料时创建 `problem_solution` 任务返回 503。

输出契约（后端据此入库）：

```text
payload = {
  "domainId", "docId", "pid", "title",
  "content": "<整篇题解 Markdown>",
  "lines", "stages", "chars"
}
```
