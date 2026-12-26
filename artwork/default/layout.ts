import type { Layout, Style } from '../frame.ts'

export const layout: Record<Style, Layout> = {
  anime: {
    aspect: 0.6,
    idleHeight: 1536,
    sheetHeight: 1254,
    bounds: {
      idle: [468, 14, 1533],
      smile: [219, 9, 616],
      hair: [623, 9, 616],
      thinking: [1026, 8, 616],
      working: [219, 637, 1244],
      waiting: [623, 635, 1244],
      done: [1032, 636, 1244],
    },
  },
  chibi: {
    aspect: 0.7,
    idleHeight: 1254,
    sheetHeight: 1254,
    bounds: {
      idle: [601, 11, 1249],
      smile: [244, 13, 591],
      hair: [631, 12, 591],
      thinking: [1014, 11, 591],
      working: [244, 646, 1233],
      waiting: [631, 645, 1233],
      done: [1018, 646, 1234],
    },
  },
}
