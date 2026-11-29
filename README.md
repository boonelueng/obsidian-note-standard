# obsidian-note-standard-editor

把 `obsidian-note-standard` 笔记规范技能**内置在插件里**：装上插件就自动装好技能，卸载插件自动删掉技能；同时在 DSH 设置页（设置 → 笔记规范）提供这份技能的编辑器。

## 能做什么

- **内置技能 + 自动部署**：插件包内 `skill/` 带着技能的全部四份文件。首次安装并启用插件时，自动复制到 `<DSH_HOME>/skills/obsidian-note-standard/`，无需手动放文件。
- **卸载自动清理**：卸载 / 停用插件时自动删除这份技能——但只在「用户没改过」的前提下。
- **设置页编辑器**：编辑 `SKILL.md`、`references/笔记模板.md`、`references/归档速查.md`、`scripts/check-note.ps1`。
- **编码卫生**：三个 `.md` 写 **UTF-8 无 BOM**，`check-note.ps1` 写 **UTF-8 带 BOM**（Windows PowerShell 5.1 没 BOM 会读中文报假语法错）。

## 技能生命周期（关键设计）

| 时机 | 行为 |
|---|---|
| 目标目录不存在 | 从包内 `skill/` 复制四份文件，写部署台账 `.installed-by-editor.json`（记录每个文件的 sha256） |
| 目标目录已存在、无台账、且内容与包内**逐字节一致** | 「认领」：只补写台账，不覆盖文件。这样卸载时能正常删除 |
| 目标目录已存在、内容与包内**不同** | 完全不碰。视为用户自己的技能 |
| 卸载 / 停用时 | 台账存在且所有文件仍与部署时一致 → 删除整个技能目录 |
| 卸载 / 停用时，用户改过任意一份 | **保留整份技能**，控制台说明原因。绝不销毁用户数据 |

删除判据是「逐字节 sha256 全等」，不是时间戳，也不是目录存在与否——所以用户哪怕只改一个字，卸载也不会删。

## 工作原理

- 宿主侧 `index.js`
  - 用 `ctx.effect(...)` 注册部署，并把清理函数作为 effect 的 cleanup 返回，插件停用 / 卸载时由框架自动调用。
  - 注册本机回环 HTTP 路由 `/obsidian-note-standard-editor/files`（`webServer` 方案，与 `dsh-sidebar-rail` 相同），由宿主进程用 `node:fs` 读写技能目录。
- 浏览器端 `client.js`：在 `settings.section` 槽注册「笔记规范」设置页，通过 `fetch` 调上面的路由。

## 目录结构

```
obsidian-note-standard-editor/
├── index.js            宿主侧：技能部署 / 清理 + 编辑器路由
├── client.js           浏览器侧：设置页编辑器
├── cordis.patch.yml    Loader 插入行
├── package.json
├── locale/zh.json
└── skill/              内置的技能本体（部署源）
    ├── SKILL.md
    ├── references/笔记模板.md
    ├── references/归档速查.md
    └── scripts/check-note.ps1
```

## 安装

用 DSH 的「插件 → 添加插件」安装本目录，或 `plugin_manager` `install_bundle` 指向本目录。

启用后技能会自动出现在 `C:\Users\J\.dsh\skills\obsidian-note-standard\`。

## 边界

- 路由只在本机回环地址服务，只操作固定的技能目录，不接受任意路径参数。
- 技能落地位置跟随 `DSH_HOME` 环境变量（默认 `~/.dsh`），换机器 / 换 profile 不需要改代码。
- 卸载清理只在插件被正常停用 / 卸载时触发；手工删插件目录不会跑清理逻辑。
- 更新插件后若包内技能内容变了，已部署的那份**不会**被自动覆盖——避免冲掉用户在设置页里的编辑。需要同步时，卸载再装一次。
