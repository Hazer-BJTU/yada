import type { Layout, Style } from '../frame.ts'

export const layout: Record<Style, Layout> = {
  anime: {
    aspect: 0.6,
    idleHeight: 1536,
    sheetHeight: 1254,
    bounds: {
      idle: [483, 9, 1527],
      smile: [241, 3, 614],
      hair: [628, 3, 614],
      thinking: [1029, 2, 614],
      working: [237, 632, 1242],
      waiting: [634, 630, 1243],
      done: [1031, 630, 1242],
    },
  },
  chibi: {
    aspect: 0.7,
    idleHeight: 1254,
    sheetHeight: 1024,
    bounds: {
      idle: [604, 14, 1244],
      smile: [283, 3, 491],
      hair: [764, 3, 491],
      thinking: [1213, 5, 491],
      working: [283, 516, 1004],
      waiting: [765, 518, 1004],
      done: [1213, 515, 1004],
    },
  },
}
