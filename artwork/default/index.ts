import anime from './anime.png'
import chibi from './chibi.png'
import animeSheet from './anime-poses.png'
import chibiSheet from './chibi-poses.png'
import { layout } from './layout'

export const portraits = [
  {
    id: 'default',
    name: '默认形象',
    anime,
    chibi,
    poses: { anime: animeSheet, chibi: chibiSheet },
    layout,
    caption: 'AI 生成',
    credits: null,
  },
]
