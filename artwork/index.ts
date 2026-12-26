import anime from './deepseek-whale/anime.png'
import chibi from './deepseek-whale/chibi.png'
import credits from './deepseek-whale/CREDITS.txt?raw'
import { portraits as defaults } from './default'

export const portraits = [
  ...defaults,
  {
    id: 'deepseek-whale',
    name: 'DeepSeek 鲸鱼娘',
    anime,
    chibi,
    credits,
    caption: '上善无形原设 · ZipZipPipe 二次设计 · AI 改绘 · CC BY-NC-SA 4.0',
  },
]
