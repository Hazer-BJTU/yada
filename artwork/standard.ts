/// <reference types="vite/client" />
import { bundled } from './pack'
import standard from './default/character.json'

const images = import.meta.glob<string>('./**/*.{png,webp}', {
  base: './default',
  query: '?no-inline',
  eager: true,
  import: 'default',
})
export const portraits = [bundled(standard, images)]
