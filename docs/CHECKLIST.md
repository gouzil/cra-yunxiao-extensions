# 第一轮放行检查清单（Cra 动态文件夹插件 · 零输入）

> 依据设计稿 §6 与「零输入」要求整理。无需任何 PAT/组织输入。

## 前置

- [ ] 安装包 `releases/cra-yunxiao-live-folder-v0.2.0.zip`：`unzip -l` 应列出 manifest.json / main.js / icon.svg 三个文件。
- [ ] **Cra 加载**：Settings → Plugins → Add Plugin… 选择 ZIP，无报错；插件可开关。
- [ ] **站点授权**：安装弹窗列出 `codeup.aliyun.com` 与 `flow.aliyun.com`（以你身份只读）。
- [ ] **已在 Cra 登录云效**（该 Space 的 Profile；打开 https://devops.aliyun.com 应为已登录）。

## 放行条件

- [ ] **新建文件夹零输入**：+ → Live Folder → 云效合并请求，无任何输入框/连接串。
- [ ] **一个文件夹装全部**：所有组织/仓库的 MR 出现在同一个文件夹，去重、按时间倒序。
- [ ] **二级目录分组**：按 `组织名/仓库名`（单一组织 = 仓库名）分组，组头可展开。
- [ ] **我的 MR / 待我评审**：过滤切换正常工作；行标签区分 待评审/已评审/状态未知。
- [ ] **点击行打开官方 MR 页**（codeup.aliyun.com），不带任何令牌。
- [ ] **悬停 CI 卡片**：当前版本（MERGE_SOURCE 最大 versionNo）检查汇总；新提交升版本后旧绿灯不沿用。
- [ ] **未知/缺权限不绿**：CI 未知状态、403、取不到版本 → 不算“通过”。
- [ ] **未登录/失败不伪装为空**：未登录（302 到登录页）→ 显示“未登录云效”；429 → 显示限流。
- [ ] **流水线**：各组织最近 5 条流水线的最近一次运行；从未运行不产生行；与 MR 结果无关。
- [ ] **只读**：抓包/代理确认所有请求为 GET 到 codeup.aliyun.com / flow.aliyun.com，无写操作、无凭据落盘。

## 专项（不计入 v0.1 完成）

- [ ] Region 版（需独立域名与登录态）。
- [ ] 单条流水线绑定与深链路。
- [ ] 写操作（合并/评论/重跑）、团队共享（设计稿 §5 均明确不在 v0.1）。

## 无凭据冒烟

- [ ] 用例全绿：`node_modules/.bin/vitest run plugins/yunxiao/tests/plugin.test.ts`（18 个）。
