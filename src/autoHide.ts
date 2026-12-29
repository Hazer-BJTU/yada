const delay = 1500

// One per session. An interaction can precede the Worker's run_started event.
export class ChatAutoHide {
  private interruptedAt = -Infinity
  private timer?: ReturnType<typeof setTimeout>

  clear() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  interrupt() {
    this.interruptedAt = performance.now()
    this.clear()
  }

  start(sentAt: number, hide: () => void) {
    this.clear()
    if (sentAt <= this.interruptedAt) return
    this.timer = setTimeout(hide, Math.max(0, sentAt + delay - performance.now()))
  }
}
