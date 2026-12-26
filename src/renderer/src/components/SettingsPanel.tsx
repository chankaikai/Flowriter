import { SpacingControl } from './SpacingControl'
import { useState, type JSX } from 'react'
import type { MaterialSupport } from '../../../shared/types'
import type { Cmd } from '@/lib/commands'
import { formatKeys } from '@/lib/keys'
import type { Settings } from '@/lib/settings'
import { THEMES, CUSTOM_THEME_ID, DEFAULT_CUSTOM, themeById, type CustomTheme } from '@/lib/themes'
import { ExpandCard } from './ExpandCard'
import { Icon } from './Icon'
import { AiSetup } from './AiSetup'
import { resetWorkspace } from '@/lib/workspace'
import { FontMapEditor } from './FontPicker'
import { VersionManager, DaysField, clampKeep, HIST_MIN, HIST_MAX } from './VersionAdmin'
import { resolveAi } from '@/lib/ai'
import { Segmented } from './Segmented'
import { AboutPanel } from './AboutPanel'
import { DataPanel } from './DataPanel'
import { ToolchainPanel } from './ToolchainPanel'
import { ImageHostPanel } from './ImageHostPanel'
import { LANGS, tr, trf } from '@/lib/i18n'
import { useAnn } from './Announce'
import { getCustomSources, refreshAnn, setAnnEnabled, setCustomSources } from '@/lib/announce/store'
import { specFromEvent, findConflict } from '@/lib/keyMap'
import { PersonalizePlus } from './PersonalizePlus'
import { RibbonEditor } from './RibbonEditor'
import { CALLOUT_KEYS } from '@/lib/settings'
import { ICON_PALETTES, DEFAULT_FILE_COLOR, iconDataUrl } from '@/lib/iconGen'
import { importThemeCss, listImported, removeImported, MAX_THEME_CSS } from '@/lib/themeImport'
import type { UpdateStatus } from '../../../shared/update'

const SYSTEM_CARD = { id: 'system', label: '跟隨系統', bg: 'linear-gradient(135deg,#fbfaf7 50%,#1c1b19 50%)', fg: '#888', accent: '#888' }
const themeCards = (list: typeof THEMES) => list.map((t) => ({ id: t.id, label: t.label, bg: t.bg, fg: t.fg, accent: t.accent }))

const CALLOUT_DEFAULT: Record<string, string> = { note: '#2a9d8f', tip: '#d99a12', important: '#2f7fe0', warning: '#e8833a', caution: '#e8833a', info: '#2f7fe0', danger: '#e0475b', success: '#2fa96b', question: '#d99a12', summary: '#14a4c8', quote: '#7a6bd6' }
const CALLOUT_NAME: Record<string, string> = { note: '備註', tip: '提醒', important: '重點', warning: '警告', caution: '注意', info: '資訊', danger: '危險', success: '成功', question: '疑問', summary: '總結', quote: '引言' }

const FONT_LABEL = { sans: '無襯線', serif: '襯線', mono: '等寬' } as const

function Row({ label, children, value }: { label: string; children: React.ReactNode; value?: string }) {
  return (
    <div className="set-row">
      <div className="set-label">
        {label}
        {value && <span>{value}</span>}
      </div>
      {children}
    </div>
  )
}

/** 公告通知：總開關、自訂備用來源、立即檢查。 */
function AnnSettings(): JSX.Element {
  const a = useAnn()
  const [src, setSrc] = useState(() => getCustomSources().join('\n'))
  const [busy, setBusy] = useState(false)
  return (
    <>
      <Row label={tr('接收公告通知')}>
        <Toggle on={a.enabled} onChange={setAnnEnabled} />
      </Row>
      <Row label={tr('備用公告來源（每行一個 https 網址，選填）')}>
        <textarea
          className="ai-input" rows={2} spellCheck={false} value={src} placeholder="https://"
          onChange={(e) => setSrc(e.target.value)} onBlur={() => setCustomSources(src.split(/\s+/))}
        />
      </Row>
      <Row label={tr('立即檢查公告')} value={a.lastCheck ? `${new Date(a.lastCheck).toLocaleTimeString()} · ${a.lastOk ? tr('已取得') : a.lastOk === false ? tr('暫時連不上') : ''}` : tr('尚未檢查')}>
        <button className="btn sm" disabled={busy} onClick={() => { setCustomSources(src.split(/\s+/)); setBusy(true); void refreshAnn().finally(() => setBusy(false)) }}>
          {tr('檢查')}
        </button>
      </Row>
    </>
  )
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      className={`switch${on ? ' on' : ''}`}
      role="switch"
      aria-checked={on}
      // 按下即切換：不依賴「按下與放開在同一元素」的 click，避免開關在動畫中被位移而點不動；鍵盤操作(detail=0)仍走 click
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.preventDefault()
          onChange(!on)
        }
      }}
      onClick={(e) => {
        if (e.detail === 0) onChange(!on)
      }}
    >
      <i />
    </button>
  )
}

export function SettingsPanel({
  open,
  settings,
  update,
  commands,
  materialKind,
  version,
  updateStatus,
  docPath,
  onClose
}: {
  open: boolean
  settings: Settings
  update(p: Partial<Settings>): void
  commands: Cmd[]
  materialKind: MaterialSupport
  version: string
  updateStatus: UpdateStatus
  docPath?: string | null
  onClose(): void
}) {
  const keyed = commands.filter((c) => c.keys?.length)
  const themeLabel = [...THEMES, SYSTEM_CARD, { id: CUSTOM_THEME_ID, label: '自訂' }].find((t) => ('value' in t ? false : t.id === settings.theme))?.label ?? ''
  const on = (v: boolean) => (v ? '開' : '關')

  return (
    <div className={`overlay side${open ? ' open' : ''}`} onMouseDown={onClose}>
      <div
        className="drawer"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="drawer-head">
          <h2>{tr('偏好設定')}</h2>
          <button className="icon-btn" onClick={onClose} title={tr('關閉')}>
            <Icon name="close" />
          </button>
        </div>

        <div className="drawer-body">
          <div className="xgrid">
            <div className="xgroup">{tr('介面與外觀')}</div>
            <ExpandCard wide
              active={open}
              icon="half"
              title={tr('外觀')}
              summary={
                <>
                  <span className="swatches">
                    {THEMES.filter((t) => ['word', 'ocean', 'lavender', 'midnight', 'nord'].includes(t.id)).map((t) => (
                      <i key={t.id} style={{ background: t.bg, boxShadow: `inset -5px 0 0 ${t.accent}` }} />
                    ))}
                  </span>
                  {themeLabel}
                </>
              }
            >
              <div className="css-actions">
                <button className="btn" onClick={() => window.dispatchEvent(new Event('fw-theme-store'))}>{tr('主題市場…')}</button>
              </div>
              {[
                ['淺色主題', themeCards(THEMES.filter((t) => !t.dark))],
                ['深色主題', themeCards(THEMES.filter((t) => t.dark))],
                ['', [SYSTEM_CARD, { id: CUSTOM_THEME_ID, label: '自訂', bg: settings.customTheme.bg, fg: settings.customTheme.fg, accent: settings.customTheme.accent }]]
              ].map(([title, list]) => (
                <div key={title as string}>
                  {title && <div className="theme-title">{title as string}</div>}
                  <div className="theme-grid">
                    {(list as (typeof SYSTEM_CARD)[]).map((t) => (
                      <button
                        key={t.id}
                        className={`theme-card${settings.theme === t.id ? ' on' : ''}`}
                        onClick={() => update({ theme: t.id })}
                      >
                        <span className="swatch" style={{ background: t.bg, color: t.fg }}>
                          Aa
                          <i style={{ background: t.accent }} />
                        </span>
                        {tr(t.label)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <Row label={tr('工作區面板位置')}>
                <button className="btn ghost" onClick={() => { resetWorkspace(); window.dispatchEvent(new Event('flowriter:workspace-reset')) }}>{tr('重置工作區佈局')}</button>
              </Row>
              <CustomThemeEditor settings={settings} update={update} />
              <details className="ver-details">
                <summary>{tr('進階：自訂 CSS／匯入 Typora、Obsidian 主題')}{settings.customCss.trim() ? ` · ${trf('已設定 {0} 行', settings.customCss.trim().split('\n').length)}` : ''}</summary>
                <CssSettings settings={settings} update={update} />
              </details>
              <div className="set-sep" />
              <Row label={tr('連結關係圖顯示位置')}>
                <select className="sel" value={settings.graphPlace} onChange={(e) => update({ graphPlace: e.target.value as Settings['graphPlace'] })}>
                  <option value="dialog">{tr('對話框')}</option>
                  <option value="sidebar">{tr('左側欄分頁')}</option>
                  <option value="window">{tr('獨立視窗')}</option>
                </select>
              </Row>
              <Row label={tr('依時段自動換主題（日間淺色、傍晚護眼、夜間深色）')}>
                <Toggle on={settings.autoTheme} onChange={(v) => update({ autoTheme: v })} />
              </Row>
              <Row label={tr('常用工具欄顯示功能名稱')}>
                <Toggle on={settings.ribbonLabels !== false} onChange={(v) => update({ ribbonLabels: v })} />
              </Row>
              <Row label={materialKind === 'none' ? '系統毛玻璃（此系統不支援）' : '系統毛玻璃'}>
                <Toggle
                  on={settings.translucent && materialKind !== 'none'}
                  onChange={(v) => materialKind !== 'none' && update({ translucent: v })}
                />
              </Row>
              {materialKind !== 'none' && settings.translucent && (
                <>
                  <Row label={tr('內容區不透明度')} value={`${Math.round(settings.surfaceOpacity * 100)}%`}>
                    <input type="range" min={0.35} max={0.98} step={0.01} value={settings.surfaceOpacity}
                      onChange={(e) => update({ surfaceOpacity: +e.target.value })} />
                  </Row>
                  {materialKind === 'win' && (
                    <Row label={tr('材質')}>
                      <Segmented
                        value={settings.winMaterial}
                        onChange={(v) => update({ winMaterial: v })}
                        options={[
                          { value: 'acrylic', label: '亞克力' },
                          { value: 'mica', label: '雲母' }
                        ]}
                      />
                    </Row>
                  )}
                </>
              )}
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="sparkle"
              title={tr('個人化')}
              summary={`${settings.accentColor || tr('跟隨主題')} · ${tr(settings.uiRadius === 'sharp' ? '直角' : settings.uiRadius === 'round' ? '大圓角' : '標準圓角')}`}
            >
              <Row label={tr('強調色')}>
                <div className="icon-grid">
                  <button className={`btn ghost${settings.accentColor ? '' : ' on'}`} onClick={() => update({ accentColor: '' })}>{tr('跟隨主題')}</button>
                  {['#2f7fe0', '#14a4c8', '#2fa96b', '#7a6bd6', '#e0475b', '#e8833a', '#d99a12', '#5b6470'].map((c) => (
                    <button key={c} className={`swatch${settings.accentColor === c ? ' on' : ''}`} style={{ background: c }} onClick={() => update({ accentColor: c })} aria-label={c} />
                  ))}
                  <label className="swatch swatch-custom" title={tr('自訂顏色')}>
                    <input type="color" value={settings.accentColor || '#2f7fe0'} onChange={(e) => update({ accentColor: e.target.value })} aria-label={tr('自訂顏色')} />
                  </label>
                </div>
              </Row>
              <Row label={tr('圓角')}>
                <Segmented value={settings.uiRadius} onChange={(v) => update({ uiRadius: v as Settings['uiRadius'] })}
                  options={[{ value: 'sharp', label: '直角' }, { value: 'normal', label: '標準圓角' }, { value: 'round', label: '大圓角' }]} />
              </Row>
              <Row label={tr('介面密度')}>
                <Segmented value={settings.uiDensity} onChange={(v) => update({ uiDensity: v as Settings['uiDensity'] })}
                  options={[{ value: 'compact', label: '緊湊' }, { value: 'normal', label: '標準' }, { value: 'roomy', label: '寬鬆' }]} />
              </Row>
              <Row label={tr('代碼配色')}>
                <select value={settings.codeTheme || 'auto'} onChange={(e) => update({ codeTheme: e.target.value })}>
                  {[['auto', '跟隨主題'], ['ocean', '海洋'], ['github', 'GitHub'], ['solarized', 'Solarized'], ['dracula', 'Dracula'], ['mono', '單色'], ['contrast', '高對比']].map(([v, l]) => <option key={v} value={v}>{tr(l)}</option>)}
                </select>
              </Row>
              <div className="set-label">{tr('提示框顏色')}</div>
              <div className="hist-hint">{tr('每種類型可改顏色、圖示（任一個表情符號）和名稱；留空就用預設，↺ 單獨還原。')}</div>
              <div className="co-grid2">
                {CALLOUT_KEYS.map((k) => {
                  const touched = !!(settings.calloutColors?.[k] || settings.calloutNames?.[k] || settings.calloutIcons?.[k])
                  const drop = (m: Record<string, string> | undefined) => { const n = { ...(m ?? {}) }; delete n[k]; return n }
                  return (
                    <div key={k} className="co-item2">
                      <input type="color" value={settings.calloutColors?.[k] || CALLOUT_DEFAULT[k]} onChange={(e) => update({ calloutColors: { ...(settings.calloutColors ?? {}), [k]: e.target.value } })} aria-label={tr(CALLOUT_NAME[k])} />
                      <input className="co-icon" maxLength={4} value={settings.calloutIcons?.[k] ?? ''} placeholder="🙂" aria-label={tr('圖示')} onChange={(e) => update({ calloutIcons: e.target.value ? { ...(settings.calloutIcons ?? {}), [k]: e.target.value } : drop(settings.calloutIcons) })} />
                      <input className="co-name" maxLength={12} value={settings.calloutNames?.[k] ?? ''} placeholder={tr(CALLOUT_NAME[k])} aria-label={tr('名稱')} onChange={(e) => update({ calloutNames: e.target.value ? { ...(settings.calloutNames ?? {}), [k]: e.target.value } : drop(settings.calloutNames) })} />
                      <button className="icon-btn sm" disabled={!touched} title={tr('還原這一項')} aria-label={tr('還原這一項')} onClick={() => update({ calloutColors: drop(settings.calloutColors), calloutNames: drop(settings.calloutNames), calloutIcons: drop(settings.calloutIcons) })}>↺</button>
                    </div>
                  )
                })}
              </div>
              <div className="pop-actions">
                <button className="btn ghost" onClick={() => update({ calloutColors: {}, calloutNames: {}, calloutIcons: {} })}>{tr('全部還原預設')}</button>
              </div>
              <PersonalizePlus settings={settings} update={update} commands={commands} />
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="sparkle"
              title={tr('工具欄')}
              summary={(settings.ribbonHidden ?? []).length ? trf('隱藏 {0} 個按鈕', String(settings.ribbonHidden.length)) : tr('預設')}
            >
              <div className="hist-hint">{tr('取消勾選就隱藏該按鈕，用 ↑↓ 調整同一群組裡的順序。')}</div>
              <RibbonEditor settings={settings} update={update} commands={commands} />
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="sparkle"
              title={tr('圖示')}
              summary={`${settings.appIcon === 'default' ? tr('預設') : tr(ICON_PALETTES.find((p) => p.id === settings.appIcon)?.name ?? '')} · ${settings.fileIconColor}`}
            >
              <Row label={tr('軟體圖示（視窗與工作列）')}>
                <div className="icon-grid">
                  <button className={`icon-opt${settings.appIcon === 'default' ? ' on' : ''}`} onClick={() => update({ appIcon: 'default' })} title={tr('預設')}>
                    <span className="icon-opt-def">{tr('預設')}</span>
                  </button>
                  {ICON_PALETTES.map((p) => (
                    <button key={p.id} className={`icon-opt${settings.appIcon === p.id ? ' on' : ''}`} onClick={() => update({ appIcon: p.id })} title={tr(p.name)} aria-label={tr(p.name)} aria-pressed={settings.appIcon === p.id}>
                      <img src={iconDataUrl('app', p.color, 64)} width={40} height={40} alt="" />
                    </button>
                  ))}
                </div>
              </Row>
              <Row label={tr('.md 檔案圖示顏色')}>
                <div className="icon-grid">
                  {ICON_PALETTES.map((p) => (
                    <button key={p.id} className={`icon-opt${settings.fileIconColor.toLowerCase() === p.color ? ' on' : ''}`} onClick={() => update({ fileIconColor: p.color })} title={tr(p.name)} aria-label={tr(p.name)}>
                      <img src={iconDataUrl('file', p.color, 64)} width={40} height={40} alt="" />
                    </button>
                  ))}
                  <label className="icon-opt icon-custom" title={tr('自訂顏色')}>
                    <img src={iconDataUrl('file', settings.fileIconColor, 64)} width={40} height={40} alt="" />
                    <input type="color" value={settings.fileIconColor} onChange={(e) => update({ fileIconColor: e.target.value })} aria-label={tr('自訂顏色')} />
                  </label>
                  <button className="btn ghost" onClick={() => update({ fileIconColor: DEFAULT_FILE_COLOR })}>{tr('還原預設')}</button>
                </div>
              </Row>
              <div className="hist-hint">{tr('桌面捷徑與安裝後 exe 本身的圖示是安裝時固定的，程式執行中換不了。這裡換的是視窗、工作列圖示與 .md 檔案圖示（檔案總管可能要重新整理或重新登入才會更新）。')}</div>
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="type"
              title={tr('排版')}
              summary={`${FONT_LABEL[settings.fontFamily]} · ${settings.fontSize}px · 行高 ${settings.lineHeight.toFixed(2)} · 寬 ${settings.maxWidth}px`}
            >
              <Row label={tr('字體')}>
                <Segmented
                  value={settings.fontFamily}
                  onChange={(v) => update({ fontFamily: v })}
                  options={[
                    { value: 'sans', label: '無襯線' },
                    { value: 'serif', label: '襯線' },
                    { value: 'mono', label: '等寬' }
                  ]}
                />
              </Row>
              <details className="ver-details">
                <summary>{tr('逐元素字型（標題、正文、清單、編號、表格…）')}</summary>
                <FontMapEditor value={settings.fontMap ?? {}} onChange={(v) => update({ fontMap: v })} />
              </details>
              <Row label={tr('字號')} value={`${settings.fontSize}px`}>
                <input type="range" min={14} max={24} step={1} value={settings.fontSize}
                  onChange={(e) => update({ fontSize: +e.target.value })} />
              </Row>
              <SpacingControl settings={settings} update={update} />
              <Row label={tr('行號：代碼塊')}>
                <Toggle on={settings.lnCode} onChange={(v) => update({ lnCode: v })} />
              </Row>
              <Row label={tr('行號：渲染模式（每個區塊在 .md 的起始行）')}>
                <Toggle on={settings.lnWysiwyg} onChange={(v) => update({ lnWysiwyg: v })} />
              </Row>
              <Row label={tr('行號：源碼模式')}>
                <Toggle on={settings.lnSource} onChange={(v) => update({ lnSource: v })} />
              </Row>
              <Row label={tr('內容最大寬度')} value={`${settings.maxWidth}px`}>
                <input type="range" min={560} max={1200} step={20} value={settings.maxWidth}
                  onChange={(e) => update({ maxWidth: +e.target.value })} />
              </Row>
            </ExpandCard>

            <div className="xgroup">{tr('寫作與儲存')}</div>
            <ExpandCard wide
              active={open}
              icon="pen"
              title={tr('寫作')}
              summary={`自動儲存 ${on(settings.autosave)} · 聚焦 ${on(settings.focusMode)} · 打字機 ${on(settings.typewriter)}`}
            >
              <Row label={tr('自動儲存（已有檔案）')}>
                <Toggle on={settings.autosave} onChange={(v) => update({ autosave: v })} />
              </Row>
              {settings.autosave && (
                <Row label={tr('自動儲存間隔（與時光機同步）')}>
                  <select className="ai-input" value={settings.autosaveSec} onChange={(e) => update({ autosaveSec: Number(e.target.value) })}>
                    {AUTOSAVE_OPTS.map(([sec, label]) => (
                      <option key={sec} value={sec}>{tr(label)}</option>
                    ))}
                  </select>
                </Row>
              )}
              <Row label={tr('重新開啟軟體時')}>
                <Segmented
                  value={settings.startupDoc}
                  onChange={(v) => update({ startupDoc: v })}
                  options={[
                    { value: 'last', label: '還原上次的分頁' },
                    { value: 'blank', label: '空白未儲存文件' }
                  ]}
                />
              </Row>
              <Row label={tr('全域快捷鍵 Ctrl/⌘+Alt+Space 叫出收件匣（任何程式中都可用）')}>
                <Toggle on={settings.inboxShortcut} onChange={(v) => update({ inboxShortcut: v })} />
              </Row>
              <Row label={tr('聚焦模式')}>
                <Toggle on={settings.focusMode} onChange={(v) => update({ focusMode: v })} />
              </Row>
              <Row label={tr('打字機模式')}>
                <Toggle on={settings.typewriter} onChange={(v) => update({ typewriter: v })} />
              </Row>
              <Row label={tr('新建文件時自動建立同名資料夾（圖片、標注等資料放在 resource 裡，整個資料夾傳給別人也不會掉圖）')}>
                <Toggle on={settings.bundleDocs} onChange={(v) => update({ bundleDocs: v })} />
              </Row>
              <Row label={tr('匯出時，沒有一級標題的文件自動用檔名當標題')}>
                <Toggle on={settings.exportTitle} onChange={(v) => update({ exportTitle: v })} />
              </Row>
              <AnnSettings />
              <Row label={tr('輸入時的墨水漣漪')}>
                <Toggle on={settings.inkRipple} onChange={(v) => update({ inkRipple: v })} />
              </Row>
              <Row label={tr('每日寫作目標')} value={`${settings.dailyGoal} 字`}>
                <input type="range" min={100} max={5000} step={100} value={settings.dailyGoal}
                  onChange={(e) => update({ dailyGoal: +e.target.value })} />
              </Row>
            </ExpandCard>

            <ExpandCard wide active={open} icon="image" title={tr('圖片與圖床')} summary={tr('PicGo、自訂 HTTP 圖床')}>
              <ImageHostPanel />
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="history"
              title={tr('版本與時光機')}
              summary={trf('最多 {0} 個版本', clampKeep(settings.histKeep))}
            >
              <div className="ai-setup">
                <label>
                  <span>{trf('版本數量上限（{0}–{1}）', HIST_MIN, HIST_MAX)}</span>
                  <input className="ai-input" type="number" min={HIST_MIN} max={HIST_MAX} value={settings.histKeep}
                    onChange={(e) => { update({ histKeep: clampKeep(+e.target.value) }); window.dispatchEvent(new Event('flowriter:history-changed')) }} />
                </label>
                <p className="hist-hint">{tr('達到上限後，新快照會覆蓋最舊的版本；只有「版本」會先跳出提示，段落回滾與垃圾桶不提示。')}</p>
                <DaysField label={tr('版本保留天數（0＝不限）')} value={settings.histRetainDays} onChange={(v) => update({ histRetainDays: v })} />
                <DaysField label={tr('段落回滾保留天數（0＝不限）')} value={settings.paraRetainDays} onChange={(v) => update({ paraRetainDays: v })} />
                <DaysField label={tr('垃圾桶保留天數（0＝不限）')} value={settings.trashRetainDays} onChange={(v) => update({ trashRetainDays: v })} />
                <div className="set-sep" />
                <div className="set-help">{tr('目前文件的版本：可勾選刪除，或清空全部（皆不可復原）。')}</div>
                <VersionManager path={docPath ?? null} />
              </div>
            </ExpandCard>

            <div className="xgroup">{tr('AI 與語言')}</div>
            <ExpandCard wide
              active={open}
              icon="sparkle"
              focusKey="ai"
              title={tr('AI 模型設定')}
              summary={(() => {
                const r = resolveAi(settings)
                return r.missing ? trf('{0} · 尚未完成設定', r.provider.label) : `${r.provider.label} · ${r.model}`
              })()}
            >
              <AiSetup s={settings} update={update} />
            </ExpandCard>


            <ExpandCard wide active={open} icon="type" title={tr('語言')} summary={LANGS.find((l) => l.id === settings.uiLang)?.label ?? ''}>
              <div className="set-help">{tr('除了寫作區的文字（你的文件內容）以外，選單、功能區、面板與提示訊息都會切換成所選語言。')}</div>
              <div className="lang-grid">
                {LANGS.map((l) => (
                  <button
                    key={l.id}
                    className={`lang-btn${settings.uiLang === l.id ? ' on' : ''}`}
                    onPointerDown={(e) => {
                      if (e.button === 0) {
                        e.preventDefault()
                        update({ uiLang: l.id })
                      }
                    }}
                    onClick={(e) => e.detail === 0 && update({ uiLang: l.id })}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </ExpandCard>

            <div className="xgroup">{tr('資料、更新與其他')}</div>
            <ExpandCard wide active={open} icon="code" title={tr('程式碼執行')} summary={tr('本機編譯器或免安裝工具包')}>
              <ToolchainPanel />
            </ExpandCard>

            <ExpandCard wide active={open} icon="folder" title={tr('資料與維護')} summary={tr('備份／匯入、清除快取')}>
              <DataPanel />
            </ExpandCard>

            <ExpandCard wide
              active={open}
              icon="sparkle"
              title={tr('更新與關於')}
              summary={`版本 ${version || '—'}`}
            >
              <AboutPanel version={version} status={updateStatus} />
            </ExpandCard>

            <ExpandCard wide active={open} icon="keyboard" title={tr('快捷鍵')} action={tr('查看')} summary={`共 ${keyed.length} 個，點擊查看完整清單`}>
              <div className="hist-hint">{tr('點「改」後直接按下新的組合鍵（要含 Ctrl／Alt 或是 F 鍵）；Esc 取消。已被占用的組合不會套用。')}</div>
              <div className="keylist">
                {keyed.map((c) => (
                  <div key={c.id} className="keyrow">
                    <span>{tr(c.title)}</span>
                    <span className="pal-keys">
                      {formatKeys(c.keys![0]).map((k, i) => (
                        <kbd key={i}>{k}</kbd>
                      ))}
                    </span>
                    <button
                      className="btn ghost"
                      onClick={(ev) => {
                        const btn = ev.currentTarget
                        btn.textContent = tr('按下新組合鍵…')
                        const done = () => {
                          window.removeEventListener('keydown', on, true)
                          btn.textContent = tr('改')
                        }
                        const on = (e: KeyboardEvent) => {
                          e.preventDefault()
                          e.stopPropagation()
                          if (e.key === 'Escape') return done()
                          const spec = specFromEvent(e)
                          if (!spec) return
                          const hit = findConflict(commands, spec, c.id)
                          if (hit) {
                            btn.textContent = trf('已被「{0}」使用', tr(hit.title))
                            window.setTimeout(done, 1400)
                            window.removeEventListener('keydown', on, true)
                            return
                          }
                          update({ keyMap: { ...(settings.keyMap ?? {}), [c.id]: [spec] } })
                          done()
                        }
                        window.addEventListener('keydown', on, true)
                      }}
                    >{tr('改')}</button>
                  </div>
                ))}
              </div>
              <div className="pop-actions">
                <button className="btn ghost" onClick={() => update({ keyMap: {} })}>{tr('全部還原預設')}</button>
              </div>
            </ExpandCard>
          </div>
        </div>
      </div>
    </div>
  )
}

const AUTOSAVE_OPTS: [number, string][] = [
  [0, '即時（每次輸入後立即儲存）'], [30, '30 秒'], [60, '1 分鐘'], [120, '2 分鐘'], [300, '5 分鐘'], [600, '10 分鐘'],
  [1800, '30 分鐘'], [3600, '1 小時'], [10800, '3 小時'], [21600, '6 小時']
]

const CSS_HELP = `自訂 CSS 會在所有主題之上套用，只影響畫面，不會寫進你的 .md 檔案。

常用選擇器
・編輯區整體：.editor-col .milkdown .ProseMirror
・標題：…ProseMirror h1 … h6　　段落：…ProseMirror p
・代碼塊：.milkdown .milkdown-code-block　　引用：…ProseMirror blockquote
・深色／淺色：[data-tone="dark"]、[data-tone="light"]
・也可覆寫變數：:root { --accent: #2f6fed; --fg: #222; --bg: #fff; }

匯入主題
・Typora 主題（.css）：選擇器 #write、.md-fences 會自動轉成本程式的選擇器
・Obsidian 主題／CSS 片段（.css）：.markdown-preview-view、.theme-dark 等會自動轉換
・Notion 沒有可匯入的主題檔，但它的 CSS 片段可以直接貼在下面
・為了安全，@import 與網路圖片／字型網址會被移除；字型請用電腦已安裝的`

function CssSettings({ settings, update }: { settings: Settings; update(p: Partial<Settings>): void }) {
  const [msg, setMsg] = useState('')
  const imported = listImported(settings.customCss)
  const pick = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.css,text/css'
    input.onchange = () => {
      const f = input.files?.[0]
      if (!f) return
      if (f.size > MAX_THEME_CSS) return setMsg(`檔案超過 ${Math.round(MAX_THEME_CSS / 1000)}KB，已取消`)
      void f.text().then((raw) => {
        const name = f.name.replace(/\.css$/i, '')
        const base = removeImported(settings.customCss, name)
        const r = importThemeCss(raw, name)
        update({ customCss: `${base}\n\n${r.css}`.trim() })
        setMsg(`已匯入「${name}」，轉換了 ${r.rewritten} 處選擇器${r.removedExternal ? `，移除 ${r.removedExternal} 個外部載入` : ''}`)
      })
    }
    input.click()
  }
  return (
    <>
      <pre className="set-help">{CSS_HELP}</pre>
      <div className="css-actions">
        <button className="btn" onClick={pick}>{tr('匯入 Typora／Obsidian 主題（.css）')}</button>
        {imported.map((n) => (
          <button key={n} className="btn ghost" onClick={() => update({ customCss: removeImported(settings.customCss, n) })} title={tr('移除這個已匯入的主題')}>
            移除「{n}」
          </button>
        ))}
      </div>
      {msg && <div className="set-help">{msg}</div>}
      <textarea
        className="css-box"
        style={{ height: 240 }}
        spellCheck={false}
        placeholder={'/* 例如 */\n.editor-col .milkdown .ProseMirror h1 { color: #b5412c; }'}
        value={settings.customCss}
        onChange={(e) => update({ customCss: e.target.value })}
      />
    </>
  )
}


const CUSTOM_FIELDS: [keyof Omit<CustomTheme, 'dark'>, string][] = [
  ['bg', '背景色'],
  ['side', '側欄色'],
  ['elev', '面板／彈窗色'],
  ['fg', '文字色'],
  ['accent', '按鈕／強調色'],
  ['alt', '光暈輔色']
]

/** 自訂主題：調色盤＋背景不透明度；選用任一內建主題當起點 */
function CustomThemeEditor({ settings, update }: { settings: Settings; update: (p: Partial<Settings>) => void }): JSX.Element {
  const c = settings.customTheme ?? DEFAULT_CUSTOM
  const set = (p: Partial<CustomTheme>) => update({ customTheme: { ...c, ...p }, theme: CUSTOM_THEME_ID })
  const from = (id: string) => {
    const t = themeById(id)
    update({ customTheme: { dark: t.dark, bg: t.bg, side: t.side, elev: t.elev, fg: t.fg, accent: t.accent, alt: t.alt ?? t.accent }, theme: CUSTOM_THEME_ID })
  }
  return (
    <div className="custom-theme">
      <div className="theme-title">{tr('自訂主題')}</div>
      <Row label={tr('以現有主題為起點')}>
        <select className="sel" value="" onChange={(e) => e.target.value && from(e.target.value)}>
          <option value="">{tr('選擇…')}</option>
          {THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {tr(t.label)}
            </option>
          ))}
        </select>
      </Row>
      <Row label={tr('深色基調')}>
        <Toggle on={c.dark} onChange={(v) => set({ dark: v })} />
      </Row>
      <div className="ct-grid">
        {CUSTOM_FIELDS.map(([k, label]) => (
          <label key={k} className="ct-item">
            <input type="color" value={c[k]} onChange={(e) => set({ [k]: e.target.value })} />
            <span>{tr(label)}</span>
            <code>{c[k]}</code>
          </label>
        ))}
      </div>
      <Row label={`${tr('背景不透明度')} ${Math.round(settings.surfaceOpacity * 100)}%`}>
        <input type="range" min={0.3} max={1} step={0.01} value={settings.surfaceOpacity} onChange={(e) => update({ surfaceOpacity: Number(e.target.value) })} />
      </Row>
      <button className="btn ghost" onClick={() => update({ customTheme: DEFAULT_CUSTOM })}>
        {tr('重設自訂顏色')}
      </button>
    </div>
  )
}
