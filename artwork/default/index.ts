import anime from './anime.png'
import chibi from './chibi.png'
import animeSheet from './anime-poses.png'
import chibiSheet from './chibi-poses.png'
import workingSheet from './working.png'

// Pixel bounds of the six separate portraits on each transparent sheet.
const poses = {
  anime: {
    src: animeSheet,
    sourceHeight: 1254,
    width: 350,
    height: 625,
    left: [67, 455, 843],
    top: [0, 627],
  },
  chibi: {
    src: chibiSheet,
    sourceHeight: 1254,
    width: 358,
    height: 600,
    left: [58, 446, 832],
    top: [0, 640],
  },
}

const working = {
  src: workingSheet,
  sourceHeight: 1024,
  anime: { left: 47, top: 0, width: 672, height: 1024 },
  chibi: { left: 847, top: 0, width: 672, height: 1024 },
}

export const portraits = [
  { id: 'default', name: '默认形象', anime, chibi, poses, working, caption: 'AI 生成', credits: null },
]
