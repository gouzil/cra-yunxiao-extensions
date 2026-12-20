# Changelog

## [0.4.4] — 2026-12-20

纯 Cookie、零输入版本（首个稳定可用版）。

- 改为复用登录会话直连云效控制台接口（/api/v3/user、appshell /api/v1/organizations、/api/v4 …/advanced_search_cr），移除 PAT 与一切输入项
- 修复宿主 URL 唯一性校验导致的整体失败（web_url=仓库页重复 → 改用 detail_url）
- 解析按真实字段校准；单条坏数据跳过不拖垮文件夹
- 打包脚本跨平台平铺压缩
- 新增 CI（prettier / tsc / vitest）与发布工作流

### 历史

- v0.1：PAT 令牌直连数据面（openapi-rdc）
- v0.2：web 域 /oapi/v1 会话接口实验（不可行，仅存档）
- v0.3：令牌/会话双模式（过渡方案）
- v0.4.0–0.4.3：纯 Cookie 版迭代（组织/仓库/用户接口建模）
