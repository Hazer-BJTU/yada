import { portraits as defaults } from './standard'
import { bundled } from './pack'
import whale from './deepseek-whale/character.json'
import credits from './deepseek-whale/CREDITS.txt?raw'

const images = import.meta.glob<string>('./**/*.{png,webp}', {
  base: './deepseek-whale',
  query: '?no-inline',
  eager: true,
  import: 'default',
})
export const portraits = [...defaults, bundled(whale, images, credits)]
