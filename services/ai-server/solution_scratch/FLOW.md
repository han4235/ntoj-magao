# Scratch 题解流程

本目录独立维护 Scratch 积木题解规范。Scratch 编程题的题解生成请求由 Hydro 后端签名传递 `language=scratch`；ai-server 据此选择本目录的提示词和 `app/skills/scratch_problem_solution.py` 校验器。题解只包含问题建模、解题思路、算法步骤、积木实现四块；积木实现使用一份缩进文本清单呈现 Scratch 3 积木及嵌套关系。

Scratch 题解不提供 Python 或 C++ 源码，也不拆成分数档位。C++ 与 Python 题解继续走各自独立的目录、skill 和校验器。
