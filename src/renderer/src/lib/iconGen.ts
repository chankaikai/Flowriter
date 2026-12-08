/** 軟體圖示與 .md 檔案圖示的產生器：用 canvas 畫，供預覽與送給 Rust 寫入。 */

export interface IconPalette {
  id: string
  name: string
  /** 主色；漸層的另一端由主色變亮得到 */
  color: string
}

export const ICON_PALETTES: IconPalette[] = [
  { id: 'ocean', name: '海洋藍', color: '#2f7fe0' },
  { id: 'cyan', name: '青碧', color: '#14a4c8' },
  { id: 'forest', name: '森林綠', color: '#2fa96b' },
  { id: 'mint', name: '薄荷', color: '#3cc4a0' },
  { id: 'indigo', name: '靛藍', color: '#4a5bd6' },
  { id: 'violet', name: '紫羅蘭', color: '#7a6bd6' },
  { id: 'graphite', name: '石墨', color: '#5b6470' },
  { id: 'sky', name: '天空藍', color: '#4aa8f0' },
  { id: 'teal', name: '松石綠', color: '#1f9d8f' },
  { id: 'deep', name: '深海藍', color: '#1b5e8a' }
]

export const DEFAULT_FILE_COLOR = '#1696aa'

const valid = (c: string) => /^#[0-9a-f]{6}$/i.test(c)

function mix(hex: string, to: number, k: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (to - v) * k))
  return `rgb(${ch[0]},${ch[1]},${ch[2]})`
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** 軟體圖示：圓角方塊＋漸層＋白色 </> */
export function drawAppIcon(ctx: CanvasRenderingContext2D, s: number, color: string) {
  const c = valid(color) ? color : ICON_PALETTES[0].color
  const g = ctx.createLinearGradient(0, 0, s, s)
  g.addColorStop(0, mix(c, 255, 0.28))
  g.addColorStop(1, mix(c, 0, 0.18))
  ctx.clearRect(0, 0, s, s)
  rr(ctx, s * 0.04, s * 0.04, s * 0.92, s * 0.92, s * 0.22)
  ctx.fillStyle = g
  ctx.fill()
  ctx.strokeStyle = '#fff'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = s * 0.075
  ctx.beginPath()
  ctx.moveTo(s * 0.4, s * 0.32)
  ctx.lineTo(s * 0.22, s * 0.5)
  ctx.lineTo(s * 0.4, s * 0.68)
  ctx.moveTo(s * 0.6, s * 0.32)
  ctx.lineTo(s * 0.78, s * 0.5)
  ctx.lineTo(s * 0.6, s * 0.68)
  ctx.stroke()
  ctx.lineWidth = s * 0.07
  ctx.beginPath()
  ctx.moveTo(s * 0.54, s * 0.26)
  ctx.lineTo(s * 0.46, s * 0.74)
  ctx.stroke()
}

/** .md 檔案圖示：米白紙張、折角、三條灰線、底部色帶寫 MD */
export function drawFileIcon(ctx: CanvasRenderingContext2D, s: number, color: string) {
  const c = valid(color) ? color : DEFAULT_FILE_COLOR
  ctx.clearRect(0, 0, s, s)
  const x = s * 0.17
  const y = s * 0.09
  const w = s * 0.66
  const h = s * 0.82
  const fold = s * 0.22
  ctx.fillStyle = '#faf8f3'
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w - fold, y)
  ctx.lineTo(x + w, y + fold)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x, y + h)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#e0d9c9'
  ctx.beginPath()
  ctx.moveTo(x + w - fold, y)
  ctx.lineTo(x + w, y + fold)
  ctx.lineTo(x + w - fold, y + fold)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#c9c1b0'
  for (const [ly, lw] of [[0.28, 0.24], [0.4, 0.4], [0.52, 0.28]] as const) {
    rr(ctx, x + w * 0.16, s * ly, w * lw * 1.6, s * 0.03, s * 0.015)
    ctx.fill()
  }
  const by = y + h * 0.64
  ctx.save()
  rr(ctx, x, y, w, h, s * 0.04)
  ctx.clip()
  ctx.fillStyle = c
  ctx.fillRect(x, by, w, h * 0.36)
  ctx.restore()
  ctx.fillStyle = '#fff'
  ctx.font = `700 ${s * 0.19}px system-ui, "Segoe UI", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('MD', x + w / 2, by + h * 0.18)
}

function canvasOf(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  return [cv, cv.getContext('2d')!]
}

export function iconDataUrl(kind: 'app' | 'file', color: string, size = 256): string {
  const [cv, ctx] = canvasOf(size)
  ;(kind === 'app' ? drawAppIcon : drawFileIcon)(ctx, size, color)
  return cv.toDataURL('image/png')
}

/** 給 Rust 用：純 base64（不含 data: 前綴） */
export function iconPngBase64(kind: 'app' | 'file', color: string, size = 256): string {
  return iconDataUrl(kind, color, size).split(',')[1] ?? ''
}

export function paletteColor(id: string): string | null {
  return ICON_PALETTES.find((p) => p.id === id)?.color ?? null
}
