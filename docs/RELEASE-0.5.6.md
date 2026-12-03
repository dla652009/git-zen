# git-zen 0.5.6

## OpenCode Go 兼容性修复

- 调用 OpenCode Go 官方接口时，Git Zen 现在会发送该接口要求的会话标识，修复 AI 生成分支名时因缺少 `x-opencode-session` 而出现的 HTTP 400。
- 使用 OpenCode Go 时，「设置 › AI › 测试连接」会用当前填写的模型发一条短生成请求，直接验证生成接口。
