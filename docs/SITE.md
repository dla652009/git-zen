# 官网（website/）

静态单页，深色主题与桌面端默认皮肤同源（品牌色 `#8b7ff5`）。纯 HTML/CSS，
无框架、无构建步骤、无外部字体与 CDN 依赖。

- `website/index.html` —— 落地页
- `website/style.css` —— 样式与主题令牌
- `website/assets/app-screenshot.jpg` —— 界面截图（源自 [归档设计稿](archive/mockups/)，已压成 JPEG）

线上地址：<https://dla652009.github.io/git-zen/>

## 部署方式：gh-pages 分支

**不走 GitHub Actions。** 本机的 GitHub 凭据是 PAT，缺少 `workflow` scope，
任何修改 `.github/workflows/` 的推送都会被 GitHub 拒绝：

```text
refusing to allow an OAuth App to create or update workflow
" .github/workflows/pages.yml" without "workflow" scope
```

所以改用 Pages 的分支部署：仓库 Settings › Pages › Source =
`Deploy from a branch`，分支 `gh-pages` / 目录 `/ (root)`。

`gh-pages` 是一个**独立的 orphan 分支**（历史与 main 无关），根目录直接放
website 的内容。每次发布是强制推送，历史不累积。

## 更新官网

1. 改 `website/` 下的文件，提交到 `main`
2. 同步到部署分支：

```bash
bash scripts/deploy-site.sh
```

约 1 分钟后线上生效。

## 以后想切回 Actions

需要先换一个带 `workflow` scope 的凭据（重新生成 classic PAT，或配置 SSH key），
然后恢复 `.github/workflows/pages.yml` 并把 Pages Source 改回 `GitHub Actions`。
那样就能做到 push `main` 自动发布，不用手动跑同步脚本。

## 自定义域名

在 `website/` 里放一个 `CNAME` 文件（内容是裸域名，无协议无斜杠），
同步后到 Settings › Pages 填 Custom domain 并开启 Enforce HTTPS。
同时需要到域名商配 CNAME 记录指向 `dla652009.github.io`。
