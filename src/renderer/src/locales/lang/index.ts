/**
 * 語言檔註冊表：每種語言一個獨立檔案，要新增語言就加一個檔案並在這裡登記、在 ../index.ts 的 LANGS 列出。
 */
import type { Dict } from './types'
import { AR } from './ar'
import { DE } from './de'
import { EN } from './en'
import { ES } from './es'
import { FR } from './fr'
import { HI } from './hi'
import { IT } from './it'
import { JA } from './ja'
import { KO } from './ko'
import { PT } from './pt'
import { RU } from './ru'
import { ZH_CN } from './zh-CN'
import { ZH_TW } from './zh-TW'

export const DICTS: Record<string, Dict> = {
  'zh-TW': ZH_TW,
  'zh-CN': ZH_CN,
  en: EN,
  ja: JA,
  ko: KO,
  es: ES,
  fr: FR,
  de: DE,
  it: IT,
  ru: RU,
  ar: AR,
  hi: HI,
  pt: PT
}
export { EN }
export type { Dict }
