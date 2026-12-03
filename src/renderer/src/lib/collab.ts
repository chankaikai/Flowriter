import type { CollabEvent, CollabPeer } from '../../../shared/types'

/**
 * 區域網路協作的前端控制器（傳輸與合併在 Rust：crates/flowriter-core/src/collab.rs）。
 * 規則：
 * - 我改了字（防抖 350ms）→ 把全文與「我正在改哪一段」推給主持人；
 * - 收到新版本：如果我自上次送出後沒再打字就直接套用；有打字就先把我的版本推上去，等合併結果回來；
 * - 別人正在改的段落在我這邊暫時唯讀。
 */
export interface CollabApi {
  push(md: string, block: string): Promise<void> | void
  presence(block: string): Promise<void> | void
}

export interface CollabDeps {
  api: CollabApi
  getMd(): string
  applyMd(md: string): void
  blockAtCaret(): string
  setRemoteLocks(texts: string[]): void
  onPeers(peers: CollabPeer[], myId: number): void
  onNotice(msg: string): void
  onClosed(why: string): void
}

export class CollabController {
  private lastSent = ''
  private myId = -1
  private pushTimer: ReturnType<typeof setTimeout> | undefined
  private poll: ReturnType<typeof setInterval> | undefined
  private lastBlock = ''
  private peers: CollabPeer[] = []
  private stopped = false

  constructor(private deps: CollabDeps) {
    this.poll = setInterval(() => this.checkPresence(), 500)
  }

  /** 編輯器有變動時呼叫 */
  notifyEdit(): void {
    if (this.stopped) return
    clearTimeout(this.pushTimer)
    this.pushTimer = setTimeout(() => this.pushNow(), 350)
  }

  private pushNow(): void {
    if (this.stopped) return
    const md = this.deps.getMd()
    if (md === this.lastSent) return
    this.lastSent = md
    this.lastBlock = this.deps.blockAtCaret()
    void this.deps.api.push(md, this.lastBlock)
  }

  private checkPresence(): void {
    if (this.stopped) return
    const b = this.deps.blockAtCaret()
    if (b !== this.lastBlock) {
      this.lastBlock = b
      void this.deps.api.presence(b)
    }
  }

  /** 收到 Rust 端的事件 */
  onEvent(e: CollabEvent): void {
    if (this.stopped) return
    switch (e.t) {
      case 'me':
        this.myId = e.id
        break
      case 'doc': {
        const cur = this.deps.getMd()
        if (e.md === cur) {
          this.lastSent = e.md
        } else if (cur === this.lastSent) {
          this.lastSent = e.md
          this.deps.applyMd(e.md)
        } else {
          // 我有還沒送出的字：先送上去，合併結果會再回來
          clearTimeout(this.pushTimer)
          this.pushNow()
        }
        if (e.conflicts > 0) this.deps.onNotice(`有 ${e.conflicts} 處同時修改撞在一起，已保留雙方版本，請找「⚠ 同步衝突」手動合併`)
        break
      }
      case 'peers':
        this.peers = e.peers
        this.deps.setRemoteLocks(e.peers.filter((p) => p.id !== this.myId && p.block).map((p) => p.block))
        this.deps.onPeers(e.peers, this.myId)
        break
      case 'closed':
        this.deps.onClosed(e.why)
        this.stop()
        break
    }
  }

  /** 剛加入／開始主持時，先記下目前內容當作「已同步」 */
  begin(md: string): void {
    this.lastSent = md
  }

  peerList(): CollabPeer[] {
    return this.peers
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.pushTimer)
    clearInterval(this.poll)
    this.deps.setRemoteLocks([])
  }
}
