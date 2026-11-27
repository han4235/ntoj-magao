# Codex 项目规则索引

## 技能与配置目录

- `.agents/skills/`：项目技能的统一入口；当前映射到 `.cursor/skills/`，两者是同一份技能文件，不要重复维护副本。
- `.codex/rules/`：项目规则的唯一存放位置。
- `.codex/agents/`：Codex 子代理配置。
- `.codex/hooks.json`：Codex hooks 配置。

新增技能时写入 `.cursor/skills/`（经 `.agents/skills/` 访问）；新增规则时写入 `.codex/rules/` 并按下方要求登记。不要为同一技能或规则另建副本。

每次在本仓库开始任务时，先读取并遵守：

- `.codex/rules/karpathy-guidelines.md`：通用行为准则，适用于所有任务。
- `.codex/rules/git-sync-before-edit.md`：通用 Git 同步准则，修改代码前必须先从 GitHub 拉取最新代码，适用于所有任务。

新增规则时：

1. 将规则文件放入 `.codex/rules/`。
2. 在本文件登记规则的路径和适用范围。
3. 每次任务读取通用规则；仅在任务符合登记的适用范围时读取专题规则。
4. 若规则之间冲突，指出冲突并依据更具体、与当前任务更相关的规则处理；仍无法判断时先向用户确认。