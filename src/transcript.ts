export type Segment = {
  kind: 'partial' | 'refined'
  index: number
  text: string
}
function joinText(left: string, right: string) {
  const space = /[a-z0-9,.?!]$/i.test(left) && /^[a-z0-9]/i.test(right)
  return left + (space ? ' ' : '') + right
}

// The two decoders can report different sentences concurrently. The refiner
// returns sentences in order, so only pending previews need to be indexed.
export class Transcript {
  private settled = ''
  private next = 0
  private previews = new Map<number, string>()

  update(event: Segment) {
    const { index, kind } = event
    if (index < this.next) return
    const text = event.text.trim()
    if (kind === 'refined') {
      this.settled = joinText(this.settled, text || this.previews.get(index) || '')
      this.previews.delete(index)
      this.next = index + 1
    } else this.previews.set(index, text)
  }

  preview() {
    return [...this.previews.values()].reduce(joinText, this.settled.slice(-220)).slice(-220)
  }

  result() {
    // Unconfirmed text may be noise in a silent VAD interval.
    return this.settled
  }
}
