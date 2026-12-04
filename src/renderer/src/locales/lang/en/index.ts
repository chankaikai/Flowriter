/**
 * English 語言檔：把核心詞、選單／功能區補充、面板、介面訊息合併成一份完整詞表。
 * 其他非中文語言查不到的字串都退回這一份。
 */
import type { Dict } from '../types'
import { EN_CORE } from './core'
import { EN as EN_MENU } from './menu'
import { PANELS as EN_PANELS } from './panels'
import { UI as EN_UI } from './ui'
import { EXTRA as EN_EXTRA } from './extra'

export const EN: Dict = { ...EN_UI, ...EN_PANELS, ...EN_EXTRA, ...EN_MENU, ...EN_CORE }
