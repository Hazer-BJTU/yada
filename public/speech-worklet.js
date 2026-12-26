// Input is resampled and downmixed by the Web Audio graph. Never echo it.
class SpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Int16Array(1600)
    this.size = 0
    this.open = true
    this.port.onmessage = () => {
      this.open = false
      if (this.size) this.port.postMessage(this.frame.slice(0, this.size))
      this.port.postMessage(null)
    }
  }
  process(inputs) {
    if (!this.open) return false
    const mono = inputs[0]?.[0]
    if (mono) {
      for (const value of mono) {
        this.frame[this.size++] = Math.round(Math.min(1, Math.max(-1, value)) * 32767)
        if (this.size === this.frame.length) {
          this.port.postMessage(this.frame)
          this.size = 0
        }
      }
    }
    return true
  }
}
registerProcessor('speech-capture', SpeechCapture)
