# Cra / weft 动态文件夹插件：云效合并请求（Yunxiao Live Folder）

[![CI](https://github.com/gouzil/cra-yunxiao-extensions/actions/workflows/ci.yml/badge.svg)](https://github.com/gouzil/cra-yunxiao-extensions/actions/workflows/ci.yml)

只读的 **动态文件夹（Live Folder）插件**，**纯 Cookie、零输入**：在 Cra / weft 里安装 → 新建文件夹 →
**什么都不用填**，你当前登录组织的「我创建的 + 待我评审」合并请求自动出现（按 仓库 分组）。

> 安装包：`releases/cra-yunxiao-live-folder-v0.4.4.zip`。前提：该 Space（Profile）已用应用登录过
> https://codeup.aliyun.com 。

## 快速开始

1. **安装插件**：应用 → Settings → Plugins → **Add Plugin…** → 选择上面的 ZIP
   （授权站点：`codeup.aliyun.com`、`appshell-devops.aliyun.com`）。
2. **新建文件夹**：**+ → Live Folder → 云效合并请求** —— 无需输入任何内容。
3. 文件夹即显示你的合并请求：行标签 待评审 / 已评审 / 草稿 / 冲突 / 未解决评论数；点击打开官方 MR 页。

## 原理：用已登录会话直连控制台接口（无令牌）

- 插件运行在沙箱里，唯一出口是受 `sessionOrigins` 约束的 `cra.session.fetch`（GET、携带该 Space 登录会话）。
- 直接调用**控制台私有接口**（网页也在用）：
  - 用户身份：`codeup.aliyun.com/api/v3/user`
  - 组织列表：`appshell-devops.aliyun.com/api/v1/organizations`
  - MR 列表：`codeup.aliyun.com/api/v4/projects/code_reviews/advanced_search_cr`
- **不需要 PAT / 组织 ID**；范围 = 当前登录组织（在云效控制台切换组织后重建/刷新文件夹）。

## 组件

| 文件                                   | 说明                                                         |
| -------------------------------------- | ------------------------------------------------------------ |
| `plugins/yunxiao/manifest.json`        | 插件清单（id / apiVersion / sessionOrigins / command）       |
| `plugins/yunxiao/main.js`              | 插件代码：describe / refresh / checks / signIn / pageChanged |
| `plugins/yunxiao/tests/plugin.test.ts` | 插件用例（vitest，stub 只放行授权 origin）                   |
| `scripts/package-plugin.mjs`           | 打 ZIP 安装包                                                |
| `src`、`dist`、`sidepanel.html` 等     | 早期 Chrome MV3 原型（保留作参考，非交付物）                 |

## 开发

```bash
pnpm install
pnpm run fmt          # prettier 格式化
pnpm run fmt:check    # 格式检查（CI）
pnpm run typecheck    # tsc --noEmit（CI）
pnpm test             # vitest 全量（CI）
node scripts/package-plugin.mjs  # 打包插件 ZIP
```

CI（GitHub Actions）：格式检查 + 类型检查 + 测试，见 `.github/workflows/ci.yml`。

## 边界（v0.4）

- 范围 = 当前登录组织的 opened MR；多组织需在控制台切换后重建/刷新。
- 未接入：MR 的 CI 检查卡、最近流水线（需在控制台补拍网络请求后接入，方法见 docs/RECEIPTS.md）。
- 只读；合并 / 评论 / 重跑留在云效官网。
