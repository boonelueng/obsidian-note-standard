window.__ModuleLoader__.load({
  id: '@local/obsidian-note-standard-editor',
  factory(require) {
    const React = require('react')
    const { useEffect, useState } = React
    const h = React.createElement

    const NS = 'obsidian-note-standard-editor'

    // 双源说明（有意保留，不是遗漏）：
    //   · 这里是「运行时 UI 字典」，必须由本文件通过 ctx.locale.register(NS, { zh }) 主动注册，
    //     DSH 的 locale 服务不会自动把包内 locale/*.json 塞进运行时字典表。
    //   · locale/zh.json 是「静态元数据」，供 Plugin Manager / Settings 在不激活插件的情况下
    //     读取 meta.title / meta.description（插件列表里的名字与简介）。
    // 两者用途不同、加载时机不同，因此同名键重复是设计使然；改文案时两处都要同步。
    const zh = {
      'nav': '笔记规范',
      'load': '读取中…',
      'loadError': '读取失败',
      'save': '保存',
      'saving': '保存中…',
      'saved': '已保存',
      'saveFailed': '保存失败',
      'unsaved': '有未保存的修改',
      'reload': '重新读取',
      'bomHint': '（保存时自动补 BOM）',
    }

    const BOM_PATHS = new Set(['scripts/check-note.ps1'])

    function EditorPage({ t }) {
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [skillDir, setSkillDir] = useState('')
      const [files, setFiles] = useState([]) // [{path, content, original}]
      const [active, setActive] = useState(0)
      const [status, setStatus] = useState('') // '' | 'saving' | 'saved' | 'failed'
      const [dirty, setDirty] = useState(false)

      const load = async () => {
        setLoading(true)
        setError('')
        try {
          const res = await fetch('/obsidian-note-standard-editor/files', { cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          setSkillDir(data.skillDir || '')
          setFiles(data.files.map((f) => ({ path: f.path, label: f.label || f.path, content: f.content, original: f.content })))
          setActive(0)
          setDirty(false)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        } finally {
          setLoading(false)
        }
      }

      useEffect(() => { load() }, [])

      const setContent = (i, content) => {
        setFiles((prev) => prev.map((f, idx) => idx === i ? { ...f, content } : f))
        setDirty(true)
      }

      const save = async () => {
        setStatus('saving')
        setError('')
        try {
          const res = await fetch('/obsidian-note-standard-editor/files', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ files: files.map((f) => ({ path: f.path, content: f.content })) }),
          })
          const data = await res.json()
          if (!res.ok || !data.ok) throw new Error(data.error || 'HTTP ' + res.status)
          setFiles((prev) => prev.map((f) => ({ ...f, original: f.content })))
          setDirty(false)
          setStatus('saved')
          setTimeout(() => setStatus(''), 2500)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          setStatus('failed')
        }
      }

      const activeFile = files[active]

      const s = {
        root: { display: 'flex', flexDirection: 'column', gap: 12, height: '100%', padding: '0 4px' },
        bar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
        title: { fontSize: 15, fontWeight: 600, margin: 0, flex: 1 },
        tabs: { display: 'flex', gap: 4, flexWrap: 'wrap' },
        tab: { padding: '4px 10px', fontSize: 12, borderRadius: 6, border: '1px solid transparent', cursor: 'pointer', background: 'transparent', color: 'inherit' },
        tabActive: { background: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))', borderColor: 'var(--dsw-alias-border, rgba(127,127,127,0.3))' },
        textarea: {
          width: '100%', flex: 1, minHeight: 360, resize: 'vertical',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 13, lineHeight: 1.5, padding: 12,
          borderRadius: 8, border: '1px solid var(--dsw-alias-border, rgba(127,127,127,0.3))',
          background: 'var(--dsw-alias-bg-2, transparent)', color: 'inherit',
          boxSizing: 'border-box', whiteSpace: 'pre', overflow: 'auto',
        },
        btn: { padding: '6px 14px', fontSize: 13, borderRadius: 6, cursor: 'pointer', border: '1px solid var(--dsw-alias-border, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))', color: 'inherit' },
        btnPrimary: { background: 'var(--dsw-alias-accent, #247bbf)', borderColor: 'transparent', color: '#fff' },
        hint: { fontSize: 12, opacity: 0.7 },
        err: { color: 'var(--dsw-alias-danger, #d64541)', fontSize: 12 },
        ok: { color: 'var(--dsw-alias-success, #2e9e44)', fontSize: 12 },
      }

      return h('div', {
        style: s.root,
        // 冒泡阶段兜底：不让本页点击继续冒泡到 DSH shell 的其它委托处理器。
        // 注意：dsh-obsidian-bridge 的路径点击委托在 document「捕获阶段」，
        // 这里拦不住它——真正的修复是下面 tab 按钮不再携带含路径的 title 属性。
        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation() },
      },
        h('div', { style: s.bar },
          h('div', { style: s.title }, t('nav')),
          skillDir ? h('div', { style: s.hint }, skillDir) : null,
          h('button', { type: 'button', style: s.btn, onClick: load, disabled: loading }, t('reload')),
          dirty ? h('span', { style: s.hint }, t('unsaved')) : null,
          status === 'saved' ? h('span', { style: s.ok }, t('saved')) : null,
          status === 'failed' ? h('span', { style: s.err }, t('saveFailed')) : null,
          h('button', { type: 'button', style: { ...s.btn, ...s.btnPrimary }, onClick: save, disabled: loading || status === 'saving' },
            status === 'saving' ? t('saving') : t('save'))),
        h('div', { style: s.tabs },
          files.map((f, i) => h('button', {
            key: f.path,
            type: 'button',
            style: i === active ? { ...s.tab, ...s.tabActive } : s.tab,
            // 关键修复：绝不给按钮挂含路径的 title 属性。
            // dsh-obsidian-bridge 在 document 捕获阶段读 title 判“是否可点开路径”，
            // 一旦命中含 / 且以 .md/.ps1 结尾的 title 就会 postMessage 让 Obsidian
            // 打开该“笔记”，同时 preventDefault/stopPropagation 吞掉本按钮的 onClick
            // → 既弹「未找到笔记」，又导致 tab 无法切换。去掉 title 后 pathOf 回退到
            // textContent（纯 label，不含路径），bridge 不再误判。
            onClick: (e) => { if (e && e.preventDefault) { e.preventDefault(); e.stopPropagation() } setActive(i) },
          }, (f.label || f.path) + (BOM_PATHS.has(f.path) ? ' ' + t('bomHint') : '')))),
        error ? h('div', { style: s.err }, t('loadError') + ': ' + error) : null,
        loading
          ? h('div', { style: s.hint }, t('load'))
          : activeFile
            ? h('textarea', {
                style: s.textarea,
                value: activeFile.content,
                spellCheck: false,
                onChange: (e) => setContent(active, e.target.value),
              })
            : h('div', { style: s.hint }, t('loadError')),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh }), 'obsidian-note-standard-editor: dict')
        const t = (key) => ctx.locale.bind(NS)(key)

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'obsidian-note-standard',
          order: 50,
          label: () => t('nav'),
          locale: NS,
          inject: () => ({ t }),
        }, EditorPage))
      },
    }
  },
})
