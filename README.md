# obsidian-note-standard-editor

把 `obsidian-note-standard` 笔记规范技能**内置在插件里**：装上插件就自动装好技能，卸载插件自动删掉技能；同时在 DSH 设置页（设置 → 笔记规范）提供这份技能的编辑器。

## 能做什么

- **内置技能 + 自动部署**：插件包内 `skill/` 带着技能的全部四份文件。首次安装并启用插件时，自动复制到 `<DSH_HOME>/skills/obsidian-note-standard/`，无需手动放文件。
- **卸载自动清理**：卸载 / 停用插件时，只要台账存在就自动删除这份技能——用户改过也一样删。
- **设置页编辑器**：编辑 `SKILL.md`、`references/笔记模板.md`、`references/归档速查.md`、`scripts/check-note.ps1`。
- **编码卫生**：三个 `.md` 写 **UTF-8 无 BOM**，`check-note.ps1` 写 **UTF-8 带 BOM**（Windows PowerShell 5.1 没 BOM 会读中文报假语法错）。

## 技能生命周期（关键设计）

| 时机 | 行为 |
|---|---|
| 台账 `.installed-by-editor.json` 存在 | 直接返回，一个字节都不碰（哪怕用户误删了 `SKILL.md`） |
| 无台账、目录有内容、四份文件逐字节一致且无多余文件 | 「认领」：只补写台账，不覆盖文件。这样卸载时能正常删除 |
| 无台账、内容与包内**不同**或有额外文件 | 完全不碰。视为用户自己的技能 |
| 目标目录不存在 / 空目录 | 从包内 `skill/` 复制四份文件，写部署台账（记录每个文件的 sha256） |
| 卸载 / 停用时 | 台账存在 → 删除整个技能目录（用户改过也一样删） |

删除判据是台账 `.installed-by-editor.json` 是否存在，不比对文件内容——用户哪怕只改一个字，卸载时也一并删除。但**部署**判据同样是台账：台账在就绝不覆盖，所以「用户误删一份文件后重启插件」不会把其它三份被改过的文件冲掉。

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

启用后技能会自动出现在 `%DSH_HOME%\skills\obsidian-note-standard\`（例如 `C:\Users\<你>\.dsh\skills\obsidian-note-standard\`）。

## 边界

- 路由只接受本机回环地址（`127.0.0.1` / `::1`）的请求，其它来源一律 403；只操作固定的技能目录，不接受任意路径参数。
- POST 必须是 `application/json`，否则 415——堵掉 `text/plain` 的跨站简单请求。
- 写文件走「临时文件 + rename」原子替换，进程崩溃不会留下截断的 `check-note.ps1`。
- 技能落地位置跟随 `DSH_HOME` 环境变量（默认 `~/.dsh`），换机器 / 换 profile 不需要改代码。
- 卸载清理只在插件被正常停用 / 卸载时触发；手工删插件目录不会跑清理逻辑。
- 更新插件后若包内技能内容变了，已部署的那份**不会**被自动覆盖——避免冲掉用户在设置页里的编辑。需要同步时，卸载再装一次。
