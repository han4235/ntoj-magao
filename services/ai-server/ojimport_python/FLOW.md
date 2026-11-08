# Python 搬题姬流程

本目录只定义 Python 单题导入规范，与 `ojimport/` 下的 C++ 搬题姬提示词、步骤和 C++ 生成器分开维护。

页面在“单题”任务中选择 Python 后，`language=python` 经 Hydro 后端签名传给 ai-server。搬题姬使用本目录的独立提示词和版本，生成 `std.py`、`mkin.py`；独立校验器检查 Python 程序与测试数据生成器，Python runner 生成 `.in/.out`。没有传 `language` 时仍按原 C++ 流程生成 `std.cpp` 和 `mkin.h`。

理论试卷不依赖编程语言，继续使用 `ojimport/` 的既有规范。
