import anime from './deepseek-whale/anime.png'
import chibi from './deepseek-whale/chibi.png'
import animeSheet from './deepseek-whale/anime-poses.png'
import chibiSheet from './deepseek-whale/chibi-poses.png'
import workingSheet from './deepseek-whale/working.png'
import credits from './deepseek-whale/CREDITS.txt?raw'
import { portraits as defaults } from './default'

export const portraits = [
  ...defaults,
  {
    id: 'deepseek-whale',
    name: 'DeepSeek 鲸鱼娘',
    anime,
    chibi,
    working: {
      src: workingSheet,
      sourceHeight: 1024,
      anime: { left: 41, top: 0, width: 672, height: 1024 },
      chibi: { left: 831, top: 94, width: 672, height: 930 },
    },
    poses: {
      anime: {
        src: animeSheet,
        sourceHeight: 1254,
        width: 372,
        height: 627,
        left: [49, 439, 833],
        top: [0, 627],
      },
      chibi: {
        src: chibiSheet,
        sourceHeight: 1024,
        width: 390,
        height: 500,
        left: [92, 573, 1054],
        top: [0, 512],
      },
    },
    credits,
    caption: '上善无形原设 · ZipZipPipe 二次设计 · AI 改绘 · CC BY-NC-SA 4.0',
  },
]
