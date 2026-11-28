# obsidian-note-standard

`obsidianDSH` / `E:\obsidian\A_vault` 库的 Obsidian 笔记规范 skill：写作、分类归档、frontmatter、wikilink、编码卫生与交付前校验。

## 内容

- `SKILL.md` — 规范主体（版本、事实基线、分类表、frontmatter、四类骨架、链接、编码、自检、已知坑）
- `references/笔记模板.md` — 四类笔记可直接复制的骨架
- `references/归档速查.md` — 一页纸分类判定与补登写法
- `scripts/check-note.ps1` — 交付前校验脚本（单篇严格 / 全库巡检）

## 安装

把整个目录放到 DSH 的 skills 目录：`C:\Users\J\.dsh\skills\obsidian-note-standard\`（其它机器放到各自的 `~/.dsh/skills/`）。

## 校验用法

```powershell
# 单篇严格校验
& "$env:USERPROFILE\.dsh\skills\obsidian-note-standard\scripts\check-note.ps1" -Note '10-AI 基础\KV Cache 是什么.md'

# 全库巡检
& "$env:USERPROFILE\.dsh\skills\obsidian-note-standard\scripts\check-note.ps1"
```

退出码 = 计入的错误条数，`0` 才算通过。脚本需 UTF-8 带 BOM（Windows PowerShell 5.1 要求）。

## 注意

脚本里的 vault 路径默认指向 `E:\obsidian\A_vault`，可用 `-VaultPath` 覆盖，或设环境变量 `OBSIDIAN_VAULT`。